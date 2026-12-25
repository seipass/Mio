import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AI_PROVIDER_IDS, PROVIDER_META } from '@mio/shared';
import { createMioServer } from '../dist/server.js';
import { MainDatabase } from '../dist/db/mainDb.js';

function makeTempDir() {
  return mkdtempSync(path.join(tmpdir(), 'mio-providers-test-'));
}

function extractCookiePair(setCookieHeader) {
  assert.ok(setCookieHeader, 'Expected Set-Cookie header');
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  return first.split(';')[0];
}

function createMockProviderServer() {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let jsonBody = null;
    try {
      jsonBody = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      jsonBody = null;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    requests.push({
      method: req.method,
      pathname: url.pathname,
      search: url.search,
      headers: req.headers,
      body: jsonBody,
    });

    // OpenAI-compatible /models (also used by openrouter/groq/lmstudio/ollama fallback)
    if (req.method === 'GET' && url.pathname.endsWith('/models') && !url.pathname.startsWith('/v1beta/')) {
      if (url.pathname === '/auth-fail/v1/models') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid API key' } }));
        return;
      }
      if (url.pathname === '/anthropic/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'claude-sonnet-4-5' },
              { id: 'claude-haiku-4-5' },
            ],
          }),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'z-model' },
            { id: 'a-model' },
            { id: 'a-model' },
            { id: '  ' },
          ],
        }),
      );
      return;
    }

    // Ollama /api/tags
    if (req.method === 'GET' && url.pathname === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            { name: 'qwen3:8b' },
            { name: 'gemma3:12b' },
            { name: 'qwen3:8b' },
          ],
        }),
      );
      return;
    }

    // Ollama fallback mode (404 on /api/tags)
    if (req.method === 'GET' && url.pathname === '/fallback/api/tags') {
      res.writeHead(404);
      res.end();
      return;
    }

    // Gemini /v1beta/models
    if (req.method === 'GET' && url.pathname === '/v1beta/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-pro',
              supportedGenerationMethods: ['generateContent', 'countTokens'],
            },
            {
              name: 'models/text-embedding-004',
              supportedGenerationMethods: ['embedContent'],
            },
            {
              name: 'models/gemini-2.5-flash',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
      );
      return;
    }

    // OpenAI-compatible & Azure chat/completions
    if (req.method === 'POST' && url.pathname.includes('/chat/completions')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: 'OK' } }],
        }),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  return { server, requests };
}

