/**
 * MioSpaceSDK Host Bridge (used by apps/web to host sandboxed Space iframes).
 *
 * Strictly verifies `event.source === iframe.contentWindow` so messages from
 * other frames or browser extensions can never invoke Space RPCs.
 */

import {
  SPACE_RPC_CHANNEL,
  isSpaceRpcRequest,
  type JsonObject,
  type JsonValue,
  type MioDesignTokens,
  type SpaceHostEvent,
  type SpaceId,
  type SpaceRpcMethod,
  type SpaceRpcResponse,
} from '@mio/shared';

export interface SpaceHostRpcRequest {
  spaceId: SpaceId;
  id: string;
  method: SpaceRpcMethod;
  params?: JsonObject;
}

export type SpaceHostRpcHandler = (
  req: SpaceHostRpcRequest,
) => Promise<JsonValue>;

export interface CreateSpaceHostBridgeOptions {
  /** Target sandboxed iframe element. */
  iframe: HTMLIFrameElement;
  /** Space ID bound to this bridge instance. */
  spaceId: SpaceId;
  /** Dispatches validated RPC requests (e.g. via fetch to API_ROUTES.spaceRpc(spaceId)). */
  rpcHandler: SpaceHostRpcHandler;
  /** Returns the currently active Mio design tokens for `theme.get` / `theme.ready`. */
  getTheme: () => MioDesignTokens;
  /** Optional listener window (defaults to `window`). */
  listenWindow?: Window;
  /** Optional target origin for postMessage replies (defaults to `'*'` for sandboxed opaque origins). */
  targetOrigin?: string;
}

export interface SpaceHostBridge {
  /** Pushes updated Mio design tokens into the Space iframe. */
  pushTheme(tokens: MioDesignTokens): void;
  /** Notifies the Space iframe that its DB changed externally (e.g. via Main Chat). */
  pushDataChanged(payload: {
    collection: string;
    action: 'insert' | 'update' | 'delete';
    id?: string;
  }): void;
  /** Detaches event listeners and stops handling messages. */
  destroy(): void;
}

export function createSpaceHostBridge(
  options: CreateSpaceHostBridgeOptions,
): SpaceHostBridge {
  const { iframe, spaceId, rpcHandler, getTheme } = options;
  const listenWin =
    options.listenWindow ?? (typeof window !== 'undefined' ? window : undefined);
  const targetOrigin = options.targetOrigin ?? '*';
  let destroyed = false;

  function postToIframe(message: SpaceRpcResponse | SpaceHostEvent): void {
    if (destroyed) return;
    const win = iframe.contentWindow;
    if (!win || typeof win.postMessage !== 'function') return;
    try {
      win.postMessage(message, targetOrigin);
    } catch {
      // Ignore postMessage failures when iframe is navigating or detached.
    }
  }

  function handleMessage(event: MessageEvent): void {
    if (destroyed) return;
    const iframeWindow = iframe.contentWindow;
    // Strict source validation: only accept messages from this exact iframe.
    if (!iframeWindow || event.source !== iframeWindow) return;
    if (!isSpaceRpcRequest(event.data)) return;

    const req = event.data;

    if (req.method === 'theme.get' || req.method === 'theme.ready') {
      const tokens = getTheme();
      postToIframe({
        channel: SPACE_RPC_CHANNEL,
        type: 'response',
        id: req.id,
        ok: true,
        result: tokens as unknown as JsonValue,
      });
      if (req.method === 'theme.ready') {
        postToIframe({
          channel: SPACE_RPC_CHANNEL,
          type: 'event',
          event: 'theme.changed',
          payload: { tokens },
        });
      }
      return;
    }

    void rpcHandler({
      spaceId,
      id: req.id,
      method: req.method,
      ...(req.params !== undefined ? { params: req.params } : {}),
    })
      .then((result) => {
        postToIframe({
          channel: SPACE_RPC_CHANNEL,
          type: 'response',
          id: req.id,
          ok: true,
          result,
        });
      })
      .catch((err: unknown) => {
        const code =
          typeof err === 'object' &&
          err !== null &&
          typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : 'RPC_ERROR';
        const message =
          err instanceof Error ? err.message : String(err ?? 'Unknown error');
        postToIframe({
          channel: SPACE_RPC_CHANNEL,
          type: 'response',
          id: req.id,
          ok: false,
          error: { code, message },
        });
      });
  }

  if (listenWin) {
    listenWin.addEventListener('message', handleMessage);
  }

  return {
    pushTheme(tokens: MioDesignTokens): void {
      postToIframe({
        channel: SPACE_RPC_CHANNEL,
        type: 'event',
        event: 'theme.changed',
        payload: { tokens },
      });
    },
    pushDataChanged(payload): void {
      postToIframe({
        channel: SPACE_RPC_CHANNEL,
        type: 'event',
        event: 'data.changed',
        payload,
      });
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      if (listenWin) {
        listenWin.removeEventListener('message', handleMessage);
      }
    },
  };
}
