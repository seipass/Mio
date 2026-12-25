import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createMioServer } from '../dist/server.js';
import { SoulReadOnlyError } from '../dist/errors.js';
import { validateSpaceFiles } from '../dist/spaces/spaceService.js';

function makeTempDir() {
  return mkdtempSync(path.join(tmpdir(), 'mio-server-test-'));
}

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  return first.split(';')[0];
}

test('Mio server integration suite', async (t) => {
  const tempRoot = makeTempDir();
  const dataDir = path.join(tempRoot, 'data');
  const fakeWebDist = path.join(tempRoot, 'web-dist');
  mkdirSync(fakeWebDist, { recursive: true });
  writeFileSync(path.join(fakeWebDist, 'index.html'), '<!doctype html><html><body>MIO_SPA</body></html>');

  const mio = createMioServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    webDistDir: fakeWebDist,
  });

  const { port } = await mio.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await mio.close();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  // 1. Health & Auth protection
  let cookie = '';
  await t.test('health is public and protected routes reject unauthenticated requests', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    const hJson = await health.json();
    assert.equal(hJson.ok, true);

    const status = await fetch(`${baseUrl}/api/auth/status`);
    assert.equal(status.status, 200);
    const sJson = await status.json();
    assert.equal(sJson.initialized, false);
    assert.equal(sJson.authenticated, false);

    const blocked = await fetch(`${baseUrl}/api/threads`);
    assert.equal(blocked.status, 401);

    const blockedPersona = await fetch(`${baseUrl}/api/persona`);
    assert.equal(blockedPersona.status, 401);
  });

  // 2. First-run setup, login, logout, Secure cookie under X-Forwarded-Proto
  await t.test('auth setup, cookie flags, duplicate guard, logout, login', async () => {
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'strong-password-123', ownerName: 'Tester' }),
    });
    assert.equal(setupRes.status, 201);
    const setCookie = setupRes.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    cookie = extractCookiePair(setCookie);

    // Duplicate setup blocked
    const dupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'another-password-456' }),
    });
    assert.equal(dupRes.status, 409);

    // Logout
    const outRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(outRes.status, 200);

    // Old cookie invalid
    const afterOut = await fetch(`${baseUrl}/api/threads`, {
      headers: { Cookie: cookie },
    });
    assert.equal(afterOut.status, 401);

    // Wrong password rejected
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert.equal(badLogin.status, 401);

    // Login with X-Forwarded-Proto: https sets Secure flag
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({ password: 'strong-password-123', rememberMe: true }),
    });
    assert.equal(loginRes.status, 200);
    const loginSetCookie = loginRes.headers.get('set-cookie') ?? '';
    assert.match(loginSetCookie, /Secure/i);
    cookie = extractCookiePair(loginSetCookie);
  });

  // 3. Persona & Memory read-only enforcement
  await t.test('persona seeds defaults, hot-reads manual edits, enforces SOUL.md read-only for AI', async () => {
    const listRes = await fetch(`${baseUrl}/api/persona`, { headers: { Cookie: cookie } });
    assert.equal(listRes.status, 200);
    const { files } = await listRes.json();
    assert.equal(files.length, 3);
    const soul = files.find((f) => f.key === 'SOUL.md');
    assert.equal(soul.aiEditable, false);
    assert.equal(soul.userEditable, true);

    // AI CANNOT edit SOUL.md
    await assert.rejects(
      () => mio.persona.write('SOUL.md', 'tampered', 'ai'),
      (err) => err instanceof SoulReadOnlyError,
    );

    // AI CAN edit MEMORY.md & IDENTITY.md
    await mio.persona.write('MEMORY.md', '# MEMORY\n- likes coffee\n', 'ai');
    await mio.persona.write('IDENTITY.md', '# IDENTITY\n- name: Mio\n', 'ai');

    // Manual PC disk edit is hot-read immediately
    const soulDiskPath = path.join(dataDir, 'persona', 'SOUL.md');
    writeFileSync(soulDiskPath, '# SOUL\nManual edit marker\n', 'utf8');
    const soulGet = await fetch(`${baseUrl}/api/persona/SOUL.md`, { headers: { Cookie: cookie } });
    const soulJson = await soulGet.json();
    assert.match(soulJson.file.content, /Manual edit marker/);

    // User CAN edit SOUL.md via API
    const soulPut = await fetch(`${baseUrl}/api/persona/SOUL.md`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '# SOUL\nAPI user edit\n' }),
    });
    assert.equal(soulPut.status, 200);
    assert.match(readFileSync(soulDiskPath, 'utf8'), /API user edit/);
  });

  // 4. Settings masking
  await t.test('settings always mask API keys', async () => {
    const putRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        theme: 'dark',
        providers: {
          gemini: { apiKey: 'AIzaSySecretKey1234567890', enabled: true },
        },
      }),
    });
    assert.equal(putRes.status, 200);
    const putText = await putRes.text();
    assert.equal(putText.includes('AIzaSySecretKey1234567890'), false);
    const putJson = JSON.parse(putText);
    assert.equal(putJson.settings.providers.gemini.hasApiKey, true);
    assert.equal(putJson.settings.providers.gemini.apiKeyMasked, 'AIza••••7890');

    // Clear key so next chat test triggers no-provider message cleanly
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        theme: 'light',
        providers: { gemini: { apiKey: '', enabled: false } },
      }),
    });
  });

  // 5. Threads, messages & SSE isolation
  await t.test('threads CRUD, messages persistence, and SSE debug log isolation', async () => {
    const threadsRes = await fetch(`${baseUrl}/api/threads`, { headers: { Cookie: cookie } });
    const { threads } = await threadsRes.json();
    assert.ok(threads.some((th) => th.id === 'main' && th.kind === 'main'));

    // Cannot delete main thread
    const delMain = await fetch(`${baseUrl}/api/threads/main`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delMain.status, 400);

    // Open normal SSE & debug SSE
    const normalCtrl = new AbortController();
    const debugCtrl = new AbortController();
    const normalRes = await fetch(`${baseUrl}/api/events`, {
      headers: { Cookie: cookie },
      signal: normalCtrl.signal,
    });
    const debugRes = await fetch(`${baseUrl}/api/events?debug=1`, {
      headers: { Cookie: cookie },
      signal: debugCtrl.signal,
    });

    const readChunks = async (res, target) => {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          target.buf += decoder.decode(value, { stream: true });
        }
      } catch {
        // aborted
      }
    };
    const normalBuf = { buf: '' };
    const debugBuf = { buf: '' };
    const p1 = readChunks(normalRes, normalBuf);
    const p2 = readChunks(debugRes, debugBuf);

    // Wait briefly for SSE connect
    await new Promise((r) => setTimeout(r, 80));

    // Create side thread
    const createRes = await fetch(`${baseUrl}/api/threads`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'テスト相談' }),
    });
    assert.equal(createRes.status, 201);
    const { thread } = await createRes.json();

    // Emit a debug log
    const dbgEntry = mio.db.appendDebugLog({
      level: 'info',
      source: 'harness',
      message: 'SECRET_INTERNAL_DEBUG_TOKEN',
    });
    mio.events.emitDebugLog(dbgEntry);

    // Post message without provider configured -> Mio replies with setup guidance
    const msgRes = await fetch(`${baseUrl}/api/threads/${thread.id}/messages`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'こんにちは' }),
    });
    assert.equal(msgRes.status, 201);

    await new Promise((r) => setTimeout(r, 150));

    normalCtrl.abort();
    debugCtrl.abort();
    await Promise.allSettled([p1, p2]);

    assert.match(normalBuf.buf, /thread\.created/);
    assert.match(normalBuf.buf, /chat\.message\.created/);
    assert.equal(normalBuf.buf.includes('SECRET_INTERNAL_DEBUG_TOKEN'), false);
    assert.match(debugBuf.buf, /SECRET_INTERNAL_DEBUG_TOKEN/);

    // Messages include user + assistant setup guidance
    const msgsRes = await fetch(`${baseUrl}/api/threads/${thread.id}/messages`, {
      headers: { Cookie: cookie },
    });
    const msgsJson = await msgsRes.json();
    assert.ok(msgsJson.items.length >= 2);
    assert.match(msgsJson.items[1].content, /APIキー/);

    // Debug logs API works
    const dbgRes = await fetch(`${baseUrl}/api/debug/logs`, { headers: { Cookie: cookie } });
    const dbgJson = await dbgRes.json();
    assert.ok(dbgJson.logs.some((l) => l.message === 'SECRET_INTERNAL_DEBUG_TOKEN'));

    // Delete side thread
    const delSide = await fetch(`${baseUrl}/api/threads/${thread.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delSide.status, 200);
  });

  // 6. Space DB isolation, snapshot, rollback, RPC, runtime injection, safety check
  await t.test('spaces deploy, validate safety, snapshot, rollback preserving DB, RPC, runtime injection', async () => {
    // Reject unsafe parent DOM access
    assert.throws(() =>
      validateSpaceFiles({ 'index.html': '<script>window.parent.document.body.innerHTML="x"</script>' }),
    );

    const placeholder = mio.spaces.createPlaceholder({
      title: '家計簿',
      description: '日々の収支管理',
      icon: '💰',
    });

    const v1 = await mio.spaces.deployVersion(
      placeholder.id,
      { 'index.html': '<!doctype html><html><head><title>v1</title></head><body>V1_APP</body></html>' },
      {
        title: '家計簿',
        description: '日々の収支管理',
        icon: '💰',
        collections: [{ name: 'expenses', label: '支出', fields: [{ name: 'amount', type: 'number' }] }],
      },
    );
    assert.equal(v1.space.version, 1);

    // Insert data via Space RPC (and test upsert via db.update!)
    const rpcInsert = await fetch(`${baseUrl}/api/spaces/${placeholder.id}/rpc`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'db.insert',
        params: { collection: 'expenses', data: { title: 'ランチ', amount: 1200, category: '食費' } },
      }),
    });
    assert.equal(rpcInsert.status, 200);
    const rpcInsertJson = await rpcInsert.json();
    assert.equal(rpcInsertJson.ok, true);

    const rpcUpsert = await fetch(`${baseUrl}/api/spaces/${placeholder.id}/rpc`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'db.update',
        params: { collection: 'kv', id: 'budget', data: { value: 50000 }, upsert: true },
      }),
    });
    assert.equal(rpcUpsert.status, 200);

    // Verify db.listCollections returns SpaceCollectionSchema[]
    const rpcCols = await fetch(`${baseUrl}/api/spaces/${placeholder.id}/rpc`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'db.listCollections' }),
    });
    const colsJson = await rpcCols.json();
    assert.equal(colsJson.ok, true);
    assert.ok(colsJson.result.some((c) => c.name === 'expenses'));

    // Verify theme.get returns MioDesignTokens directly
    const rpcTheme = await fetch(`${baseUrl}/api/spaces/${placeholder.id}/rpc`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'theme.get' }),
    });
    const themeJson = await rpcTheme.json();
    assert.equal(themeJson.ok, true);
    assert.ok(themeJson.result.colors && themeJson.result.colors.accent);

    // Deploy v2 (auto-snapshots v1!) with relative JS asset to verify capability token rewriting
    const v2 = await mio.spaces.deployVersion(
      placeholder.id,
      {
        'index.html': '<!doctype html><html><head><title>v2</title></head><body>V2_APP<script src="./app.js"></script></body></html>',
        'app.js': 'window.__SPACE_V2_OK__ = true;',
      },
      { title: '家計簿', description: '改訂版', icon: '💰' },
    );
    assert.equal(v2.space.version, 2);
    assert.ok(v2.snapshot);

    // Runtime HTML serves v2 with explicit server origin in CSP + injected SDK + capability token
    const rt1 = await fetch(`${baseUrl}/spaces-sandbox/${placeholder.id}/`, {
      headers: { Cookie: cookie },
    });
    assert.equal(rt1.status, 200);
    const csp = rt1.headers.get('content-security-policy') ?? '';
    assert.ok(csp.includes(baseUrl), `Expected explicit origin ${baseUrl} in CSP: ${csp}`);
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /base-uri 'none'/);
    const rt1Html = await rt1.text();
    assert.match(rt1Html, /V2_APP/);
    assert.ok(rt1Html.includes(`${baseUrl}/sdk/mio-space-sdk.browser.js`));
    assert.ok(rt1Html.includes(`${baseUrl}/sdk/mio-space-theme.css`));

    const capMatch = /\.\/app\.js\?mio_cap=([^"']+)/.exec(rt1Html);
    assert.ok(capMatch, 'Expected mio_cap token rewritten onto ./app.js');
    const capToken = capMatch[1];

    // Unauthenticated asset fetch WITHOUT token is rejected (401)
    const noTokenJs = await fetch(`${baseUrl}/spaces-sandbox/${placeholder.id}/app.js`);
    assert.equal(noTokenJs.status, 401);

    // Unauthenticated asset fetch WITH valid space-scoped token succeeds with CORP header
    const withTokenJs = await fetch(`${baseUrl}/spaces-sandbox/${placeholder.id}/app.js?mio_cap=${capToken}`);
    assert.equal(withTokenJs.status, 200);
    assert.equal(withTokenJs.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.equal(withTokenJs.headers.get('access-control-allow-origin'), '*');
    assert.match(await withTokenJs.text(), /__SPACE_V2_OK__/);

    // Token scoped to another space MUST be rejected (401)
    const wrongSpaceJs = await fetch(`${baseUrl}/spaces-sandbox/sp_other_space/app.js?mio_cap=${capToken}`);
    assert.equal(wrongSpaceJs.status, 401);

    // HTML document MUST still require owner cookie even with valid capability token
    const htmlWithCapOnly = await fetch(`${baseUrl}/spaces-sandbox/${placeholder.id}/index.html?mio_cap=${capToken}`);
    assert.equal(htmlWithCapOnly.status, 401);

    const rt2 = await fetch(`${baseUrl}/spaces/${placeholder.id}/runtime/`, {
      headers: { Cookie: cookie },
    });
    assert.equal(rt2.status, 200);
    assert.match(await rt2.text(), /V2_APP/);

    // Rollback to v1 snapshot — DB data MUST remain intact!
    const rbRes = await fetch(`${baseUrl}/api/spaces/${placeholder.id}/rollback`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshotId: v2.snapshot.id }),
    });
    assert.equal(rbRes.status, 200);
    const rbJson = await rbRes.json();
    assert.equal(rbJson.space.version, 1);

    const rtAfter = await fetch(`${baseUrl}/spaces-sandbox/${placeholder.id}/`, {
      headers: { Cookie: cookie },
    });
    assert.match(await rtAfter.text(), /V1_APP/);

    // Data aggregate confirms lunch expense is preserved after rollback!
    const aggRes = await fetch(`${baseUrl}/api/spaces/${placeholder.id}/data/aggregate`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ collection: 'expenses', op: 'sum', field: 'amount' }),
    });
    const aggJson = await aggRes.json();
    assert.equal(aggJson.total, 1200);

    // Space trigger register + fire posts cleanly to Main Chat
    const trgRes = await fetch(`${baseUrl}/api/spaces/${placeholder.id}/triggers`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'threshold',
        name: '予算アラート',
        instruction: '今月の食費が予算の80%を超えました。',
      }),
    });
    assert.equal(trgRes.status, 201);
    const { trigger } = await trgRes.json();

    const fireRes = await fetch(`${baseUrl}/api/spaces/${placeholder.id}/triggers/${trigger.id}/fire`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { ratio: '82%' } }),
    });
    assert.equal(fireRes.status, 200);

    const mainMsgs = await (
      await fetch(`${baseUrl}/api/threads/main/messages`, { headers: { Cookie: cookie } })
    ).json();
    const triggerMsg = mainMsgs.items.find((m) => m.content.includes('予算の80%'));
    assert.ok(triggerMsg);
    assert.equal(triggerMsg.content.includes('{"ratio"'), false, 'Trigger message must not leak raw JSON');

    // Delete space
    const delSpace = await fetch(`${baseUrl}/api/spaces/${placeholder.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delSpace.status, 200);
  });

  // 7. Attachments & SPA fallback & public SDK assets
  await t.test('attachments upload/fetch, public SDK assets, and SPA fallback', async () => {
    const form = new FormData();
    form.append('file', new Blob(['hello attachment'], { type: 'text/plain' }), 'memo.txt');
    const upRes = await fetch(`${baseUrl}/api/attachments`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: form,
    });
    assert.equal(upRes.status, 201);
    const { attachment } = await upRes.json();

    const dlRes = await fetch(`${baseUrl}${attachment.url}`, { headers: { Cookie: cookie } });
    assert.equal(dlRes.status, 200);
    assert.equal(await dlRes.text(), 'hello attachment');

    // Public SDK assets work without auth cookie and expose CORS/CORP headers for opaque iframes
    const sdkRes = await fetch(`${baseUrl}/sdk/mio-space-sdk.browser.js`);
    assert.equal(sdkRes.status, 200);
    assert.equal(sdkRes.headers.get('access-control-allow-origin'), '*');
    assert.equal(sdkRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
    const cssRes = await fetch(`${baseUrl}/sdk/mio-space-theme.css`);
    assert.equal(cssRes.status, 200);
    assert.equal(cssRes.headers.get('access-control-allow-origin'), '*');
    assert.equal(cssRes.headers.get('cross-origin-resource-policy'), 'cross-origin');

    // SPA fallback
    const spaRes = await fetch(`${baseUrl}/some/client/route`);
    assert.equal(spaRes.status, 200);
    assert.match(await spaRes.text(), /MIO_SPA/);
  });
});