test('18 AI providers & live model discovery suite', async (t) => {
  const tempRoot = makeTempDir();
  const dataDir = path.join(tempRoot, 'data');

  const mock = createMockProviderServer();
  await new Promise((resolve) => mock.server.listen(0, '127.0.0.1', resolve));
  const mockPort = mock.server.address().port;
  const mockOrigin = `http://127.0.0.1:${mockPort}`;

  const mio = createMioServer({
    host: '127.0.0.1',
    port: 0,
    dataDir,
  });
  const { port } = await mio.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await mio.close();
    if (typeof mock.server.closeAllConnections === 'function') mock.server.closeAllConnections();
    await new Promise((resolve) => mock.server.close(resolve));
    rmSync(tempRoot, { recursive: true, force: true });
  });

  // Setup owner session
  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password-123' }),
  });
  assert.equal(setupRes.status, 201);
  const cookie = extractCookiePair(setupRes.headers.get('set-cookie'));

  await t.test('migrates legacy 4-provider SQLite settings without losing saved keys', () => {
    const legacyDbPath = path.join(tempRoot, 'legacy.sqlite');
    const legacyDb = new MainDatabase(legacyDbPath);
    const oldPayload = {
      theme: 'dark',
      locale: 'ja',
      providers: {
        gemini: { enabled: true, apiKey: 'AIzaLegacyKey9999', customModels: [' gemini-2.5-pro ', 'gemini-2.5-pro'] },
        anthropic: { enabled: false, apiKey: null, customModels: [] },
        openai: { enabled: false, apiKey: null, customModels: [] },
        openai_compatible: {
          enabled: true,
          apiKey: null,
          baseUrl: 'http://localhost:11434/v1',
          customModels: [],
        },
      },
      modelRoutes: {
        mainChat: { provider: 'gemini', model: 'gemini-2.5-pro' },
        spaceBuilder: { provider: 'gemini', model: 'gemini-2.5-pro' },
        generalTask: { provider: 'gemini', model: 'gemini-2.5-flash' },
        spaceSdkLight: { provider: 'gemini', model: 'gemini-2.5-flash' },
      },
      approval: { policy: 'balanced', allowedDirs: [] },
      browser: { enabled: true, cdpUrl: 'http://127.0.0.1:9222' },
      debugLogsEnabled: false,
    };
    legacyDb.db
      .prepare('UPDATE settings SET data_json = ? WHERE id = 1')
      .run(JSON.stringify(oldPayload));

    const stored = legacyDb.getStoredSettings();
    assert.equal(stored.providers.gemini.apiKey, 'AIzaLegacyKey9999');
    assert.deepEqual(stored.providers.gemini.customModels, ['gemini-2.5-pro']);
    assert.equal(stored.providers.openai_compatible.baseUrl, 'http://localhost:11434/v1');
    for (const id of AI_PROVIDER_IDS) {
      assert.ok(stored.providers[id], `Expected migrated provider entry for ${id}`);
    }
    const pub = legacyDb.getPublicSettings();
    assert.equal(pub.providers.gemini.apiKeyMasked, 'AIza••••9999');
    assert.equal(pub.providers.ollama.baseUrl, 'http://localhost:11434/v1');
    assert.equal(pub.providers.azure_openai.baseUrl, undefined);
    legacyDb.close();
  });

  await t.test('GET/PUT /api/settings exposes all 18 providers, masks keys, and deduplicates customModels', async () => {
    const getRes = await fetch(`${baseUrl}/api/settings`, { headers: { Cookie: cookie } });
    assert.equal(getRes.status, 200);
    const { settings } = await getRes.json();
    assert.equal(AI_PROVIDER_IDS.length, 18);
    for (const id of AI_PROVIDER_IDS) {
      assert.ok(settings.providers[id], `Missing provider ${id}`);
      assert.equal(settings.providers[id].hasApiKey, false);
    }

    const putRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providers: {
          openrouter: {
            apiKey: 'sk-or-v1-secret-1234',
            customModels: [' openai/gpt-5 ', 'anthropic/claude-sonnet-4.5', 'openai/gpt-5', ''],
          },
          azure_openai: {
            apiKey: 'az-secret-key-5678',
            baseUrl: `${mockOrigin}/openai/deployments/my-gpt41/chat/completions?api-version=2024-10-21`,
          },
        },
      }),
    });
    assert.equal(putRes.status, 200);
    const text = await putRes.text();
    assert.equal(text.includes('sk-or-v1-secret-1234'), false);
    assert.equal(text.includes('az-secret-key-5678'), false);
    const updated = JSON.parse(text).settings;
    assert.equal(updated.providers.openrouter.enabled, true);
    assert.equal(updated.providers.openrouter.hasApiKey, true);
    assert.equal(updated.providers.openrouter.apiKeyMasked, 'sk-o••••1234');
    assert.deepEqual(updated.providers.openrouter.customModels, [
      'openai/gpt-5',
      'anthropic/claude-sonnet-4.5',
    ]);
    assert.equal(updated.providers.azure_openai.apiKeyMasked, 'az-s••••5678');

    // Clear test keys afterward
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providers: {
          openrouter: { apiKey: '', enabled: false },
          azure_openai: { apiKey: '', enabled: false },
        },
      }),
    });
  });

  await t.test('ollama works without API key when enabled', async () => {
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providers: {
          ollama: { enabled: true, baseUrl: `${mockOrigin}/v1`, apiKey: '' },
        },
        modelRoutes: {
          mainChat: { provider: 'ollama', model: 'qwen3:8b' },
        },
      }),
    });

    assert.equal(mio.ai.hasAnyConfiguredProvider(), true);
    const resolved = mio.ai.resolve('mainChat');
    assert.ok(resolved);
    assert.equal(resolved.provider, 'ollama');
    assert.equal(resolved.apiKey, '');

    mock.requests.length = 0;
    const gen = await mio.ai.generate({
      role: 'mainChat',
      messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(gen.text, 'OK');
    assert.equal(gen.provider, 'ollama');
    const lastReq = mock.requests.at(-1);
    assert.equal(lastReq.pathname, '/v1/chat/completions');
    assert.equal(lastReq.headers.authorization, undefined);

    // Disable again
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ providers: { ollama: { enabled: false } } }),
    });
    assert.equal(mio.ai.hasAnyConfiguredProvider(), false);
  });

  await t.test('openrouter sends attribution headers & azure_openai sends api-key header', async () => {
    // OpenRouter testProvider
    mock.requests.length = 0;
    const orRes = await fetch(`${baseUrl}/api/settings/providers/test`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        apiKey: 'sk-or-test-key',
        baseUrl: `${mockOrigin}/openrouter/v1`,
        model: 'openai/gpt-5',
      }),
    });
    assert.equal(orRes.status, 200);
    const orJson = await orRes.json();
    assert.equal(orJson.ok, true);
    const orReq = mock.requests.at(-1);
    assert.equal(orReq.pathname, '/openrouter/v1/chat/completions');
    assert.equal(orReq.headers.authorization, 'Bearer sk-or-test-key');
    assert.equal(orReq.headers['http-referer'], 'https://mio.local');
    assert.equal(orReq.headers['x-title'], 'Mio');

    // Azure OpenAI testProvider (uses api-key header, NOT Authorization Bearer)
    mock.requests.length = 0;
    const azRes = await fetch(`${baseUrl}/api/settings/providers/test`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'azure_openai',
        apiKey: 'az-test-key',
        baseUrl: `${mockOrigin}/openai/deployments/gpt41-dep/chat/completions?api-version=2024-10-21`,
        model: 'gpt-4.1',
      }),
    });
    assert.equal(azRes.status, 200);
    const azJson = await azRes.json();
    assert.equal(azJson.ok, true);
    const azReq = mock.requests.at(-1);
    assert.equal(azReq.pathname, '/openai/deployments/gpt41-dep/chat/completions');
    assert.equal(azReq.search, '?api-version=2024-10-21');
    assert.equal(azReq.headers['api-key'], 'az-test-key');
    assert.equal(azReq.headers.authorization, undefined);

    // Azure OpenAI with resource base URL constructs deployment path
    mock.requests.length = 0;
    const azBaseRes = await fetch(`${baseUrl}/api/settings/providers/test`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'azure_openai',
        apiKey: 'az-base-key',
        baseUrl: `${mockOrigin}`,
        model: 'my-dep',
      }),
    });
    assert.equal(azBaseRes.status, 200);
    assert.equal((await azBaseRes.json()).ok, true);
    const azBaseReq = mock.requests.at(-1);
    assert.equal(azBaseReq.pathname, '/openai/deployments/my-dep/chat/completions');
    assert.equal(azBaseReq.search, '?api-version=2024-10-21');
    assert.equal(azBaseReq.headers['api-key'], 'az-base-key');
  });

  await t.test('perplexity omits response_format when jsonMode is true', async () => {
    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providers: {
          perplexity: { enabled: true, apiKey: 'pplx-key', baseUrl: `${mockOrigin}/pplx` },
        },
        modelRoutes: {
          generalTask: { provider: 'perplexity', model: 'sonar-pro' },
        },
      }),
    });
    mock.requests.length = 0;
    const res = await mio.ai.generate({
      role: 'generalTask',
      jsonMode: true,
      messages: [{ role: 'user', content: 'return json' }],
    });
    assert.equal(res.text, 'OK');
    assert.equal(mock.requests.at(-1).body.response_format, undefined);

    await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ providers: { perplexity: { enabled: false, apiKey: '' } } }),
    });
  });

  await t.test('POST /api/settings/providers/models discovers models for OpenAI-compat, Ollama, Gemini, Anthropic', async () => {
    // OpenAI-compatible (openrouter)
    mock.requests.length = 0;
    const orRes = await fetch(`${baseUrl}/api/settings/providers/models`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openrouter',
        apiKey: 'sk-or-disc',
        baseUrl: `${mockOrigin}/or/v1`,
      }),
    });
    assert.equal(orRes.status, 200);
    const orJson = await orRes.json();
    assert.equal(orJson.ok, true);
    assert.deepEqual(orJson.models, ['a-model', 'z-model']);
    assert.equal(mock.requests.at(-1).headers['http-referer'], 'https://mio.local');
    assert.equal(mock.requests.at(-1).headers['x-title'], 'Mio');

    // Ollama /api/tags
    const olRes = await fetch(`${baseUrl}/api/settings/providers/models`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'ollama',
        baseUrl: `${mockOrigin}/v1`,
      }),
    });
    assert.equal(olRes.status, 200);
    const olJson = await olRes.json();
    assert.equal(olJson.ok, true);
    assert.deepEqual(olJson.models, ['gemma3:12b', 'qwen3:8b']);

    // Gemini /v1beta/models filters generateContent & strips models/
    const gmRes = await fetch(`${baseUrl}/api/settings/providers/models`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'gemini',
        apiKey: 'gm-key',
        baseUrl: mockOrigin,
      }),
    });
    assert.equal(gmRes.status, 200);
    const gmJson = await gmRes.json();
    assert.equal(gmJson.ok, true);
    assert.deepEqual(gmJson.models, ['gemini-2.5-flash', 'gemini-2.5-pro']);

    // Anthropic /v1/models
    mock.requests.length = 0;
    const anRes = await fetch(`${baseUrl}/api/settings/providers/models`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'anthropic',
        apiKey: 'ant-key',
        baseUrl: `${mockOrigin}/anthropic`,
      }),
    });
    assert.equal(anRes.status, 200);
    const anJson = await anRes.json();
    assert.equal(anJson.ok, true);
    assert.deepEqual(anJson.models, ['claude-haiku-4-5', 'claude-sonnet-4-5']);
    assert.equal(mock.requests.at(-1).headers['x-api-key'], 'ant-key');
    assert.equal(mock.requests.at(-1).headers['anthropic-version'], '2023-06-01');

    // Non-discoverable provider returns recommended defaults
    const pxRes = await fetch(`${baseUrl}/api/settings/providers/models`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'perplexity' }),
    });
    assert.equal(pxRes.status, 200);
    const pxJson = await pxRes.json();
    assert.equal(pxJson.ok, true);
    assert.deepEqual(pxJson.models, PROVIDER_META.perplexity.defaultModels);

    // 401 returns clear Japanese error
    const failRes = await fetch(`${baseUrl}/api/settings/providers/models`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'groq',
        apiKey: 'bad-key',
        baseUrl: `${mockOrigin}/auth-fail/v1`,
      }),
    });
    assert.equal(failRes.status, 200);
    const failJson = await failRes.json();
    assert.equal(failJson.ok, false);
    assert.ok(failJson.message.includes('認証'));

    // Invalid provider ID -> 400
    const badRes = await fetch(`${baseUrl}/api/settings/providers/models`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'invalid_provider' }),
    });
    assert.equal(badRes.status, 400);
  });
});
