/**
 * MioSpaceSDK Iframe Client.
 *
 * Communicates strictly over `window.parent.postMessage` using `SPACE_RPC_CHANNEL`
 * so sandboxed Spaces never touch arbitrary host files, secrets, or cross-space DBs.
 */

import {
  DEFAULT_LIGHT_TOKENS,
  SPACE_RPC_CHANNEL,
  SPACE_SDK_VERSION,
  type JsonObject,
  type JsonValue,
  type MioDesignTokens,
  type SpaceAiAnalyzeImageParams,
  type SpaceAiClassifyParams,
  type SpaceAiGenerateJsonParams,
  type SpaceAiGenerateTextParams,
  type SpaceCollectionSchema,
  type SpaceDataAggregateRequest,
  type SpaceDataAggregateResult,
  type SpaceDataItem,
  type SpaceDataQuery,
  type SpaceHostEvent,
  type SpaceRpcMessage,
  type SpaceRpcMethod,
  type SpaceRpcRequest,
  type SpaceRpcResponse,
  type SpaceTriggerRecord,
  type SpaceTriggerRegistration,
} from '@mio/shared';
import { applyThemeTokens } from './theme.js';

export const DEFAULT_RPC_TIMEOUT_MS = 30_000;
export const DEFAULT_KV_COLLECTION = 'kv';

export class MioSpaceRpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'MioSpaceRpcError';
    this.code = code;
  }
}

export interface MioSpaceBridgeDefinition {
  summary: string;
  collections?: SpaceCollectionSchema[];
  actions?: Array<{ name: string; description: string }>;
}

export interface MioSpaceClientOptions {
  /** Custom target window (defaults to `window.parent`). */
  targetWindow?: Window;
  /** Window used to listen for host responses/events (defaults to `window`). */
  listenWindow?: Window;
  /** Target origin for postMessage (defaults to `'*'` for sandboxed opaque origins). */
  targetOrigin?: string;
  /** RPC timeout in milliseconds (defaults to 30000). */
  timeoutMs?: number;
  /** Automatically apply CSS variables & `data-mio-theme` on theme changes (default true). */
  autoApplyTheme?: boolean;
  /** Target root element for CSS variables (defaults to `document.documentElement`). */
  themeRoot?: HTMLElement | null;
}

export interface MioSpaceDbApi {
  /** Fetches an item by `(collection, id)` or from the default `kv` collection by `(key)`. */
  get(key: string): Promise<JsonValue | null>;
  get(collection: string, id: string): Promise<SpaceDataItem | null>;
  /** Saves an item by `(collection, id, data)` or into the default `kv` collection by `(key, value)`. */
  set(key: string, value: JsonValue): Promise<SpaceDataItem>;
  set(collection: string, id: string, data: JsonObject): Promise<SpaceDataItem>;
  /** Inserts a new record into a collection with an auto-generated ID. */
  insert(collection: string, data: JsonObject): Promise<SpaceDataItem>;
  /** Updates an existing record by `(collection, id, data)`. */
  update(collection: string, id: string, data: JsonObject): Promise<SpaceDataItem>;
  /** Deletes a record by `(collection, id)` or from the default `kv` collection by `(key)`. */
  delete(key: string): Promise<boolean>;
  delete(collection: string, id: string): Promise<boolean>;
  /** Lists declared collections, or lists items in a specific collection when `collection` is given. */
  list(): Promise<SpaceCollectionSchema[]>;
  list(collection: string, options?: Omit<SpaceDataQuery, 'collection'>): Promise<SpaceDataItem[]>;
  /** Queries items in a collection with filters, ordering, and pagination. */
  query(query: SpaceDataQuery): Promise<SpaceDataItem[]>;
  /** Runs an aggregation (`count`, `sum`, `avg`, `min`, `max`) on a collection. */
  aggregate(req: SpaceDataAggregateRequest): Promise<SpaceDataAggregateResult>;
}

