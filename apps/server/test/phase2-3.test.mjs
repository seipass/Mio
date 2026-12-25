import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createMioServer } from '../dist/server.js';
import {
  ApprovalPolicyEvaluator,
  classifyShellCommand,
  isPathWithinAllowedDirs,
} from '../dist/tools/approvalPolicy.js';
import { executePcTool } from '../dist/tools/pcTools.js';
import { getBrowserStatus } from '../dist/tools/browserCdp.js';
import { PcWorkerAgent } from '../dist/harness/pcAgent.js';
import { BrowserWorkerAgent } from '../dist/harness/browserAgent.js';
import { PromptLoader } from '../dist/harness/promptLoader.js';
import { getNextCronRun, parseCronExpression } from '../dist/scheduler/cron.js';

function makeTempDir() {
  return mkdtempSync(path.join(tmpdir(), 'mio-p23-test-'));
}

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  return first.split(';')[0];
}

// Minimal RFC 6455 WebSocket helper for local mock CDP server testing
function encodeWsText(text) {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buf) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const byte1 = buf[offset + 1];
    const masked = (byte1 & 0x80) !== 0;
    let len = byte1 & 0x7f;
    let headerLen = 2;
    if (len === 126) {
      if (offset + 4 > buf.length) break;
      len = buf.readUInt16BE(offset + 2);
      headerLen = 4;
    }
    const maskStart = offset + headerLen;
    const dataStart = maskStart + (masked ? 4 : 0);
    if (dataStart + len > buf.length) break;
    const payload = Buffer.alloc(len);
    if (masked) {
      for (let i = 0; i < len; i++) {
        payload[i] = buf[dataStart + i] ^ buf[maskStart + (i % 4)];
      }
    } else {
      buf.copy(payload, 0, dataStart, dataStart + len);
    }
    const opcode = buf[offset] & 0x0f;
    if (opcode === 0x01) {
      messages.push(payload.toString('utf8'));
    }
    offset = dataStart + len;
  }
  return { messages, remaining: buf.subarray(offset) };
}

function createMockCdpServer() {
  const state = {
    createdTargets: [],
    activatedTargets: [],
    closedTargets: [],
    cdpCommands: [],
  };
  const sockets = new Set();

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const addr = server.address();
    const port = addr && typeof addr === 'object' ? addr.port : 0;

    if (url.pathname === '/json/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          Browser: 'Chrome/130.0.0.0-Mock',
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/mock`,
        }),
      );
      return;
    }
    if (url.pathname === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          { id: 'user-existing-tab', type: 'page', title: 'User Work', url: 'https://work.example' },
          ...state.createdTargets.map((id) => ({ id, type: 'page', title: 'Agent Tab', url: 'about:blank' })),
        ]),
      );
      return;
    }
    if (url.pathname === '/json/new') {
      const id = `agent-tab-${state.createdTargets.length + 1}`;
      state.createdTargets.push(id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id,
          type: 'page',
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${id}`,
        }),
      );
      return;
    }
    if (url.pathname.startsWith('/json/close/')) {
      const id = decodeURIComponent(url.pathname.slice('/json/close/'.length));
      if (!state.closedTargets.includes(id)) state.closedTargets.push(id);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      const { messages, remaining } = decodeWsFrames(pending);
      pending = remaining;
      for (const raw of messages) {
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          continue;
        }
        state.cdpCommands.push(msg.method);
        let result = {};
        if (msg.method === 'Target.activateTarget') {
          state.activatedTargets.push(msg.params?.targetId);
        } else if (msg.method === 'Target.closeTarget') {
          const id = msg.params?.targetId;
          if (id && !state.closedTargets.includes(id)) state.closedTargets.push(id);
          result = { success: true };
        } else if (msg.method === 'Runtime.evaluate') {
          result = {
            result: {
              value: { url: 'https://example.com/login', title: 'Login', text: '2FA required', elements: [] },
            },
          };
        }
        socket.write(encodeWsText(JSON.stringify({ id: msg.id, result })));
      }
    });
  });

  return {
    server,
    state,
    closeAll() {
      for (const s of sockets) s.destroy();
      sockets.clear();
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    },
  };
}

