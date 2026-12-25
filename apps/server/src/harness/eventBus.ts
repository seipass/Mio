import type { ServerResponse } from 'node:http';
import type { DebugLogEntry, ServerEvent } from '@mio/shared';
import { nowIso } from '../utils/ids.js';

interface SseClient {
  id: string;
  res: ServerResponse;
  includeDebug: boolean;
}

export class EventBus {
  private readonly clients = new Map<string, SseClient>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private clientSeq = 0;

  constructor() {
    this.heartbeatTimer = setInterval(() => {
      if (this.clients.size === 0) return;
      this.emit({ type: 'heartbeat', serverTime: nowIso() });
    }, 25_000);
  }

  addSseClient(res: ServerResponse, options: { includeDebug?: boolean } = {}): string {
    const id = `sse_${++this.clientSeq}`;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    const client: SseClient = {
      id,
      res,
      includeDebug: Boolean(options.includeDebug),
    };
    this.clients.set(id, client);

    this.writeEvent(res, {
      type: 'connected',
      serverTime: nowIso(),
      protocolVersion: 1,
    });

    res.on('close', () => {
      this.clients.delete(id);
    });

    return id;
  }

  removeClient(id: string): void {
    this.clients.delete(id);
  }

  /** Broadcasts a normal user-visible ServerEvent. Refuses to broadcast debug.log here. */
  emit(event: Exclude<ServerEvent, { type: 'debug.log' }>): void {
    for (const client of this.clients.values()) {
      this.writeEvent(client.res, event);
    }
  }

  /** Broadcasts an internal DebugLogEntry ONLY to clients that explicitly opted in (Settings debug view). */
  emitDebugLog(entry: DebugLogEntry): void {
    const event: ServerEvent = { type: 'debug.log', entry };
    for (const client of this.clients.values()) {
      if (!client.includeDebug) continue;
      this.writeEvent(client.res, event);
    }
  }

  private writeEvent(res: ServerResponse, event: ServerEvent): void {
    if (res.writableEnded) return;
    try {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    } catch {
      // Connection closed; cleanup happens on 'close'
    }
  }

  get clientCount(): number {
    return this.clients.size;
  }

  destroy(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.clients.values()) {
      try {
        client.res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