export interface MioSpaceAiApi {
  /** Generates natural text using the configured `spaceSdkLight` model. */
  generate(input: string | SpaceAiGenerateTextParams): Promise<string>;
  /** Generates structured JSON using the configured `spaceSdkLight` model. */
  generateJson<T extends JsonValue = JsonValue>(
    params: SpaceAiGenerateJsonParams,
  ): Promise<T>;
  /** Classifies text into one or more labels. */
  classify(params: SpaceAiClassifyParams): Promise<JsonValue>;
  /** Extracts structured fields from unstructured text (convenience wrapper over `ai.generateJson`). */
  extract<T extends JsonValue = JsonObject>(
    text: string,
    schemaHint: JsonObject,
    instruction?: string,
  ): Promise<T>;
  /** Analyzes an image data URL with a prompt. */
  analyzeImage(params: SpaceAiAnalyzeImageParams): Promise<string>;
}

export interface MioSpaceChatApi {
  /** Posts a natural notification message into Main Chat or the Space's side chat. */
  notify(message: string, target?: 'main' | 'side'): Promise<JsonValue>;
  /** Asks a question in this Space's linked side chat. */
  askInSideChat(message: string): Promise<JsonValue>;
  /** Asks the host UI to open Main Chat or this Space's side chat. */
  openChat(target?: 'main' | 'side'): Promise<JsonValue>;
  /** Registers this Space's schema/action summary for Main Chat data bridging. */
  registerBridge(definition: MioSpaceBridgeDefinition): void;
  /** Returns the currently registered bridge definition, if any. */
  getBridge(): MioSpaceBridgeDefinition | null;
}

export interface MioSpaceTriggerApi {
  /** Registers a schedule, event, or threshold trigger for this Space. */
  register(registration: SpaceTriggerRegistration): Promise<SpaceTriggerRecord>;
  /** Lists all triggers registered by this Space. */
  list(): Promise<SpaceTriggerRecord[]>;
  /** Deletes a trigger by ID. */
  delete(triggerId: string): Promise<boolean>;
}

export interface MioSpaceThemeApi {
  /** Fetches the current host design tokens and applies them to the document. */
  get(): Promise<MioDesignTokens>;
  /** Subscribes to live host theme changes. Returns an unsubscribe function. */
  subscribe(listener: (tokens: MioDesignTokens) => void): () => void;
}

export interface MioSpaceClient {
  readonly version: string;
  readonly channel: string;
  readonly db: MioSpaceDbApi;
  readonly ai: MioSpaceAiApi;
  readonly chat: MioSpaceChatApi;
  readonly trigger: MioSpaceTriggerApi;
  readonly theme: MioSpaceThemeApi;
  /** Subscribes to Space data change notifications pushed by the host (e.g. edits from Main Chat). */
  onDataChange(
    listener: (payload: {
      collection: string;
      action: 'insert' | 'update' | 'delete';
      id?: string;
    }) => void,
  ): () => void;
  /** Low-level RPC invocation helper. */
  call<T extends JsonValue = JsonValue>(
    method: SpaceRpcMethod,
    params?: JsonObject,
  ): Promise<T>;
  /** Removes global listeners and rejects pending requests. */
  destroy(): void;
}

