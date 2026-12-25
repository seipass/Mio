import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  SPACE_RPC_CHANNEL,
} from '@mio/shared';
import {
  MioSpaceRpcError,
  createMioSpaceClient,
  createSpaceHostBridge,
  generateThemeCss,
  tokensToCssVars,
} from '../dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');

function createMockWindow() {
  const listeners = new Map();
  const win = {
    parent: null,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchMessage(data, source) {
      const event = { data, source };
      for (const fn of listeners.get('message') ?? []) {
        fn(event);
      }
    },
    postMessage() {
      throw new Error('postMessage target must be wired');
    },
  };
  win.parent = win;
  return win;
}

function createConnectedPair(options = {}) {
  const hostWin = createMockWindow();
  const iframeWin = createMockWindow();
  iframeWin.parent = hostWin;

  iframeWin.postMessage = (data) => {
    queueMicrotask(() => iframeWin.dispatchMessage(data, hostWin));
  };
  hostWin.postMessage = (data) => {
    queueMicrotask(() => hostWin.dispatchMessage(data, iframeWin));
  };

  const iframeEl = { contentWindow: iframeWin };
  let currentTheme = options.initialTheme ?? DEFAULT_LIGHT_TOKENS;

  const host = createSpaceHostBridge({
    iframe: iframeEl,
    spaceId: options.spaceId ?? 'space-test',
    rpcHandler: options.rpcHandler ?? (async () => ({ ok: true })),
    getTheme: () => currentTheme,
    listenWindow: hostWin,
  });

  const client = createMioSpaceClient({
    listenWindow: iframeWin,
    targetWindow: hostWin,
    autoApplyTheme: false,
    timeoutMs: options.timeoutMs ?? 500,
  });

  return {
    hostWin,
    iframeWin,
    host,
    client,
    setTheme(tokens) {
      currentTheme = tokens;
      host.pushTheme(tokens);
    },
  };
}

describe('@mio/space-sdk RPC & host bridge', () => {
  it('correlates concurrent RPC requests and responses accurately', async () => {
    const calls = [];
    const { client, host } = createConnectedPair({
      rpcHandler: async (req) => {
        calls.push(req);
        if (req.method === 'db.insert') {
          await new Promise((r) => setTimeout(r, 20));
          return {
            id: 'item-1',
            collection: req.params.collection,
            data: req.params.data,
            createdAt: '2026-12-26T00:00:00.000Z',
            updatedAt: '2026-12-26T00:00:00.000Z',
          };
        }
        if (req.method === 'ai.generateText') {
          return '生成結果';
        }
        if (req.method === 'db.get') {
          return {
            id: req.params.id,
            collection: req.params.collection,
            data: { value: 42 },
            createdAt: '2026-12-26T00:00:00.000Z',
            updatedAt: '2026-12-26T00:00:00.000Z',
          };
        }
        return null;
      },
    });

    const [inserted, text, kvVal] = await Promise.all([
      client.db.insert('expenses', { title: 'ランチ', amount: 1200 }),
      client.ai.generate('要約して'),
      client.db.get('budget'),
    ]);

    assert.equal(inserted.id, 'item-1');
    assert.equal(inserted.data.title, 'ランチ');
    assert.equal(text, '生成結果');
    assert.equal(kvVal, 42);
    assert.equal(calls.every((c) => c.spaceId === 'space-test'), true);

    client.destroy();
    host.destroy();
  });

  it('propagates RPC errors as MioSpaceRpcError', async () => {
    const { client, host } = createConnectedPair({
      rpcHandler: async () => {
        const err = new Error('DB locked');
        err.code = 'SPACE_ERROR';
        throw err;
      },
    });

    await assert.rejects(
      () => client.db.query({ collection: 'notes' }),
      (err) => {
        assert.ok(err instanceof MioSpaceRpcError);
        assert.equal(err.code, 'SPACE_ERROR');
        assert.equal(err.message, 'DB locked');
        return true;
      },
    );

    client.destroy();
    host.destroy();
  });

  it('rejects requests on timeout when host does not respond', async () => {
    const iframeWin = createMockWindow();
    const deadHost = createMockWindow();
    iframeWin.parent = deadHost;
    deadHost.postMessage = () => {
      // swallow without replying
    };

    const client = createMioSpaceClient({
      listenWindow: iframeWin,
      targetWindow: deadHost,
      autoApplyTheme: false,
      timeoutMs: 40,
    });

    await assert.rejects(
      () => client.db.list(),
      (err) => {
        assert.ok(err instanceof MioSpaceRpcError);
        assert.equal(err.code, 'RPC_TIMEOUT');
        return true;
      },
    );

    client.destroy();
  });

  it('strictly ignores postMessage events from untrusted sources', async () => {
    let handlerCalls = 0;
    const hostWin = createMockWindow();
    const iframeWin = createMockWindow();
    const evilWin = createMockWindow();
    iframeWin.parent = hostWin;

    const host = createSpaceHostBridge({
      iframe: { contentWindow: iframeWin },
      spaceId: 'space-secure',
      rpcHandler: async () => {
        handlerCalls += 1;
        return { secret: 'nope' };
      },
      getTheme: () => DEFAULT_LIGHT_TOKENS,
      listenWindow: hostWin,
    });

    hostWin.dispatchMessage(
      {
        channel: SPACE_RPC_CHANNEL,
        type: 'request',
        id: 'spoof-1',
        method: 'db.listCollections',
      },
      evilWin,
    );

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(handlerCalls, 0);

    host.destroy();
  });

  it('pushes live theme updates to subscribers', async () => {
    const seen = [];
    const { client, host, setTheme } = createConnectedPair({
      initialTheme: DEFAULT_LIGHT_TOKENS,
    });

    const unsub = client.theme.subscribe((tokens) => {
      seen.push(tokens.mode);
    });

    const initial = await client.theme.get();
    assert.equal(initial.mode, 'light');

    setTheme(DEFAULT_DARK_TOKENS);
    await new Promise((r) => setTimeout(r, 20));

    assert.ok(seen.includes('light'));
    assert.ok(seen.includes('dark'));

    unsub();
    client.destroy();
    host.destroy();
  });

  it('supports chat.registerBridge and trigger API', async () => {
    const { client, host } = createConnectedPair({
      rpcHandler: async (req) => {
        if (req.method === 'trigger.register') {
          return {
            id: 'trg-1',
            spaceId: req.spaceId,
            kind: req.params.kind,
            name: req.params.name,
            instruction: req.params.instruction,
            enabled: true,
            createdAt: '2026-12-26T00:00:00.000Z',
            updatedAt: '2026-12-26T00:00:00.000Z',
          };
        }
        if (req.method === 'trigger.remove') {
          return { deleted: true, id: req.params.id };
        }
        return [];
      },
    });

    client.chat.registerBridge({
      summary: '月次家計簿',
      actions: [{ name: 'addExpense', description: '支出を記録' }],
    });
    assert.equal(client.chat.getBridge()?.summary, '月次家計簿');

    const created = await client.trigger.register({
      kind: 'threshold',
      name: '予算アラート',
      instruction: '食費が80%超えたら通知',
    });
    assert.equal(created.id, 'trg-1');
    assert.equal(await client.trigger.delete('trg-1'), true);

    client.destroy();
    host.destroy();
  });
});

