import { SSE_PATH, type ServerEvent, type ServerEventType } from '@mio/shared';

export type ConnectionState = 'connecting' | 'open' | 'closed';

export interface SseSubscriptionOptions {
  includeDebug?: boolean;
  onEvent: (event: ServerEvent) => void;
  onStateChange?: (state: ConnectionState) => void;
}

const SERVER_EVENT_TYPE_MAP = {
  connected: true,
  heartbeat: true,
  'chat.message.created': true,
  'chat.message.delta': true,
  'chat.message.updated': true,
  'chat.message.finalized': true,
  'thread.created': true,
  'thread.updated': true,
  'thread.deleted': true,
  'task.updated': true,
  'task.removed': true,
  'space.updated': true,
  'space.deleted': true,
  'space.snapshot.created': true,
  'space.data.changed': true,
  'persona.updated': true,
  'settings.updated': true,
  'schedule.updated': true,
  'schedule.deleted': true,
  'integration.updated': true,
  'integration.deleted': true,
  'debug.log': true,
} satisfies Record<ServerEventType, true>;

const SERVER_EVENT_TYPES = Object.keys(SERVER_EVENT_TYPE_MAP) as ServerEventType[];

/**
 * Connects to Mio's real-time Server-Sent Events stream with exponential backoff reconnect.
 * By default, debug logs are NOT requested (`includeDebug: false`).
 *
 * Registers listeners for all named `ServerEventType` SSE events (since `EventSource.onmessage`
 * only fires for unnamed events) while keeping `onmessage` as a fallback.
 */
export function subscribeServerEvents(options: SseSubscriptionOptions): () => void {
  let closed = false;
  let source: EventSource | null = null;
  let retryTimer: number | null = null;
  let attempt = 0;

  const url = options.includeDebug ? `${SSE_PATH}?debug=1` : SSE_PATH;

  const connect = () => {
    if (closed) return;
    options.onStateChange?.('connecting');

    const es = new EventSource(url, { withCredentials: true });
    source = es;

    es.onopen = () => {
      attempt = 0;
      options.onStateChange?.('open');
    };

    const handleRaw = (raw: string) => {
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw) as ServerEvent;
        if (parsed && typeof parsed === 'object' && 'type' in parsed) {
          options.onEvent(parsed);
        }
      } catch {
        // Ignore malformed event payloads safely.
      }
    };

    const onNamedEvent: EventListener = (evt) => {
      if (evt instanceof MessageEvent && typeof evt.data === 'string') {
        handleRaw(evt.data);
      }
    };

    // Named SSE events emitted by `eventBus.ts` (`event: <type>\ndata: ...`)
    for (const type of SERVER_EVENT_TYPES) {
      if (type === 'debug.log' && !options.includeDebug) continue;
      es.addEventListener(type, onNamedEvent);
    }

    // Fallback for unnamed events (`data: ...`)
    es.onmessage = (evt) => {
      handleRaw(evt.data);
    };

    es.onerror = () => {
      es.close();
      if (source === es) source = null;
      if (closed) return;
      options.onStateChange?.('closed');
      attempt += 1;
      const delay = Math.min(15000, 1000 * Math.pow(1.6, attempt - 1));
      retryTimer = window.setTimeout(connect, delay);
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (source) {
      source.close();
      source = null;
    }
    options.onStateChange?.('closed');
  };
}
