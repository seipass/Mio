/**
 * Spaces (personal mini-apps), snapshots/rollbacks, unified design tokens,
 * and MioSpaceSDK postMessage RPC protocol (SPEC 3.1 & 5).
 */

import type {
  ISOTimestamp,
  JsonObject,
  JsonValue,
  SnapshotId,
  SpaceId,
  ThreadId,
  TriggerId,
} from './common.js';

export const SPACE_SDK_VERSION = '0.1.0';
export const SPACE_RPC_CHANNEL = 'mio-space-sdk-v1';

// ---------------------------------------------------------------------------
// Space Lifecycle & Manifest
// ---------------------------------------------------------------------------

export type SpaceStatus =
  | 'creating'
  | 'ready'
  | 'updating'
  | 'error'
  | 'archived';

export const SPACE_TEMPLATE_TYPES = [
  'expense_tracker',
  'todo',
  'habit_tracker',
  'flashcards',
  'notes',
  'custom',
] as const;

export type SpaceTemplateType = (typeof SPACE_TEMPLATE_TYPES)[number];

/** Declares a Space's identity, data schema, and bridge capabilities. */
export interface SpaceManifest {
  id: SpaceId;
  slug: string;
  title: string;
  description: string;
  /** Single emoji or icon identifier (e.g. "💰", "wallet"). */
  icon: string;
  accentColor?: string;
  templateType?: SpaceTemplateType;
  version: number;
  sdkVersion: string;
  /** Entry HTML path relative to the Space sandbox root. */
  entry: string;
  /** Declared collection names stored in this Space's isolated SQLite DB. */
  collections: SpaceCollectionSchema[];
  /** Natural-language summary of what Main Chat can read/write via SpaceDataBridge. */
  bridgeSummary?: string;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface SpaceCollectionField {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'date' | 'json';
  required?: boolean;
  description?: string;
}

export interface SpaceCollectionSchema {
  name: string;
  label: string;
  description?: string;
  fields: SpaceCollectionField[];
}

export interface SpaceSummary {
  id: SpaceId;
  slug: string;
  title: string;
  description: string;
  icon: string;
  accentColor?: string;
  status: SpaceStatus;
  pinned: boolean;
  archived: boolean;
  sortOrder: number;
  version: number;
  /** Optional dedicated side-chat thread ID linked to this Space. */
  sideThreadId?: ThreadId;
  lastError?: string;
  updatedAt: ISOTimestamp;
}

export interface SpaceRecord extends SpaceSummary {
  manifest: SpaceManifest;
  /** Authenticated URL served inside the sandboxed iframe. */
  sandboxUrl: string;
  createdAt: ISOTimestamp;
}

export interface SpaceSnapshot {
  id: SnapshotId;
  spaceId: SpaceId;
  version: number;
  label: string;
  reason: 'auto_before_update' | 'manual' | 'rollback_backup';
  createdAt: ISOTimestamp;
}

export interface UpdateSpaceMetaRequest {
  title?: string;
  description?: string;
  icon?: string;
  accentColor?: string;
  pinned?: boolean;
  archived?: boolean;
  sortOrder?: number;
}

export interface ReorderSpacesRequest {
  orderedIds: SpaceId[];
}

export interface RollbackSpaceRequest {
  snapshotId: SnapshotId;
}

// ---------------------------------------------------------------------------
// Space Data Bridge (Main Chat <-> Space DB)
// ---------------------------------------------------------------------------

export type SpaceFilterOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains';

export interface SpaceDataFilter {
  field: string;
  op: SpaceFilterOp;
  value: JsonValue;
}

export interface SpaceDataQuery {
  collection: string;
  filters?: SpaceDataFilter[];
  orderBy?: string;
  orderDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface SpaceDataItem {
  id: string;
  collection: string;
  data: JsonObject;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface SpaceDataAggregateRequest {
  collection: string;
  op: 'count' | 'sum' | 'avg' | 'min' | 'max';
  field?: string;
  groupBy?: string;
  filters?: SpaceDataFilter[];
}

export interface SpaceDataAggregateResult {
  op: SpaceDataAggregateRequest['op'];
  total: number;
  groups?: Record<string, number>;
}

export type SpaceDataMutation =
  | { type: 'insert'; collection: string; data: JsonObject }
  | { type: 'update'; collection: string; id: string; data: JsonObject }
  | { type: 'delete'; collection: string; id: string };

/** Safe contract exposed to Main Chat & Harness to inspect/modify a Space's DB. */
export interface SpaceDataBridge {
  spaceId: SpaceId;
  listCollections(): Promise<SpaceCollectionSchema[]>;
  query(query: SpaceDataQuery): Promise<SpaceDataItem[]>;
  aggregate(req: SpaceDataAggregateRequest): Promise<SpaceDataAggregateResult>;
  mutate(mutation: SpaceDataMutation): Promise<SpaceDataItem | { deleted: true; id: string }>;
}

// ---------------------------------------------------------------------------
// Space Triggers (Phase 1 registration contract; full execution in Phase 3)
// ---------------------------------------------------------------------------

export type SpaceTriggerKind = 'schedule' | 'event' | 'threshold';

export interface SpaceTriggerRegistration {
  id?: TriggerId;
  spaceId?: SpaceId;
  kind: SpaceTriggerKind;
  name: string;
  /** Natural-language instruction passed when the trigger fires. */
  instruction: string;
  /** Cron expression or ISO timestamp when kind === 'schedule'. */
  schedule?: string;
  /** Event name or threshold condition config when kind === 'event' | 'threshold'. */
  condition?: JsonObject;
  enabled?: boolean;
}

export interface SpaceTriggerRecord extends Required<Pick<SpaceTriggerRegistration, 'id' | 'spaceId' | 'kind' | 'name' | 'instruction' | 'enabled'>> {
  schedule?: string;
  condition?: JsonObject;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

// ---------------------------------------------------------------------------
// Unified Mio Design Tokens (SPEC 3.1)
// ---------------------------------------------------------------------------

export interface MioDesignTokens {
  mode: 'light' | 'dark';
  colors: {
    bg: string;
    surface: string;
    surfaceElevated: string;
    surfaceMuted: string;
    border: string;
    borderStrong: string;
    text: string;
    textSecondary: string;
    textMuted: string;
    accent: string;
    accentHover: string;
    accentSoft: string;
    accentForeground: string;
    /** Optional high-contrast architectural ink tokens (primary controls & emphasis). */
    ink?: string;
    inkHover?: string;
    inkForeground?: string;
    success: string;
    warning: string;
    danger: string;
  };
  radius: {
    sm: string;
    md: string;
    lg: string;
    xl: string;
    full: string;
  };
  typography: {
    fontSans: string;
    fontMono: string;
    baseSize: string;
  };
  shadow: {
    sm: string;
    md: string;
    lg: string;
  };
}

export const DEFAULT_LIGHT_TOKENS: MioDesignTokens = {
  mode: 'light',
  colors: {
    bg: '#F5F6F4',
    surface: '#FFFFFF',
    surfaceElevated: '#FFFFFF',
    surfaceMuted: '#ECEEEB',
    border: '#E0E2DE',
    borderStrong: '#C6C9C3',
    text: '#161816',
    textSecondary: '#474B47',
    textMuted: '#626762',
    accent: '#16654E',
    accentHover: '#11523F',
    accentSoft: 'rgba(22, 101, 78, 0.09)',
    accentForeground: '#FFFFFF',
    ink: '#161816',
    inkHover: '#2A2E2A',
    inkForeground: '#FFFFFF',
    success: '#1B7A56',
    warning: '#A86414',
    danger: '#B9382C',
  },
  radius: {
    sm: '6px',
    md: '10px',
    lg: '14px',
    xl: '18px',
    full: '9999px',
  },
  typography: {
    fontSans: '"Plus Jakarta Sans", "Noto Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", system-ui, sans-serif',
    fontMono: '"JetBrains Mono", "SFMono-Regular", Consolas, Menlo, monospace',
    baseSize: '15px',
  },
  shadow: {
    sm: '0 1px 2px rgba(22, 24, 22, 0.04)',
    md: '0 4px 14px rgba(22, 24, 22, 0.06), 0 1px 2px rgba(22, 24, 22, 0.04)',
    lg: '0 12px 32px rgba(22, 24, 22, 0.09), 0 2px 6px rgba(22, 24, 22, 0.04)',
  },
};

export const DEFAULT_DARK_TOKENS: MioDesignTokens = {
  mode: 'dark',
  colors: {
    bg: '#111312',
    surface: '#181A19',
    surfaceElevated: '#202321',
    surfaceMuted: '#232624',
    border: '#2B2F2D',
    borderStrong: '#3C413E',
    text: '#F0F2EF',
    textSecondary: '#B4B9B4',
    textMuted: '#8A908A',
    accent: '#4BB591',
    accentHover: '#5EC5A2',
    accentSoft: 'rgba(75, 181, 145, 0.14)',
    accentForeground: '#0A1612',
    ink: '#F0F2EF',
    inkHover: '#DCE0DB',
    inkForeground: '#111312',
    success: '#4BB591',
    warning: '#DCA048',
    danger: '#E06C61',
  },
  radius: {
    sm: '6px',
    md: '10px',
    lg: '14px',
    xl: '18px',
    full: '9999px',
  },
  typography: {
    fontSans: '"Plus Jakarta Sans", "Noto Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", system-ui, sans-serif',
    fontMono: '"JetBrains Mono", "SFMono-Regular", Consolas, Menlo, monospace',
    baseSize: '15px',
  },
  shadow: {
    sm: '0 1px 2px rgba(0, 0, 0, 0.24)',
    md: '0 4px 14px rgba(0, 0, 0, 0.34), 0 1px 2px rgba(0, 0, 0, 0.24)',
    lg: '0 12px 32px rgba(0, 0, 0, 0.46), 0 2px 6px rgba(0, 0, 0, 0.28)',
  },
};

// ---------------------------------------------------------------------------
// postMessage RPC Protocol (sandboxed iframe <-> Mio Host UI <-> Harness)
// ---------------------------------------------------------------------------

export type SpaceRpcNamespace = 'db' | 'ai' | 'chat' | 'trigger' | 'theme';

export type SpaceDbMethod =
  | 'db.listCollections'
  | 'db.query'
  | 'db.get'
  | 'db.insert'
  | 'db.update'
  | 'db.delete'
  | 'db.aggregate';

export type SpaceAiMethod =
  | 'ai.generateText'
  | 'ai.generateJson'
  | 'ai.classify'
  | 'ai.analyzeImage';

export type SpaceChatMethod =
  | 'chat.notify'
  | 'chat.askInSideChat'
  | 'chat.openChat';

export type SpaceTriggerMethod =
  | 'trigger.register'
  | 'trigger.list'
  | 'trigger.remove';

export type SpaceThemeMethod =
  | 'theme.get'
  | 'theme.ready';

export type SpaceRpcMethod =
  | SpaceDbMethod
  | SpaceAiMethod
  | SpaceChatMethod
  | SpaceTriggerMethod
  | SpaceThemeMethod;

export interface SpaceAiGenerateTextParams {
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface SpaceAiGenerateJsonParams {
  prompt: string;
  systemPrompt?: string;
  schemaHint?: JsonObject;
}

export interface SpaceAiClassifyParams {
  text: string;
  labels: string[];
  multiLabel?: boolean;
}

export interface SpaceAiAnalyzeImageParams {
  prompt: string;
  /** Base64 data URL (e.g. data:image/jpeg;base64,...). */
  imageDataUrl: string;
}

export interface SpaceChatNotifyParams {
  message: string;
  target?: 'main' | 'side';
}

export interface SpaceRpcRequest {
  channel: typeof SPACE_RPC_CHANNEL;
  type: 'request';
  id: string;
  method: SpaceRpcMethod;
  params?: JsonObject;
}

export interface SpaceRpcSuccessResponse {
  channel: typeof SPACE_RPC_CHANNEL;
  type: 'response';
  id: string;
  ok: true;
  result: JsonValue;
}

export interface SpaceRpcErrorResponse {
  channel: typeof SPACE_RPC_CHANNEL;
  type: 'response';
  id: string;
  ok: false;
  error: {
    code: string;
    message: string;
  };
}

export type SpaceRpcResponse = SpaceRpcSuccessResponse | SpaceRpcErrorResponse;

/** Push events sent from host Mio UI into the sandboxed Space iframe. */
export type SpaceHostEvent =
  | {
      channel: typeof SPACE_RPC_CHANNEL;
      type: 'event';
      event: 'theme.changed';
      payload: { tokens: MioDesignTokens };
    }
  | {
      channel: typeof SPACE_RPC_CHANNEL;
      type: 'event';
      event: 'data.changed';
      payload: { collection: string; action: 'insert' | 'update' | 'delete'; id?: string };
    };

export type SpaceRpcMessage = SpaceRpcRequest | SpaceRpcResponse | SpaceHostEvent;

/** Optional host bootstrap payload injected when hosting a Space iframe. */
export interface SpaceSdkHostConfig {
  spaceId: SpaceId;
  version: number;
  tokens: MioDesignTokens;
  rpcChannel: typeof SPACE_RPC_CHANNEL;
}

/** REST body for forwarding a Space RPC request from the host UI to the server. */
export interface SpaceRpcHttpRequest {
  method: SpaceRpcMethod;
  params?: JsonObject;
}

export type SpaceRpcHttpResponse =
  | { ok: true; result: JsonValue }
  | { ok: false; error: { code: string; message: string } };
