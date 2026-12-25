import { createSpaceHostBridge, type SpaceHostBridge } from '@mio/space-sdk/host';
import type { MioDesignTokens, SpaceId } from '@mio/shared';
import { api } from './api';

export interface SpaceHostBridgeOptions {
  spaceId: SpaceId;
  iframe: HTMLIFrameElement;
  getTokens: () => MioDesignTokens;
  onOpenChat?: (target: 'main' | 'side') => void;
}

export type SpaceHostBridgeController = SpaceHostBridge;

/**
 * Attaches the official `@mio/space-sdk` host bridge to a sandboxed Space iframe.
 * Handles `theme.get`/`theme.ready` automatically via the SDK, intercepts
 * `chat.openChat` locally to open the chat panel/sheet, and forwards all other
 * RPCs (`db.*`, `ai.*`, `chat.notify`, `chat.askInSideChat`, `trigger.*`) to
 * Mio's server HTTP RPC endpoint.
 */
export function attachSpaceHostBridge(
  options: SpaceHostBridgeOptions
): SpaceHostBridgeController {
  const { spaceId, iframe, getTokens, onOpenChat } = options;

  return createSpaceHostBridge({
    iframe,
    spaceId,
    getTheme: getTokens,
    rpcHandler: async (req) => {
      if (req.method === 'chat.openChat') {
        const target = req.params?.target === 'main' ? 'main' : 'side';
        onOpenChat?.(target);
        return { opened: true, target };
      }

      const res = await api.spaceRpc(spaceId, {
        method: req.method,
        ...(req.params !== undefined ? { params: req.params } : {}),
      });

      if (!res.ok) {
        const err = new Error(res.error.message) as Error & { code?: string };
        err.code = res.error.code;
        throw err;
      }
      return res.result;
    },
  });
}