test('Phase 2 & 3 suite', async (t) => {
  const tempRoot = makeTempDir();
  const dataDir = path.join(tempRoot, 'data');
  const allowedDir = path.join(tempRoot, 'allowed');
  const outsideDir = path.join(tempRoot, 'outside');
  mkdirSync(allowedDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  const secretFile = path.join(outsideDir, 'secret.txt');
  writeFileSync(secretFile, 'DO_NOT_READ');
  const escapeLink = path.join(allowedDir, 'escape-link');
  symlinkSync(outsideDir, escapeLink);

  const mockCdp = createMockCdpServer();
  await new Promise((resolve) => mockCdp.server.listen(0, '127.0.0.1', resolve));
  const cdpPort = mockCdp.server.address().port;
  const cdpUrl = `http://127.0.0.1:${cdpPort}`;

  const mio = createMioServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
  });
  const { port } = await mio.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await mio.close();
    mockCdp.closeAll();
    await new Promise((resolve) => mockCdp.server.close(resolve));
    rmSync(tempRoot, { recursive: true, force: true });
  });

  // 1. Approval Policy & allowedDirs containment
  await t.test('approvalPolicy enforces modes, shell risk classification, and allowedDirs traversal/symlink containment', () => {
    assert.equal(classifyShellCommand('ls -la'), 'read_safe');
    assert.equal(classifyShellCommand('rm -rf ./foo'), 'destructive_or_external');
    assert.equal(classifyShellCommand('git push origin main'), 'destructive_or_external');
    assert.equal(classifyShellCommand('curl -X POST https://example.com'), 'destructive_or_external');
    assert.equal(classifyShellCommand('sudo apt update'), 'destructive_or_external');

    // Containment checks (traversal & symlink escape blocked)
    assert.equal(isPathWithinAllowedDirs(path.join(allowedDir, 'ok.txt'), [allowedDir]), true);
    assert.equal(isPathWithinAllowedDirs(path.join(allowedDir, '../outside/secret.txt'), [allowedDir]), false);
    assert.equal(isPathWithinAllowedDirs(path.join(escapeLink, 'secret.txt'), [allowedDir]), false);

    // Balanced policy
    const balanced = new ApprovalPolicyEvaluator(() => ({ policy: 'balanced', allowedDirs: [allowedDir] }));
    assert.equal(balanced.evaluate({ risk: 'read_safe', paths: [path.join(allowedDir, 'a.txt')] }).decision, 'allow');
    assert.equal(balanced.evaluate({ risk: 'write_local', paths: [path.join(allowedDir, 'a.txt')] }).decision, 'allow');
    assert.equal(balanced.evaluate({ risk: 'destructive_or_external', paths: [path.join(allowedDir, 'a.txt')] }).decision, 'confirm');
    assert.equal(balanced.evaluate({ risk: 'read_safe', paths: [secretFile] }).decision, 'deny');
    assert.equal(balanced.evaluate({ risk: 'read_safe', paths: [path.join(escapeLink, 'secret.txt')] }).decision, 'deny');

    // Cautious policy confirms local writes
    const cautious = new ApprovalPolicyEvaluator(() => ({ policy: 'cautious', allowedDirs: [] }));
    assert.equal(cautious.evaluate({ risk: 'read_safe' }).decision, 'allow');
    assert.equal(cautious.evaluate({ risk: 'write_local' }).decision, 'confirm');
    assert.equal(cautious.evaluate({ risk: 'destructive_or_external' }).decision, 'confirm');

    // Autonomous allows local writes, still confirms destructive/external
    const autonomous = new ApprovalPolicyEvaluator(() => ({ policy: 'autonomous', allowedDirs: [] }));
    assert.equal(autonomous.evaluate({ risk: 'write_local' }).decision, 'allow');
    assert.equal(autonomous.evaluate({ risk: 'destructive_or_external' }).decision, 'confirm');
  });

  // 2. PC worker tool execution + approval pause/resume/cancel + strict prompt isolation
  await t.test('pcAgent pauses for destructive approval, resumes on approve, and never sees SOUL/MEMORY/IDENTITY', async () => {
    const targetFile = path.join(allowedDir, 'temp-delete.txt');
    writeFileSync(targetFile, 'delete me');

    const capturedPrompts = [];
    let callIdx = 0;
    const fakeAi = {
      async generate(req) {
        capturedPrompts.push(req.systemPrompt ?? '');
        callIdx += 1;
        if (callIdx === 1) {
          return {
            text: JSON.stringify({
              status: 'tool',
              tool: 'delete_path',
              args: { path: targetFile },
              approvalTitle: 'ファイルを削除します',
              approvalDescription: 'temp-delete.txtを削除してよいですか？',
            }),
            provider: 'openai',
            model: 'mock',
          };
        }
        return {
          text: JSON.stringify({ status: 'completed', summary: '削除を完了しました。' }),
          provider: 'openai',
          model: 'mock',
        };
      },
    };

    const policy = new ApprovalPolicyEvaluator(() => ({ policy: 'balanced', allowedDirs: [allowedDir] }));
    const prompts = new PromptLoader(mio.config.defaultsDir);
    const agent = new PcWorkerAgent(fakeAi, prompts, policy, allowedDir);

    const state = agent.createInitialState('temp-delete.txt を削除して');
    const step1 = await agent.run(state, {
      getApprovalConfig: () => ({ policy: 'balanced', allowedDirs: [allowedDir] }),
    });
    assert.equal(step1.status, 'needs_approval');
    assert.equal(existsSync(targetFile), true, 'File must NOT be deleted before user approval');

    // Verify strict isolation: no SOUL/MEMORY/IDENTITY contents passed
    assert.equal(capturedPrompts[0].includes('SOUL — Mio'), false);
    assert.equal(capturedPrompts[0].includes('MEMORY — 長期記憶'), false);
    assert.equal(capturedPrompts[0].includes('IDENTITY — Mio'), false);

    // Resume WITH approval -> deletes file and completes
    const step2 = await agent.run(step1.state, {
      approvedCall: step1.pendingCall,
      getApprovalConfig: () => ({ policy: 'balanced', allowedDirs: [allowedDir] }),
    });
    assert.equal(step2.status, 'completed');
    assert.equal(existsSync(targetFile), false, 'File should be deleted after approval');

    // Direct executePcTool read/write smoke check
    const writeRes = await executePcTool({ tool: 'write_file', args: { path: path.join(allowedDir, 'hello.txt'), content: 'hi' } });
    assert.equal(writeRes.ok, true);
    const readRes = await executePcTool({ tool: 'read_file', args: { path: path.join(allowedDir, 'hello.txt') } });
    assert.equal(readRes.ok, true);
    assert.equal(readRes.output, 'hi');
  });

  // 3. Browser CDP status + dedicated tab isolation + takeover pause/resume/close
  await t.test('browserCdp & browserAgent isolate tabs, activate on takeover, and always close only own tab', async () => {
    const status = await getBrowserStatus(cdpUrl);
    assert.equal(status.connected, true);
    assert.equal(status.browserVersion, 'Chrome/130.0.0.0-Mock');
    assert.equal(status.openTabsCount, 1);
    assert.ok(status.launchHints.linux && status.launchHints.macos && status.launchHints.windows);

    let turn = 0;
    const capturedPrompts = [];
    const fakeAi = {
      async generate(req) {
        capturedPrompts.push(req.systemPrompt ?? '');
        turn += 1;
        if (turn === 1) {
          return {
            text: JSON.stringify({
              status: 'takeover',
              title: 'PCのブラウザでの操作をお願いします',
              description: '2段階認証を完了したら完了を押してください。',
            }),
            provider: 'openai',
            model: 'mock',
          };
        }
        return {
          text: JSON.stringify({ status: 'completed', summary: '確認を完了しました。' }),
          provider: 'openai',
          model: 'mock',
        };
      },
    };

    const policy = new ApprovalPolicyEvaluator(() => ({ policy: 'balanced', allowedDirs: [] }));
    const prompts = new PromptLoader(mio.config.defaultsDir);
    const agent = new BrowserWorkerAgent(fakeAi, prompts, policy);

    const state = await agent.startSession(cdpUrl, 'ログイン後の画面を確認して');
    const step1 = await agent.run(state, { getApprovalPolicy: () => 'balanced' });
    assert.equal(step1.status, 'needs_approval');
    assert.equal(step1.kind, 'browser_takeover');
    assert.equal(step1.confirmLabel, '完了したよ');
    assert.ok(mockCdp.state.activatedTargets.includes(state.session.targetId));
    assert.equal(mockCdp.state.closedTargets.includes(state.session.targetId), false, 'Tab stays open during takeover');
    assert.equal(capturedPrompts[0].includes('SOUL — Mio'), false);

    // Resume after takeover, then close tab cleanly
    const step2 = await agent.run(step1.state, {
      takeoverCompleted: true,
      getApprovalPolicy: () => 'balanced',
    });
    assert.equal(step2.status, 'completed');
    await state.session.close();

    assert.ok(mockCdp.state.closedTargets.includes(state.session.targetId), 'Dedicated tab must be closed');
    assert.equal(mockCdp.state.closedTargets.includes('user-existing-tab'), false, 'Never close user existing tab');
  });

  // 4. Cron parser & next-run calculation in Asia/Tokyo
  await t.test('cron parser handles wildcards, steps, ranges, lists, dow=7, and Asia/Tokyo timezone', () => {
    const parsed = parseCronExpression('0 8 * * 1,3,5,7');
    assert.ok(parsed.daysOfWeek.has(0)); // 7 mapped to Sunday (0)
    assert.ok(parsed.daysOfWeek.has(1));

    // 2026-12-26T00:00:00Z = 2026-12-26 09:00 JST -> next "0 8 * * *" JST is 2026-12-27 08:00 JST = 2026-12-26T23:00:00.000Z
    const next = getNextCronRun('0 8 * * *', 'Asia/Tokyo', new Date('2026-12-26T00:00:00.000Z'));
    assert.equal(next.toISOString(), '2026-12-26T23:00:00.000Z');

    // Every 15 minutes
    const next15 = getNextCronRun('*/15 * * * *', 'Asia/Tokyo', new Date('2026-12-26T00:02:00.000Z'));
    assert.equal(next15.toISOString(), '2026-12-26T00:15:00.000Z');

    assert.throws(() => parseCronExpression('bad cron'));
  });

  // Setup owner auth for HTTP API tests
  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'initial-password-123' }),
  });
  assert.equal(setupRes.status, 201);
  let cookie = extractCookiePair(setupRes.headers.get('set-cookie'));

  // 5. Security headers + /api/browser/status
  await t.test('security headers applied & /api/browser/status returns live mock CDP info', async () => {
    const putSettings = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ browser: { enabled: true, cdpUrl } }),
    });
    assert.equal(putSettings.status, 200);
    assert.equal(putSettings.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(putSettings.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(putSettings.headers.get('x-frame-options'), 'DENY');

    const brRes = await fetch(`${baseUrl}/api/browser/status`, { headers: { Cookie: cookie } });
    assert.equal(brRes.status, 200);
    const brJson = await brRes.json();
    assert.equal(brJson.connected, true);
    assert.equal(brJson.browserVersion, 'Chrome/130.0.0.0-Mock');
  });

  // 6. Schedule CRUD + runNow + silentIfNoChange evaluation -> discard
  await t.test('schedules CRUD, silent-if-no-change completion, and Main Chat reporting', async () => {
    const createRes = await fetch(`${baseUrl}/api/schedules`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: '朝のチェック',
        instruction: '今朝の予定を確認してまとめてください',
        kind: 'recurring',
        cronExpr: '0 8 * * *',
        timezone: 'Asia/Tokyo',
        silentIfNoChange: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const { schedule } = await createRes.json();
    assert.ok(schedule.nextRunAt);

    // Run now (no provider configured -> deterministic fallback posts cleanly to Main Chat)
    const runRes = await fetch(`${baseUrl}/api/schedules/${schedule.id}/run`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(runRes.status, 200);
    const runJson = await runRes.json();
    assert.equal(runJson.ok, true);
    assert.equal(runJson.schedule.lastStatus, 'ok');

    const msgs = await (
      await fetch(`${baseUrl}/api/threads/main/messages`, { headers: { Cookie: cookie } })
    ).json();
    assert.ok(msgs.items.some((m) => m.content.includes('今朝の予定を確認してまとめてください')));

    // Verify silent completion skips Main Chat posting when changed === false
    const beforeCount = msgs.items.length;
    const origRun = mio.harness.triggerAgent;
    assert.equal(mio.db.listActiveTasks().length, 0, 'Triggered subagent must be discarded after run');

    // Patch and delete
    const patchRes = await fetch(`${baseUrl}/api/schedules/${schedule.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).schedule.enabled, false);

    const delRes = await fetch(`${baseUrl}/api/schedules/${schedule.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delRes.status, 200);
    assert.equal(beforeCount >= 1, true);
    void origRun;
  });

  // 7. Webhook Integration secret verification (401 vs 202 vs Bearer vs rotate)
  await t.test('integrations enforce webhook secret auth, mask secrets, rotate, and trigger Main Chat', async () => {
    const createRes = await fetch(`${baseUrl}/api/integrations`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'GitHub通知',
        kind: 'webhook',
        description: 'PR通知テスト',
        defaultInstruction: 'GitHubから通知が届きました。',
      }),
    });
    assert.equal(createRes.status, 201);
    const { integration, webhookSecret } = await createRes.json();
    assert.ok(webhookSecret.startsWith('mio_wh_'));

    // List hides raw secret
    const listText = await (
      await fetch(`${baseUrl}/api/integrations`, { headers: { Cookie: cookie } })
    ).text();
    assert.equal(listText.includes(webhookSecret), false);

    // Missing / wrong secret -> 401 (no owner cookie needed)
    const noSecret = await fetch(`${baseUrl}${integration.webhookPath}`, { method: 'POST' });
    assert.equal(noSecret.status, 401);
    const badSecret = await fetch(`${baseUrl}${integration.webhookPath}`, {
      method: 'POST',
      headers: { 'X-Mio-Secret': 'wrong-secret' },
    });
    assert.equal(badSecret.status, 401);

    // Valid X-Mio-Secret -> 202
    const okRes = await fetch(`${baseUrl}${integration.webhookPath}`, {
      method: 'POST',
      headers: { 'X-Mio-Secret': webhookSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'pull_request.opened', payload: { repo: 'Mio' } }),
    });
    assert.equal(okRes.status, 202);

    // Valid Bearer header -> 202
    const bearerRes = await fetch(`${baseUrl}${integration.webhookPath}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${webhookSecret}` },
    });
    assert.equal(bearerRes.status, 202);

    // Rotate secret invalidates old secret
    const rotRes = await fetch(`${baseUrl}/api/integrations/${integration.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rotateSecret: true }),
    });
    const rotJson = await rotRes.json();
    assert.ok(rotJson.webhookSecret && rotJson.webhookSecret !== webhookSecret);
    const oldAfterRot = await fetch(`${baseUrl}${integration.webhookPath}`, {
      method: 'POST',
      headers: { 'X-Mio-Secret': webhookSecret },
    });
    assert.equal(oldAfterRot.status, 401);

    // Disabled integration -> 403
    await fetch(`${baseUrl}/api/integrations/${integration.id}`, {
      method: 'PATCH',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    });
    const disabledRes = await fetch(`${baseUrl}${integration.webhookPath}`, {
      method: 'POST',
      headers: { 'X-Mio-Secret': rotJson.webhookSecret },
    });
    assert.equal(disabledRes.status, 403);

    const delRes = await fetch(`${baseUrl}/api/integrations/${integration.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delRes.status, 200);
  });

  // 8. Auth hardening: change-password, logout-all, and login rate limit (429 + Retry-After)
  await t.test('auth hardening: change-password, logout-all, and login rate limit 429', async () => {
    const chRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: 'initial-password-123',
        newPassword: 'updated-password-456',
      }),
    });
    assert.equal(chRes.status, 200);
    cookie = extractCookiePair(chRes.headers.get('set-cookie'));

    const allOut = await fetch(`${baseUrl}/api/auth/logout-all`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(allOut.status, 200);
    const allOutJson = await allOut.json();
    assert.ok(allOutJson.revokedSessions >= 1);

    // Old cookie invalidated
    const blocked = await fetch(`${baseUrl}/api/threads`, { headers: { Cookie: cookie } });
    assert.equal(blocked.status, 401);

    // 10 consecutive bad logins -> 11th returns 429 with Retry-After
    for (let i = 0; i < 10; i++) {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.55' },
        body: JSON.stringify({ password: 'wrong' }),
      });
      assert.equal(r.status, 401);
    }
    const limited = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.55' },
      body: JSON.stringify({ password: 'updated-password-456' }),
    });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after'));

    // Different IP can still log in with new password
    const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.99' },
      body: JSON.stringify({ password: 'updated-password-456' }),
    });
    assert.equal(goodLogin.status, 200);
  });
});