describe('@mio/space-sdk theme & standalone browser bundle', () => {
  it('generates CSS custom properties and component styles for light and dark themes', async () => {
    const vars = tokensToCssVars(DEFAULT_LIGHT_TOKENS);
    assert.equal(vars['--mio-bg'], DEFAULT_LIGHT_TOKENS.colors.bg);
    assert.equal(vars['--mio-accent'], DEFAULT_LIGHT_TOKENS.colors.accent);
    assert.equal(vars['--mio-ink'], '#161816');
    assert.equal(vars['--mio-ease-out'], 'cubic-bezier(0.23, 1, 0.32, 1)');
    assert.equal(vars['--mio-text-sm'], '13px');
    assert.equal(vars['--mio-text-body'], '15px');
    assert.equal(vars['--mio-text-heading'], '18px');

    const darkVars = tokensToCssVars(DEFAULT_DARK_TOKENS);
    assert.equal(darkVars['--mio-ink'], '#F0F2EF');
    assert.equal(darkVars['--mio-ink-foreground'], '#111312');

    // Legacy token payloads without optional ink fields still produce valid ink vars
    const legacyLight = { ...DEFAULT_LIGHT_TOKENS, colors: { ...DEFAULT_LIGHT_TOKENS.colors } };
    delete legacyLight.colors.ink;
    delete legacyLight.colors.inkHover;
    delete legacyLight.colors.inkForeground;
    assert.equal(tokensToCssVars(legacyLight)['--mio-ink'], '#161816');

    const css = generateThemeCss();
    assert.ok(css.includes('[data-mio-theme="light"]'));
    assert.ok(css.includes('[data-mio-theme="dark"]'));
    assert.ok(css.includes('.mio-card'));
    assert.ok(css.includes('.mio-btn-primary'));
    assert.ok(css.includes('.mio-btn-accent'));
    assert.ok(css.includes('.mio-segmented'));
    assert.ok(css.includes('.mio-list-row'));
    assert.ok(css.includes('.mio-divider'));
    assert.ok(css.includes('.mio-num'));
    assert.ok(css.includes('.mio-input'));
    assert.ok(css.includes('.mio-badge'));
    assert.ok(css.includes('.mio-table'));
    assert.ok(css.includes('tabular-nums'));
    assert.ok(css.includes('scale(0.97)'));
    assert.ok(css.includes('@media (hover: hover) and (pointer: fine)'));
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
    assert.equal(/transition\s*:\s*all\b/i.test(css), false);

    const diskCss = await readFile(path.join(distDir, 'mio-space-theme.css'), 'utf8');
    assert.equal(diskCss, css);
  });

  it('executes dist/mio-space-sdk.browser.js as a zero-import IIFE attaching window.MioSpace', async () => {
    const bundle = await readFile(
      path.join(distDir, 'mio-space-sdk.browser.js'),
      'utf8',
    );
    assert.equal(/^\s*import\s+/m.test(bundle), false);
    assert.equal(/^\s*export\s+/m.test(bundle), false);

    const mockWin = createMockWindow();
    const sandbox = {
      window: mockWin,
      globalThis: mockWin,
      document: {
        documentElement: {
          setAttribute() {},
          style: { setProperty() {} },
        },
      },
      setTimeout,
      clearTimeout,
      console,
    };
    vm.runInNewContext(bundle, sandbox);

    assert.ok(mockWin.MioSpace);
    assert.ok(mockWin.MioSpaceSDK);
    assert.equal(mockWin.MioSpace.channel, SPACE_RPC_CHANNEL);
    assert.equal(typeof mockWin.MioSpace.db.get, 'function');
    assert.equal(typeof mockWin.MioSpace.db.set, 'function');
    assert.equal(typeof mockWin.MioSpace.ai.generate, 'function');
    assert.equal(typeof mockWin.MioSpace.chat.notify, 'function');
    assert.equal(typeof mockWin.MioSpace.trigger.register, 'function');
    assert.equal(typeof mockWin.MioSpace.theme.subscribe, 'function');
    mockWin.MioSpace.destroy();
  });
});
