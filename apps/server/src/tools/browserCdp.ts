import {
  DEFAULT_BROWSER_CDP_URL,
  DEFAULT_BROWSER_LAUNCH_HINTS,
  type BrowserStatusResponse,
} from '@mio/shared';

interface CdpVersionResponse {
  Browser?: string;
  webSocketDebuggerUrl?: string;
}

interface CdpTargetInfo {
  id: string;
  type?: string;
  title?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

function normalizeCdpBase(cdpUrl?: string): string {
  const raw = (cdpUrl ?? DEFAULT_BROWSER_CDP_URL).trim();
  return raw.replace(/\/+$/, '');
}

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 4000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function getBrowserStatus(cdpUrl?: string): Promise<BrowserStatusResponse> {
  const base = normalizeCdpBase(cdpUrl);
  try {
    const version = await fetchJsonWithTimeout<CdpVersionResponse>(`${base}/json/version`);
    let openTabsCount = 0;
    try {
      const targets = await fetchJsonWithTimeout<CdpTargetInfo[]>(`${base}/json/list`);
      openTabsCount = Array.isArray(targets)
        ? targets.filter((t) => !t.type || t.type === 'page').length
        : 0;
    } catch {
      openTabsCount = 0;
    }

    return {
      connected: true,
      ...(version.Browser ? { browserVersion: version.Browser } : {}),
      ...(version.webSocketDebuggerUrl ? { webSocketUrl: version.webSocketDebuggerUrl } : {}),
      openTabsCount,
      launchHints: DEFAULT_BROWSER_LAUNCH_HINTS,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      connected: false,
      error: `CDP接続できませんでした（${base}: ${message}）`,
      launchHints: DEFAULT_BROWSER_LAUNCH_HINTS,
    };
  }
}

interface PendingCdpCall {
  resolve: (result: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Lightweight zero-dep Chrome DevTools Protocol client using Node 24 native WebSocket.
 * Manages strictly ONE dedicated tab created by this session and closes ONLY that tab.
 */
export class CdpTabSession {
  readonly baseUrl: string;
  readonly targetId: string;
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, PendingCdpCall>();
  private closed = false;

  private constructor(baseUrl: string, targetId: string, ws: WebSocket) {
    this.baseUrl = baseUrl;
    this.targetId = targetId;
    this.ws = ws;

    this.ws.addEventListener('message', (event) => {
      try {
        const text = typeof event.data === 'string' ? event.data : String(event.data);
        const msg = JSON.parse(text) as {
          id?: number;
          result?: Record<string, unknown>;
          error?: { message?: string };
        };
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(msg.error.message ?? 'CDP error'));
          } else {
            entry.resolve(msg.result ?? {});
          }
        }
      } catch {
        // ignore malformed event frames
      }
    });

    this.ws.addEventListener('close', () => {
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('CDP connection closed'));
      }
      this.pending.clear();
    });
  }

  /**
   * Opens a brand-new dedicated tab in the connected browser (never touches user's existing tabs).
   */
  static async openNewTab(cdpUrl?: string, initialUrl = 'about:blank'): Promise<CdpTabSession> {
    const base = normalizeCdpBase(cdpUrl);
    let target: CdpTargetInfo | null = null;

    // Prefer PUT /json/new (Chrome 115+), fallback to GET /json/new for mocks/older builds
    try {
      target = await fetchJsonWithTimeout<CdpTargetInfo>(
        `${base}/json/new?${encodeURIComponent(initialUrl)}`,
        { method: 'PUT' },
      );
    } catch {
      target = await fetchJsonWithTimeout<CdpTargetInfo>(
        `${base}/json/new?${encodeURIComponent(initialUrl)}`,
        { method: 'GET' },
      );
    }

    if (!target || !target.id || !target.webSocketDebuggerUrl) {
      throw new Error('Failed to create a dedicated browser tab via CDP.');
    }

    const ws = await new Promise<WebSocket>((resolve, reject) => {
      const socket = new WebSocket(target!.webSocketDebuggerUrl!);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error('CDP WebSocket connection timed out.'));
      }, 6000);
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('CDP WebSocket connection error.'));
      });
    });

    const session = new CdpTabSession(base, target.id, ws);
    await session.send('Page.enable').catch(() => undefined);
    await session.send('Runtime.enable').catch(() => undefined);
    return session;
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<Record<string, unknown>> {
    if (this.closed) {
      return Promise.reject(new Error('CDP session is closed.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command "${method}" timed out.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async navigate(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
    await this.wait(700);
  }

  async wait(ms: number): Promise<void> {
    const capped = Math.max(50, Math.min(ms, 10_000));
    await new Promise((r) => setTimeout(r, capped));
  }

  async evaluate(expression: string): Promise<unknown> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    const result = res.result as { value?: unknown } | undefined;
    return result?.value;
  }

  async inspectPage(): Promise<{
    url: string;
    title: string;
    text: string;
    elements: Array<{ tag: string; text: string; selector: string; type?: string }>;
  }> {
    const val = await this.evaluate(`(() => {
      const text = (document.body?.innerText || '').slice(0, 4000);
      const els = Array.from(document.querySelectorAll('a, button, input, select, textarea, [role="button"]'))
        .slice(0, 40)
        .map((el, i) => {
          const id = el.id ? '#' + el.id : '';
          const name = el.getAttribute('name') ? '[name="' + el.getAttribute('name') + '"]' : '';
          const selector = id || (el.tagName.toLowerCase() + name) || el.tagName.toLowerCase();
          return {
            tag: el.tagName.toLowerCase(),
            text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('value') || '').trim().slice(0, 80),
            selector,
            type: el.getAttribute('type') || undefined,
          };
        });
      return { url: location.href, title: document.title, text, elements: els };
    })()`);
    if (val && typeof val === 'object') {
      return val as {
        url: string;
        title: string;
        text: string;
        elements: Array<{ tag: string; text: string; selector: string; type?: string }>;
      };
    }
    return { url: '', title: '', text: '', elements: [] };
  }

  async click(selector: string): Promise<boolean> {
    const safeSel = JSON.stringify(selector);
    const val = await this.evaluate(`(() => {
      const el = document.querySelector(${safeSel});
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click();
      return true;
    })()`);
    return val === true;
  }

  async type(selector: string, text: string): Promise<boolean> {
    const safeSel = JSON.stringify(selector);
    const safeText = JSON.stringify(text);
    const val = await this.evaluate(`(() => {
      const el = document.querySelector(${safeSel});
      if (!el) return false;
      el.focus();
      el.value = ${safeText};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    return val === true;
  }

  async scroll(deltaY: number): Promise<void> {
    const safeY = Number.isFinite(deltaY) ? Math.round(deltaY) : 500;
    await this.evaluate(`window.scrollBy(0, ${safeY})`);
  }

  async screenshotBase64(): Promise<string> {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    return typeof res.data === 'string' ? res.data : '';
  }

  async activateTab(): Promise<void> {
    // Try CDP method first, fallback to HTTP /json/activate/<id>
    try {
      await this.send('Target.activateTarget', { targetId: this.targetId });
    } catch {
      await fetch(`${this.baseUrl}/json/activate/${encodeURIComponent(this.targetId)}`).catch(() => undefined);
    }
  }

  /** Closes ONLY the dedicated tab created by this session and tears down the WebSocket. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.send('Target.closeTarget', { targetId: this.targetId }, 2000).catch(() => undefined);
    } catch {
      // ignore
    }
    try {
      await fetch(`${this.baseUrl}/json/close/${encodeURIComponent(this.targetId)}`).catch(() => undefined);
    } catch {
      // ignore
    }
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}