interface PendingRequest {
  resolve: (value: JsonValue) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function createRequestId(counter: number): string {
  return `mio-rpc-${Date.now().toString(36)}-${counter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

function isRpcMessage(data: unknown): data is SpaceRpcMessage {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { channel?: unknown }).channel === SPACE_RPC_CHANNEL
  );
}

function isDataItemLike(value: unknown): value is SpaceDataItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string' &&
    typeof (value as { collection?: unknown }).collection === 'string' &&
    typeof (value as { data?: unknown }).data === 'object' &&
    (value as { data?: unknown }).data !== null
  );
}

export function createMioSpaceClient(
  options: MioSpaceClientOptions = {},
): MioSpaceClient {
  const listenWin =
    options.listenWindow ?? (typeof window !== 'undefined' ? window : undefined);
  const targetWin =
    options.targetWindow ??
    (listenWin && listenWin.parent !== listenWin ? listenWin.parent : listenWin);
  const targetOrigin = options.targetOrigin ?? '*';
  const timeoutMs = options.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
  const autoApplyTheme = options.autoApplyTheme ?? true;

  let seq = 0;
  let destroyed = false;
  let currentTokens: MioDesignTokens | null = null;
  let bridgeDef: MioSpaceBridgeDefinition | null = null;

  const pending = new Map<string, PendingRequest>();
  const themeListeners = new Set<(tokens: MioDesignTokens) => void>();
  const dataListeners = new Set<
    (payload: {
      collection: string;
      action: 'insert' | 'update' | 'delete';
      id?: string;
    }) => void
  >();

  function applyAndBroadcastTheme(tokens: MioDesignTokens): void {
    currentTokens = tokens;
    if (autoApplyTheme) {
      applyThemeTokens(tokens, options.themeRoot);
    }
    themeListeners.forEach((listener) => {
      try {
        listener(tokens);
      } catch {
        // Isolate subscriber errors.
      }
    });
  }

  function handleMessage(event: MessageEvent): void {
    if (destroyed) return;
    if (targetWin && event.source && event.source !== targetWin) {
      return;
    }
    if (!isRpcMessage(event.data)) return;

    const msg = event.data;
    if (msg.type === 'response') {
      const response = msg as SpaceRpcResponse;
      const entry = pending.get(response.id);
      if (!entry) return;
      pending.delete(response.id);
      clearTimeout(entry.timer);
      if (response.ok) {
        entry.resolve(response.result);
      } else {
        entry.reject(
          new MioSpaceRpcError(
            response.error?.code ?? 'RPC_ERROR',
            response.error?.message ?? 'Space RPC failed',
          ),
        );
      }
      return;
    }

    if (msg.type === 'event') {
      const hostEvent = msg as SpaceHostEvent;
      if (hostEvent.event === 'theme.changed' && hostEvent.payload?.tokens) {
        applyAndBroadcastTheme(hostEvent.payload.tokens);
      } else if (hostEvent.event === 'data.changed' && hostEvent.payload) {
        dataListeners.forEach((listener) => {
          try {
            listener(hostEvent.payload);
          } catch {
            // Isolate subscriber errors.
          }
        });
      }
    }
  }

  if (listenWin) {
    listenWin.addEventListener('message', handleMessage);
  }

  function call<T extends JsonValue = JsonValue>(
    method: SpaceRpcMethod,
    params?: JsonObject,
  ): Promise<T> {
    if (destroyed) {
      return Promise.reject(
        new MioSpaceRpcError('SDK_DESTROYED', 'MioSpaceClient has been destroyed'),
      );
    }
    if (!targetWin || typeof targetWin.postMessage !== 'function') {
      return Promise.reject(
        new MioSpaceRpcError('NO_HOST_WINDOW', 'Host window is unavailable for RPC'),
      );
    }

    seq += 1;
    const id = createRequestId(seq);
    const request: SpaceRpcRequest = {
      channel: SPACE_RPC_CHANNEL,
      type: 'request',
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(
          new MioSpaceRpcError(
            'RPC_TIMEOUT',
            `Space RPC "${method}" timed out after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);

      pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });

      try {
        targetWin.postMessage(request, targetOrigin);
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        reject(
          err instanceof Error
            ? err
            : new MioSpaceRpcError('POST_MESSAGE_FAILED', String(err)),
        );
      }
    });
  }

  const db: MioSpaceDbApi = {
    async get(collectionOrKey: string, id?: string): Promise<any> {
      if (id === undefined) {
        const result = await call<JsonValue>('db.get', {
          collection: DEFAULT_KV_COLLECTION,
          id: collectionOrKey,
        });
        if (result === null || result === undefined) return null;
        if (isDataItemLike(result) && 'value' in result.data) {
          return result.data.value ?? null;
        }
        return result;
      }
      const result = await call<JsonValue>('db.get', {
        collection: collectionOrKey,
        id,
      });
      return (result ?? null) as SpaceDataItem | null;
    },

    async set(
      collectionOrKey: string,
      idOrValue: string | JsonValue,
      data?: JsonObject,
    ): Promise<SpaceDataItem> {
      if (data === undefined) {
        return call<SpaceDataItem & JsonValue>('db.update', {
          collection: DEFAULT_KV_COLLECTION,
          id: collectionOrKey,
          data: { value: (idOrValue ?? null) as JsonValue },
          upsert: true,
        }) as unknown as Promise<SpaceDataItem>;
      }
      return call<SpaceDataItem & JsonValue>('db.update', {
        collection: collectionOrKey,
        id: String(idOrValue),
        data,
        upsert: true,
      }) as unknown as Promise<SpaceDataItem>;
    },

    async insert(collection: string, data: JsonObject): Promise<SpaceDataItem> {
      return call<SpaceDataItem & JsonValue>('db.insert', {
        collection,
        data,
      }) as unknown as Promise<SpaceDataItem>;
    },

    async update(
      collection: string,
      id: string,
      data: JsonObject,
    ): Promise<SpaceDataItem> {
      return call<SpaceDataItem & JsonValue>('db.update', {
        collection,
        id,
        data,
      }) as unknown as Promise<SpaceDataItem>;
    },

    async delete(collectionOrKey: string, id?: string): Promise<boolean> {
      const params: JsonObject =
        id === undefined
          ? { collection: DEFAULT_KV_COLLECTION, id: collectionOrKey }
          : { collection: collectionOrKey, id };
      const res = await call<JsonValue>('db.delete', params);
      if (typeof res === 'boolean') return res;
      if (typeof res === 'object' && res !== null && 'deleted' in res) {
        return Boolean((res as { deleted?: unknown }).deleted);
      }
      return true;
    },

    async list(
      collection?: string,
      listOptions?: Omit<SpaceDataQuery, 'collection'>,
    ): Promise<any> {
      if (collection === undefined) {
        return call<SpaceCollectionSchema[] & JsonValue>('db.listCollections');
      }
      return call<SpaceDataItem[] & JsonValue>('db.query', {
        collection,
        ...(listOptions as JsonObject | undefined),
      });
    },

    async query(query: SpaceDataQuery): Promise<SpaceDataItem[]> {
      return call<SpaceDataItem[] & JsonValue>(
        'db.query',
        query as unknown as JsonObject,
      ) as unknown as Promise<SpaceDataItem[]>;
    },

    async aggregate(
      req: SpaceDataAggregateRequest,
    ): Promise<SpaceDataAggregateResult> {
      return call<SpaceDataAggregateResult & JsonValue>(
        'db.aggregate',
        req as unknown as JsonObject,
      ) as unknown as Promise<SpaceDataAggregateResult>;
    },
  };

  const ai: MioSpaceAiApi = {
    async generate(input: string | SpaceAiGenerateTextParams): Promise<string> {
      const params: JsonObject =
        typeof input === 'string'
          ? { prompt: input }
          : (input as unknown as JsonObject);
      const res = await call<JsonValue>('ai.generateText', params);
      if (typeof res === 'string') return res;
      if (typeof res === 'object' && res !== null && typeof (res as { text?: unknown }).text === 'string') {
        return (res as { text: string }).text;
      }
      return String(res ?? '');
    },

    async generateJson<T extends JsonValue = JsonValue>(
      params: SpaceAiGenerateJsonParams,
    ): Promise<T> {
      return call<T>('ai.generateJson', params as unknown as JsonObject);
    },

    async classify(params: SpaceAiClassifyParams): Promise<JsonValue> {
      return call<JsonValue>('ai.classify', params as unknown as JsonObject);
    },

    async extract<T extends JsonValue = JsonObject>(
      text: string,
      schemaHint: JsonObject,
      instruction?: string,
    ): Promise<T> {
      const prompt = instruction
        ? `${instruction}\n\n---\n${text}`
        : `次のテキストから指定スキーマに沿って情報をJSONで抽出してください。\n\n---\n${text}`;
      return call<T>('ai.generateJson', {
        prompt,
        schemaHint,
      });
    },

    async analyzeImage(params: SpaceAiAnalyzeImageParams): Promise<string> {
      const res = await call<JsonValue>(
        'ai.analyzeImage',
        params as unknown as JsonObject,
      );
      if (typeof res === 'string') return res;
      if (typeof res === 'object' && res !== null && typeof (res as { text?: unknown }).text === 'string') {
        return (res as { text: string }).text;
      }
      return String(res ?? '');
    },
  };

  const chat: MioSpaceChatApi = {
    notify(message: string, target: 'main' | 'side' = 'main'): Promise<JsonValue> {
      return call<JsonValue>('chat.notify', { message, target });
    },
    askInSideChat(message: string): Promise<JsonValue> {
      return call<JsonValue>('chat.askInSideChat', { message });
    },
    openChat(target: 'main' | 'side' = 'side'): Promise<JsonValue> {
      return call<JsonValue>('chat.openChat', { target });
    },
    registerBridge(definition: MioSpaceBridgeDefinition): void {
      bridgeDef = definition;
      if (typeof window !== 'undefined') {
        (window as Window & { __MIO_SPACE_BRIDGE__?: MioSpaceBridgeDefinition }).__MIO_SPACE_BRIDGE__ =
          definition;
      }
    },
    getBridge(): MioSpaceBridgeDefinition | null {
      return bridgeDef;
    },
  };

  const trigger: MioSpaceTriggerApi = {
    async register(
      registration: SpaceTriggerRegistration,
    ): Promise<SpaceTriggerRecord> {
      return call<SpaceTriggerRecord & JsonValue>(
        'trigger.register',
        registration as unknown as JsonObject,
      ) as unknown as Promise<SpaceTriggerRecord>;
    },
    async list(): Promise<SpaceTriggerRecord[]> {
      return call<SpaceTriggerRecord[] & JsonValue>(
        'trigger.list',
      ) as unknown as Promise<SpaceTriggerRecord[]>;
    },
    async delete(triggerId: string): Promise<boolean> {
      const res = await call<JsonValue>('trigger.remove', { id: triggerId });
      if (typeof res === 'boolean') return res;
      if (typeof res === 'object' && res !== null && 'deleted' in res) {
        return Boolean((res as { deleted?: unknown }).deleted);
      }
      return true;
    },
  };

  const theme: MioSpaceThemeApi = {
    async get(): Promise<MioDesignTokens> {
      const res = await call<JsonValue>('theme.get');
      const tokens =
        typeof res === 'object' && res !== null && 'colors' in res
          ? (res as unknown as MioDesignTokens)
          : DEFAULT_LIGHT_TOKENS;
      applyAndBroadcastTheme(tokens);
      return tokens;
    },
    subscribe(listener: (tokens: MioDesignTokens) => void): () => void {
      themeListeners.add(listener);
      if (currentTokens) {
        try {
          listener(currentTokens);
        } catch {
          // Ignore synchronous listener errors.
        }
      }
      return () => {
        themeListeners.delete(listener);
      };
    },
  };

  function onDataChange(
    listener: (payload: {
      collection: string;
      action: 'insert' | 'update' | 'delete';
      id?: string;
    }) => void,
  ): () => void {
    dataListeners.add(listener);
    return () => {
      dataListeners.delete(listener);
    };
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    if (listenWin) {
      listenWin.removeEventListener('message', handleMessage);
    }
    pending.forEach((entry) => {
      clearTimeout(entry.timer);
      entry.reject(
        new MioSpaceRpcError('SDK_DESTROYED', 'MioSpaceClient has been destroyed'),
      );
    });
    pending.clear();
    themeListeners.clear();
    dataListeners.clear();
  }

  // Signal readiness to the host when running inside an iframe so initial theme is pushed promptly.
  if (listenWin && targetWin && listenWin.parent !== listenWin) {
    call<JsonValue>('theme.ready')
      .then((res) => {
        if (typeof res === 'object' && res !== null && 'colors' in res) {
          applyAndBroadcastTheme(res as unknown as MioDesignTokens);
        }
      })
      .catch(() => {
        // Host may respond via push event or standalone preview may not have a host yet.
      });
  }

  return {
    version: SPACE_SDK_VERSION,
    channel: SPACE_RPC_CHANNEL,
    db,
    ai,
    chat,
    trigger,
    theme,
    onDataChange,
    call,
    destroy,
  };
}
