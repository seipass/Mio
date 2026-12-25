import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import {
  AI_PROVIDER_IDS,
  DEFAULT_APP_SETTINGS,
  DEFAULT_BROWSER_CDP_URL,
  DEFAULT_SCHEDULE_TIMEZONE,
  type ActiveTaskKind,
  type ActiveTaskStatus,
  type AIProviderId,
  type AppSettings,
  type AttachmentBlock,
  type BrowserConfig,
  type ChatMessage,
  type DebugLogEntry,
  type DebugLogLevel,
  type DebugLogSource,
  type IntegrationKind,
  type IntegrationRecord,
  type JsonObject,
  type MessageReplyRef,
  type RichBlock,
  type ScheduleKind,
  type ScheduleLastStatus,
  type ScheduleRecord,
  type ScheduleSource,
  type SpaceManifest,
  type SpaceRecord,
  type SpaceSnapshot,
  type SpaceStatus,
  type SpaceSummary,
  type SpaceTriggerKind,
  type SpaceTriggerRecord,
  type Thread,
  type ThreadKind,
  type UpdateSettingsRequest,
  maskApiKey,
  API_ROUTES,
} from '@mio/shared';
import { randomBytes } from 'node:crypto';
import { newId, nowIso } from '../utils/ids.js';

export interface StoredProviderSecret {
  enabled: boolean;
  apiKey: string | null;
  baseUrl?: string;
  customModels: string[];
}

export interface StoredSettings {
  theme: AppSettings['theme'];
  locale: 'ja';
  providers: Record<AIProviderId, StoredProviderSecret>;
  modelRoutes: AppSettings['modelRoutes'];
  approval: AppSettings['approval'];
  browser: BrowserConfig;
  debugLogsEnabled: boolean;
}

export interface AuthOwnerRecord {
  passwordHash: string;
  ownerName?: string;
  sessionSecret: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
}

export interface AttachmentRecord {
  id: string;
  kind: 'image' | 'file';
  name: string;
  mimeType: string;
  sizeBytes: number;
  storagePath: string;
  createdAt: string;
}

export interface SpaceAgentMessageRecord {
  id: number;
  spaceId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
}

export const MAIN_THREAD_ID = 'main';

function asStr(v: SQLOutputValue | undefined, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function asOptStr(v: SQLOutputValue | undefined): string | undefined {
  return typeof v === 'string' ? v : undefined;
}
function asNum(v: SQLOutputValue | undefined, fallback = 0): number {
  return typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : fallback;
}
function asBool(v: SQLOutputValue | undefined): boolean {
  return v === 1 || v === 1n;
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeCustomModels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export function createDefaultStoredSettings(): StoredSettings {
  const providers = {} as Record<AIProviderId, StoredProviderSecret>;
  for (const id of AI_PROVIDER_IDS) {
    const def = DEFAULT_APP_SETTINGS.providers[id];
    providers[id] = {
      enabled: def.enabled,
      apiKey: null,
      ...(def.baseUrl !== undefined ? { baseUrl: def.baseUrl } : {}),
      customModels: [...(def.customModels ?? [])],
    };
  }
  return {
    theme: DEFAULT_APP_SETTINGS.theme,
    locale: 'ja',
    providers,
    modelRoutes: {
      mainChat: { ...DEFAULT_APP_SETTINGS.modelRoutes.mainChat },
      spaceBuilder: { ...DEFAULT_APP_SETTINGS.modelRoutes.spaceBuilder },
      generalTask: { ...DEFAULT_APP_SETTINGS.modelRoutes.generalTask },
      spaceSdkLight: { ...DEFAULT_APP_SETTINGS.modelRoutes.spaceSdkLight },
    },
    approval: {
      policy: DEFAULT_APP_SETTINGS.approval.policy,
      allowedDirs: [...DEFAULT_APP_SETTINGS.approval.allowedDirs],
    },
    browser: {
      enabled: DEFAULT_APP_SETTINGS.browser?.enabled ?? true,
      cdpUrl: DEFAULT_APP_SETTINGS.browser?.cdpUrl ?? DEFAULT_BROWSER_CDP_URL,
    },
    debugLogsEnabled: DEFAULT_APP_SETTINGS.debugLogsEnabled,
  };
}

export function maskSettings(stored: StoredSettings): AppSettings {
  const providers = {} as AppSettings['providers'];
  for (const id of AI_PROVIDER_IDS) {
    const p = stored.providers[id] ?? { enabled: false, apiKey: null, customModels: [] };
    providers[id] = {
      id,
      enabled: p.enabled,
      hasApiKey: Boolean(p.apiKey && p.apiKey.trim().length > 0),
      apiKeyMasked: maskApiKey(p.apiKey),
      ...(p.baseUrl !== undefined ? { baseUrl: p.baseUrl } : {}),
      customModels: [...p.customModels],
    };
  }
  return {
    theme: stored.theme,
    locale: 'ja',
    providers,
    modelRoutes: {
      mainChat: { ...stored.modelRoutes.mainChat },
      spaceBuilder: { ...stored.modelRoutes.spaceBuilder },
      generalTask: { ...stored.modelRoutes.generalTask },
      spaceSdkLight: { ...stored.modelRoutes.spaceSdkLight },
    },
    approval: {
      policy: stored.approval.policy,
      allowedDirs: [...stored.approval.allowedDirs],
    },
    browser: {
      enabled: stored.browser.enabled,
      cdpUrl: stored.browser.cdpUrl,
    },
    debugLogsEnabled: stored.debugLogsEnabled,
  };
}

export class MainDatabase {
  readonly db: DatabaseSync;
  readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.init();
  }

  close(): void {
    if (this.db.isOpen) {
      this.db.close();
    }
  }

  private init(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS auth_owner (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        password_hash TEXT NOT NULL,
        owner_name TEXT,
        session_secret TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('main', 'side')),
        title TEXT NOT NULL,
        space_id TEXT,
        last_message_preview TEXT,
        unread_count INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        blocks_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('streaming', 'final', 'error', 'cancelled')),
        reply_to_json TEXT,
        client_message_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_messages_thread_created ON messages(thread_id, created_at);

      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'file')),
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        storage_path TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS spaces (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        icon TEXT NOT NULL,
        accent_color TEXT,
        status TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        side_thread_id TEXT,
        last_error TEXT,
        manifest_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS space_snapshots (
        id TEXT PRIMARY KEY,
        space_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        label TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_snapshots_space ON space_snapshots(space_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS space_agent_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        space_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_space_agent_msgs ON space_agent_messages(space_id, id);

      CREATE TABLE IF NOT EXISTS space_triggers (
        id TEXT PRIMARY KEY,
        space_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        instruction TEXT NOT NULL,
        schedule TEXT,
        condition_json TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_triggers_space ON space_triggers(space_id);

      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        data_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS active_tasks (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        label TEXT NOT NULL,
        kind TEXT,
        cancellable INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        space_id TEXT,
        pending_question_id TEXT,
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        instruction TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('once', 'recurring')),
        run_at TEXT,
        cron_expr TEXT,
        timezone TEXT NOT NULL DEFAULT 'Asia/Tokyo',
        enabled INTEGER NOT NULL DEFAULT 1,
        silent_if_no_change INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT 'chat',
        space_id TEXT,
        last_run_at TEXT,
        next_run_at TEXT,
        last_status TEXT DEFAULT 'idle',
        last_summary TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules(enabled, next_run_at);

      CREATE TABLE IF NOT EXISTS integrations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'webhook',
        description TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        default_instruction TEXT NOT NULL,
        secret_hash TEXT NOT NULL,
        secret_preview TEXT NOT NULL,
        last_triggered_at TEXT,
        trigger_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS debug_logs (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        level TEXT NOT NULL,
        source TEXT NOT NULL,
        message TEXT NOT NULL,
        thread_id TEXT,
        space_id TEXT,
        task_id TEXT,
        meta_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_debug_logs_ts ON debug_logs(timestamp DESC);
    `);

    // Additive migration for Phase 1 DBs missing active_tasks.kind
    const taskCols = this.db.prepare('PRAGMA table_info(active_tasks)').all();
    if (!taskCols.some((c) => c.name === 'kind')) {
      this.db.exec('ALTER TABLE active_tasks ADD COLUMN kind TEXT');
    }

    // Seed Main Chat thread
    const existingMain = this.db.prepare('SELECT id FROM threads WHERE id = ?').get(MAIN_THREAD_ID);
    if (!existingMain) {
      const ts = nowIso();
      this.db
        .prepare(
          `INSERT INTO threads (id, kind, title, space_id, last_message_preview, unread_count, archived, created_at, updated_at)
           VALUES (?, 'main', ?, NULL, ?, 0, 0, ?, ?)`,
        )
        .run(
          MAIN_THREAD_ID,
          'Main Chat',
          'こんにちは、Mioです。何かお手伝いできることはありますか？',
          ts,
          ts,
        );

      const welcomeId = newId('msg');
      const welcomeText =
        'こんにちは、Mioです。日常の相談から「家計簿を作って」「単語帳が欲しい」といった専用スペースの作成まで、いつでも気軽に話しかけてくださいね。';
      const welcomeBlocks: RichBlock[] = [
        { id: newId('blk'), type: 'markdown', content: welcomeText },
      ];
      this.db
        .prepare(
          `INSERT INTO messages (id, thread_id, role, content, blocks_json, status, reply_to_json, client_message_id, created_at, updated_at)
           VALUES (?, ?, 'assistant', ?, ?, 'final', NULL, NULL, ?, ?)`,
        )
        .run(welcomeId, MAIN_THREAD_ID, welcomeText, JSON.stringify(welcomeBlocks), ts, ts);
    }

    // Seed Settings
    const existingSettings = this.db.prepare('SELECT id FROM settings WHERE id = 1').get();
    if (!existingSettings) {
      this.db
        .prepare('INSERT INTO settings (id, data_json, updated_at) VALUES (1, ?, ?)')
        .run(JSON.stringify(createDefaultStoredSettings()), nowIso());
    }

    // Clear stale running tasks left over from previous crash/restart
    this.db
      .prepare("DELETE FROM active_tasks WHERE status IN ('running', 'cancelling')")
      .run();
  }

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------

  getAuthOwner(): AuthOwnerRecord | null {
    const row = this.db.prepare('SELECT * FROM auth_owner WHERE id = 1').get();
    if (!row) return null;
    return {
      passwordHash: asStr(row.password_hash),
      ownerName: asOptStr(row.owner_name),
      sessionSecret: asStr(row.session_secret),
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  createAuthOwner(passwordHash: string, ownerName?: string): AuthOwnerRecord {
    const ts = nowIso();
    const secret = randomBytes(32).toString('hex');
    this.db
      .prepare(
        `INSERT INTO auth_owner (id, password_hash, owner_name, session_secret, created_at, updated_at)
         VALUES (1, ?, ?, ?, ?, ?)`,
      )
      .run(passwordHash, ownerName ?? null, secret, ts, ts);
    return {
      passwordHash,
      ownerName,
      sessionSecret: secret,
      createdAt: ts,
      updatedAt: ts,
    };
  }

  createSession(tokenHash: string, expiresAt: string): SessionRecord {
    const createdAt = nowIso();
    this.db
      .prepare('INSERT OR REPLACE INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)')
      .run(tokenHash, createdAt, expiresAt);
    return { tokenHash, createdAt, expiresAt };
  }

  getSession(tokenHash: string): SessionRecord | null {
    const row = this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
    if (!row) return null;
    return {
      tokenHash: asStr(row.token_hash),
      createdAt: asStr(row.created_at),
      expiresAt: asStr(row.expires_at),
    };
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteAllSessions(): number {
    const res = this.db.prepare('DELETE FROM sessions').run();
    return res.changes;
  }

  updateAuthOwnerPassword(passwordHash: string): void {
    const ts = nowIso();
    this.db
      .prepare('UPDATE auth_owner SET password_hash = ?, updated_at = ? WHERE id = 1')
      .run(passwordHash, ts);
  }

  pruneExpiredSessions(): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
  }

  // -------------------------------------------------------------------------
  // Threads
  // -------------------------------------------------------------------------

  private rowToThread(row: Record<string, SQLOutputValue>): Thread {
    const spaceId = asOptStr(row.space_id);
    const preview = asOptStr(row.last_message_preview);
    return {
      id: asStr(row.id),
      kind: asStr(row.kind, 'side') as ThreadKind,
      title: asStr(row.title),
      ...(spaceId ? { spaceId } : {}),
      ...(preview !== undefined ? { lastMessagePreview: preview } : {}),
      unreadCount: asNum(row.unread_count),
      archived: asBool(row.archived),
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  listThreads(): Thread[] {
    const rows = this.db
      .prepare("SELECT * FROM threads ORDER BY CASE WHEN kind = 'main' THEN 0 ELSE 1 END, updated_at DESC")
      .all();
    return rows.map((r) => this.rowToThread(r));
  }

  getThread(threadId: string): Thread | null {
    const row = this.db.prepare('SELECT * FROM threads WHERE id = ?').get(threadId);
    return row ? this.rowToThread(row) : null;
  }

  createThread(input: { id?: string; kind?: ThreadKind; title: string; spaceId?: string }): Thread {
    const id = input.id ?? newId('thr');
    const kind: ThreadKind = input.kind ?? 'side';
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO threads (id, kind, title, space_id, last_message_preview, unread_count, archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, 0, 0, ?, ?)`,
      )
      .run(id, kind, input.title, input.spaceId ?? null, ts, ts);
    return this.getThread(id)!;
  }

  updateThread(
    threadId: string,
    patch: { title?: string; archived?: boolean; unreadCount?: number; lastMessagePreview?: string; spaceId?: string },
  ): Thread | null {
    const existing = this.getThread(threadId);
    if (!existing) return null;
    const ts = nowIso();
    const title = patch.title ?? existing.title;
    const archived = patch.archived ?? existing.archived;
    const unreadCount = patch.unreadCount ?? existing.unreadCount;
    const preview = patch.lastMessagePreview ?? existing.lastMessagePreview ?? null;
    const spaceId = patch.spaceId ?? existing.spaceId ?? null;
    this.db
      .prepare(
        `UPDATE threads
         SET title = ?, archived = ?, unread_count = ?, last_message_preview = ?, space_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(title, archived ? 1 : 0, unreadCount, preview, spaceId, ts, threadId);
    return this.getThread(threadId);
  }

  deleteThread(threadId: string): boolean {
    if (threadId === MAIN_THREAD_ID) return false;
    const res = this.db.prepare('DELETE FROM threads WHERE id = ?').run(threadId);
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  private rowToMessage(row: Record<string, SQLOutputValue>): ChatMessage {
    const replyRaw = asOptStr(row.reply_to_json);
    const replyTo = replyRaw ? safeJsonParse<MessageReplyRef | undefined>(replyRaw, undefined) : undefined;
    return {
      id: asStr(row.id),
      threadId: asStr(row.thread_id),
      role: asStr(row.role, 'assistant') as ChatMessage['role'],
      content: asStr(row.content),
      blocks: safeJsonParse<RichBlock[]>(asStr(row.blocks_json, '[]'), []),
      status: asStr(row.status, 'final') as ChatMessage['status'],
      ...(replyTo ? { replyTo } : {}),
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  listMessages(
    threadId: string,
    options: { limit?: number; cursor?: string } = {},
  ): { items: ChatMessage[]; nextCursor: string | null; hasMore: boolean } {
    const limit = Math.max(1, Math.min(200, options.limit ?? 100));
    let rows: Record<string, SQLOutputValue>[];
    if (options.cursor) {
      rows = this.db
        .prepare(
          `SELECT * FROM messages
           WHERE thread_id = ? AND rowid < (SELECT rowid FROM messages WHERE id = ?)
           ORDER BY rowid DESC LIMIT ?`,
        )
        .all(threadId, options.cursor, limit + 1);
    } else {
      rows = this.db
        .prepare(
          `SELECT * FROM messages
           WHERE thread_id = ?
           ORDER BY rowid DESC LIMIT ?`,
        )
        .all(threadId, limit + 1);
    }

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const ordered = sliced.reverse().map((r) => this.rowToMessage(r));
    const nextCursor = hasMore && ordered[0] ? ordered[0].id : null;
    return { items: ordered, nextCursor, hasMore };
  }

  getRecentMessages(threadId: string, limit = 24): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE thread_id = ? ORDER BY rowid DESC LIMIT ?')
      .all(threadId, limit);
    return rows.reverse().map((r) => this.rowToMessage(r));
  }

  getMessage(messageId: string): ChatMessage | null {
    const row = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
    return row ? this.rowToMessage(row) : null;
  }

  createMessage(input: {
    id?: string;
    threadId: string;
    role: ChatMessage['role'];
    content: string;
    blocks: RichBlock[];
    status?: ChatMessage['status'];
    replyTo?: MessageReplyRef;
    clientMessageId?: string;
  }): ChatMessage {
    const id = input.id ?? newId('msg');
    const ts = nowIso();
    const status = input.status ?? 'final';
    this.db
      .prepare(
        `INSERT INTO messages (id, thread_id, role, content, blocks_json, status, reply_to_json, client_message_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.threadId,
        input.role,
        input.content,
        JSON.stringify(input.blocks),
        status,
        input.replyTo ? JSON.stringify(input.replyTo) : null,
        input.clientMessageId ?? null,
        ts,
        ts,
      );

    const preview = input.content.trim().slice(0, 80);
    if (preview) {
      this.db
        .prepare('UPDATE threads SET last_message_preview = ?, updated_at = ? WHERE id = ?')
        .run(preview, ts, input.threadId);
    } else {
      this.db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(ts, input.threadId);
    }

    return this.getMessage(id)!;
  }

  updateMessage(
    messageId: string,
    patch: { content?: string; blocks?: RichBlock[]; status?: ChatMessage['status'] },
  ): ChatMessage | null {
    const existing = this.getMessage(messageId);
    if (!existing) return null;
    const ts = nowIso();
    const content = patch.content ?? existing.content;
    const blocks = patch.blocks ?? existing.blocks;
    const status = patch.status ?? existing.status;
    this.db
      .prepare('UPDATE messages SET content = ?, blocks_json = ?, status = ?, updated_at = ? WHERE id = ?')
      .run(content, JSON.stringify(blocks), status, ts, messageId);
    if (content.trim()) {
      this.db
        .prepare('UPDATE threads SET last_message_preview = ?, updated_at = ? WHERE id = ?')
        .run(content.trim().slice(0, 80), ts, existing.threadId);
    }
    return this.getMessage(messageId);
  }

  // -------------------------------------------------------------------------
  // Attachments
  // -------------------------------------------------------------------------

  createAttachment(input: Omit<AttachmentRecord, 'createdAt'>): AttachmentRecord {
    const createdAt = nowIso();
    this.db
      .prepare(
        `INSERT INTO attachments (id, kind, name, mime_type, size_bytes, storage_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.id, input.kind, input.name, input.mimeType, input.sizeBytes, input.storagePath, createdAt);
    return { ...input, createdAt };
  }

  getAttachment(id: string): AttachmentRecord | null {
    const row = this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(id);
    if (!row) return null;
    return {
      id: asStr(row.id),
      kind: asStr(row.kind, 'file') as 'image' | 'file',
      name: asStr(row.name),
      mimeType: asStr(row.mime_type),
      sizeBytes: asNum(row.size_bytes),
      storagePath: asStr(row.storage_path),
      createdAt: asStr(row.created_at),
    };
  }

  toAttachmentBlock(record: AttachmentRecord): AttachmentBlock {
    const url = API_ROUTES.attachment(record.id);
    return {
      id: newId('blk'),
      type: 'attachment',
      attachmentId: record.id,
      kind: record.kind,
      name: record.name,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      url,
      ...(record.kind === 'image' ? { thumbnailUrl: url } : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Spaces
  // -------------------------------------------------------------------------

  private rowToSpaceRecord(row: Record<string, SQLOutputValue>): SpaceRecord {
    const id = asStr(row.id);
    const accentColor = asOptStr(row.accent_color);
    const sideThreadId = asOptStr(row.side_thread_id);
    const lastError = asOptStr(row.last_error);
    const manifest = safeJsonParse<SpaceManifest>(asStr(row.manifest_json), {
      id,
      slug: asStr(row.slug),
      title: asStr(row.title),
      description: asStr(row.description),
      icon: asStr(row.icon, '✨'),
      version: asNum(row.version, 1),
      sdkVersion: '0.1.0',
      entry: 'index.html',
      collections: [],
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    });
    return {
      id,
      slug: asStr(row.slug),
      title: asStr(row.title),
      description: asStr(row.description),
      icon: asStr(row.icon, '✨'),
      ...(accentColor ? { accentColor } : {}),
      status: asStr(row.status, 'ready') as SpaceStatus,
      pinned: asBool(row.pinned),
      archived: asBool(row.archived),
      sortOrder: asNum(row.sort_order),
      version: asNum(row.version, 1),
      ...(sideThreadId ? { sideThreadId } : {}),
      ...(lastError ? { lastError } : {}),
      manifest,
      sandboxUrl: API_ROUTES.spaceSandboxBase(id),
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  toSpaceSummary(record: SpaceRecord): SpaceSummary {
    return {
      id: record.id,
      slug: record.slug,
      title: record.title,
      description: record.description,
      icon: record.icon,
      ...(record.accentColor ? { accentColor: record.accentColor } : {}),
      status: record.status,
      pinned: record.pinned,
      archived: record.archived,
      sortOrder: record.sortOrder,
      version: record.version,
      ...(record.sideThreadId ? { sideThreadId: record.sideThreadId } : {}),
      ...(record.lastError ? { lastError: record.lastError } : {}),
      updatedAt: record.updatedAt,
    };
  }

  listSpaces(): SpaceSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM spaces ORDER BY pinned DESC, sort_order ASC, updated_at DESC')
      .all();
    return rows.map((r) => this.toSpaceSummary(this.rowToSpaceRecord(r)));
  }

  listSpaceRecords(): SpaceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM spaces ORDER BY pinned DESC, sort_order ASC, updated_at DESC')
      .all();
    return rows.map((r) => this.rowToSpaceRecord(r));
  }

  getSpace(spaceId: string): SpaceRecord | null {
    const row = this.db.prepare('SELECT * FROM spaces WHERE id = ?').get(spaceId);
    return row ? this.rowToSpaceRecord(row) : null;
  }

  createSpace(input: {
    id: string;
    slug: string;
    title: string;
    description: string;
    icon: string;
    accentColor?: string;
    status?: SpaceStatus;
    pinned?: boolean;
    sideThreadId?: string;
    manifest: SpaceManifest;
  }): SpaceRecord {
    const ts = nowIso();
    const maxRow = this.db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM spaces').get();
    const sortOrder = asNum(maxRow?.m, -1) + 1;
    this.db
      .prepare(
        `INSERT INTO spaces (id, slug, title, description, icon, accent_color, status, pinned, archived, sort_order, version, side_thread_id, last_error, manifest_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.slug,
        input.title,
        input.description,
        input.icon,
        input.accentColor ?? null,
        input.status ?? 'creating',
        input.pinned ? 1 : 0,
        sortOrder,
        input.manifest.version,
        input.sideThreadId ?? null,
        JSON.stringify(input.manifest),
        ts,
        ts,
      );
    return this.getSpace(input.id)!;
  }

  updateSpace(
    spaceId: string,
    patch: {
      title?: string;
      description?: string;
      icon?: string;
      accentColor?: string | null;
      status?: SpaceStatus;
      pinned?: boolean;
      archived?: boolean;
      sortOrder?: number;
      version?: number;
      sideThreadId?: string | null;
      lastError?: string | null;
      manifest?: SpaceManifest;
    },
  ): SpaceRecord | null {
    const existing = this.getSpace(spaceId);
    if (!existing) return null;
    const ts = nowIso();
    const manifest = patch.manifest ?? {
      ...existing.manifest,
      title: patch.title ?? existing.manifest.title,
      description: patch.description ?? existing.manifest.description,
      icon: patch.icon ?? existing.manifest.icon,
      version: patch.version ?? existing.manifest.version,
      updatedAt: ts,
    };
    this.db
      .prepare(
        `UPDATE spaces
         SET title = ?, description = ?, icon = ?, accent_color = ?, status = ?, pinned = ?, archived = ?,
             sort_order = ?, version = ?, side_thread_id = ?, last_error = ?, manifest_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.title ?? existing.title,
        patch.description ?? existing.description,
        patch.icon ?? existing.icon,
        patch.accentColor === undefined ? existing.accentColor ?? null : patch.accentColor,
        patch.status ?? existing.status,
        (patch.pinned ?? existing.pinned) ? 1 : 0,
        (patch.archived ?? existing.archived) ? 1 : 0,
        patch.sortOrder ?? existing.sortOrder,
        patch.version ?? existing.version,
        patch.sideThreadId === undefined ? existing.sideThreadId ?? null : patch.sideThreadId,
        patch.lastError === undefined ? existing.lastError ?? null : patch.lastError,
        JSON.stringify(manifest),
        ts,
        spaceId,
      );
    return this.getSpace(spaceId);
  }

  reorderSpaces(orderedIds: string[]): SpaceSummary[] {
    const stmt = this.db.prepare('UPDATE spaces SET sort_order = ?, updated_at = ? WHERE id = ?');
    const ts = nowIso();
    orderedIds.forEach((id, idx) => {
      stmt.run(idx, ts, id);
    });
    return this.listSpaces();
  }

  deleteSpace(spaceId: string): boolean {
    const res = this.db.prepare('DELETE FROM spaces WHERE id = ?').run(spaceId);
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Space Snapshots
  // -------------------------------------------------------------------------

  private rowToSnapshot(row: Record<string, SQLOutputValue>): SpaceSnapshot {
    return {
      id: asStr(row.id),
      spaceId: asStr(row.space_id),
      version: asNum(row.version),
      label: asStr(row.label),
      reason: asStr(row.reason, 'manual') as SpaceSnapshot['reason'],
      createdAt: asStr(row.created_at),
    };
  }

  listSpaceSnapshots(spaceId: string): SpaceSnapshot[] {
    const rows = this.db
      .prepare('SELECT * FROM space_snapshots WHERE space_id = ? ORDER BY created_at DESC, version DESC')
      .all(spaceId);
    return rows.map((r) => this.rowToSnapshot(r));
  }

  getSpaceSnapshot(spaceId: string, snapshotId: string): SpaceSnapshot | null {
    const row = this.db
      .prepare('SELECT * FROM space_snapshots WHERE space_id = ? AND id = ?')
      .get(spaceId, snapshotId);
    return row ? this.rowToSnapshot(row) : null;
  }

  createSpaceSnapshot(input: {
    id?: string;
    spaceId: string;
    version: number;
    label: string;
    reason: SpaceSnapshot['reason'];
  }): SpaceSnapshot {
    const id = input.id ?? newId('snap');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO space_snapshots (id, space_id, version, label, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.spaceId, input.version, input.label, input.reason, ts);
    return this.getSpaceSnapshot(input.spaceId, id)!;
  }

  deleteSpaceSnapshot(spaceId: string, snapshotId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM space_snapshots WHERE space_id = ? AND id = ?')
      .run(spaceId, snapshotId);
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Persistent Space Subagent Conversation History
  // -------------------------------------------------------------------------

  appendSpaceAgentMessage(
    spaceId: string,
    role: SpaceAgentMessageRecord['role'],
    content: string,
  ): void {
    this.db
      .prepare(
        'INSERT INTO space_agent_messages (space_id, role, content, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(spaceId, role, content, nowIso());
  }

  listSpaceAgentMessages(spaceId: string, limit = 30): SpaceAgentMessageRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM space_agent_messages WHERE space_id = ? ORDER BY id DESC LIMIT ?')
      .all(spaceId, limit);
    return rows.reverse().map((r) => ({
      id: asNum(r.id),
      spaceId: asStr(r.space_id),
      role: asStr(r.role, 'user') as SpaceAgentMessageRecord['role'],
      content: asStr(r.content),
      createdAt: asStr(r.created_at),
    }));
  }

  // -------------------------------------------------------------------------
  // Space Triggers
  // -------------------------------------------------------------------------

  private rowToTrigger(row: Record<string, SQLOutputValue>): SpaceTriggerRecord {
    const schedule = asOptStr(row.schedule);
    const condRaw = asOptStr(row.condition_json);
    const condition = condRaw ? safeJsonParse<JsonObject | undefined>(condRaw, undefined) : undefined;
    return {
      id: asStr(row.id),
      spaceId: asStr(row.space_id),
      kind: asStr(row.kind, 'event') as SpaceTriggerKind,
      name: asStr(row.name),
      instruction: asStr(row.instruction),
      enabled: asBool(row.enabled),
      ...(schedule ? { schedule } : {}),
      ...(condition ? { condition } : {}),
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  listSpaceTriggers(spaceId: string): SpaceTriggerRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM space_triggers WHERE space_id = ? ORDER BY created_at DESC')
      .all(spaceId);
    return rows.map((r) => this.rowToTrigger(r));
  }

  getSpaceTrigger(spaceId: string, triggerId: string): SpaceTriggerRecord | null {
    const row = this.db
      .prepare('SELECT * FROM space_triggers WHERE space_id = ? AND id = ?')
      .get(spaceId, triggerId);
    return row ? this.rowToTrigger(row) : null;
  }

  upsertSpaceTrigger(input: {
    id?: string;
    spaceId: string;
    kind: SpaceTriggerKind;
    name: string;
    instruction: string;
    schedule?: string;
    condition?: JsonObject;
    enabled?: boolean;
  }): SpaceTriggerRecord {
    const id = input.id ?? newId('trg');
    const ts = nowIso();
    const existing = this.getSpaceTrigger(input.spaceId, id);
    if (existing) {
      this.db
        .prepare(
          `UPDATE space_triggers
           SET kind = ?, name = ?, instruction = ?, schedule = ?, condition_json = ?, enabled = ?, updated_at = ?
           WHERE id = ? AND space_id = ?`,
        )
        .run(
          input.kind,
          input.name,
          input.instruction,
          input.schedule ?? null,
          input.condition ? JSON.stringify(input.condition) : null,
          input.enabled === false ? 0 : 1,
          ts,
          id,
          input.spaceId,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO space_triggers (id, space_id, kind, name, instruction, schedule, condition_json, enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.spaceId,
          input.kind,
          input.name,
          input.instruction,
          input.schedule ?? null,
          input.condition ? JSON.stringify(input.condition) : null,
          input.enabled === false ? 0 : 1,
          ts,
          ts,
        );
    }
    return this.getSpaceTrigger(input.spaceId, id)!;
  }

  deleteSpaceTrigger(spaceId: string, triggerId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM space_triggers WHERE space_id = ? AND id = ?')
      .run(spaceId, triggerId);
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  getStoredSettings(): StoredSettings {
    const row = this.db.prepare('SELECT data_json FROM settings WHERE id = 1').get();
    const defaults = createDefaultStoredSettings();
    if (!row) return defaults;
    const parsed = safeJsonParse<Partial<StoredSettings>>(asStr(row.data_json), {});
    const providers = {} as Record<AIProviderId, StoredProviderSecret>;
    for (const id of AI_PROVIDER_IDS) {
      const def = defaults.providers[id];
      const raw = parsed.providers?.[id];
      const baseUrl =
        typeof raw?.baseUrl === 'string' && raw.baseUrl.trim().length > 0
          ? raw.baseUrl
          : def.baseUrl;
      providers[id] = {
        enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : def.enabled,
        apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey : null,
        ...(baseUrl !== undefined ? { baseUrl } : {}),
        customModels: normalizeCustomModels(raw?.customModels ?? def.customModels),
      };
    }
    return {
      theme: parsed.theme ?? defaults.theme,
      locale: 'ja',
      providers,
      modelRoutes: {
        mainChat: { ...defaults.modelRoutes.mainChat, ...(parsed.modelRoutes?.mainChat ?? {}) },
        spaceBuilder: { ...defaults.modelRoutes.spaceBuilder, ...(parsed.modelRoutes?.spaceBuilder ?? {}) },
        generalTask: { ...defaults.modelRoutes.generalTask, ...(parsed.modelRoutes?.generalTask ?? {}) },
        spaceSdkLight: { ...defaults.modelRoutes.spaceSdkLight, ...(parsed.modelRoutes?.spaceSdkLight ?? {}) },
      },
      approval: {
        policy: parsed.approval?.policy ?? defaults.approval.policy,
        allowedDirs: Array.isArray(parsed.approval?.allowedDirs)
          ? [...parsed.approval.allowedDirs]
          : defaults.approval.allowedDirs,
      },
      browser: {
        enabled: parsed.browser?.enabled ?? defaults.browser.enabled,
        cdpUrl: parsed.browser?.cdpUrl?.trim() || defaults.browser.cdpUrl,
      },
      debugLogsEnabled: parsed.debugLogsEnabled ?? defaults.debugLogsEnabled,
    };
  }

  getPublicSettings(): AppSettings {
    return maskSettings(this.getStoredSettings());
  }

  updateSettings(patch: UpdateSettingsRequest): AppSettings {
    const current = this.getStoredSettings();
    const providers = {} as Record<AIProviderId, StoredProviderSecret>;
    for (const id of AI_PROVIDER_IDS) {
      const cur = current.providers[id];
      providers[id] = {
        enabled: cur.enabled,
        apiKey: cur.apiKey,
        ...(cur.baseUrl !== undefined ? { baseUrl: cur.baseUrl } : {}),
        customModels: [...cur.customModels],
      };
    }
    const next: StoredSettings = {
      theme: patch.theme ?? current.theme,
      locale: 'ja',
      providers,
      modelRoutes: {
        mainChat: { ...current.modelRoutes.mainChat },
        spaceBuilder: { ...current.modelRoutes.spaceBuilder },
        generalTask: { ...current.modelRoutes.generalTask },
        spaceSdkLight: { ...current.modelRoutes.spaceSdkLight },
      },
      approval: {
        policy: patch.approval?.policy ?? current.approval.policy,
        allowedDirs: patch.approval?.allowedDirs
          ? patch.approval.allowedDirs.filter((d) => typeof d === 'string' && d.trim().length > 0)
          : [...current.approval.allowedDirs],
      },
      browser: {
        enabled: patch.browser?.enabled ?? current.browser.enabled,
        cdpUrl: patch.browser?.cdpUrl?.trim() || current.browser.cdpUrl,
      },
      debugLogsEnabled: patch.debugLogsEnabled ?? current.debugLogsEnabled,
    };

    if (patch.providers) {
      for (const id of AI_PROVIDER_IDS) {
        const upd = patch.providers[id];
        if (!upd) continue;
        const target = next.providers[id];
        if (upd.enabled !== undefined) target.enabled = upd.enabled;
        if (upd.baseUrl !== undefined) {
          const trimmedUrl = upd.baseUrl.trim();
          if (trimmedUrl.length > 0) {
            target.baseUrl = trimmedUrl;
          } else {
            delete target.baseUrl;
          }
        }
        if (upd.customModels !== undefined) {
          target.customModels = normalizeCustomModels(upd.customModels);
        }
        if (upd.apiKey !== undefined) {
          const trimmed = upd.apiKey.trim();
          target.apiKey = trimmed.length > 0 ? trimmed : null;
          if (trimmed.length > 0 && upd.enabled === undefined) {
            target.enabled = true;
          }
        }
      }
    }

    if (patch.modelRoutes) {
      if (patch.modelRoutes.mainChat) next.modelRoutes.mainChat = { ...patch.modelRoutes.mainChat };
      if (patch.modelRoutes.spaceBuilder) next.modelRoutes.spaceBuilder = { ...patch.modelRoutes.spaceBuilder };
      if (patch.modelRoutes.generalTask) next.modelRoutes.generalTask = { ...patch.modelRoutes.generalTask };
      if (patch.modelRoutes.spaceSdkLight) next.modelRoutes.spaceSdkLight = { ...patch.modelRoutes.spaceSdkLight };
    }

    this.db
      .prepare('UPDATE settings SET data_json = ?, updated_at = ? WHERE id = 1')
      .run(JSON.stringify(next), nowIso());

    return maskSettings(next);
  }

  // -------------------------------------------------------------------------
  // Active Tasks
  // -------------------------------------------------------------------------

  private rowToTask(row: Record<string, SQLOutputValue>): ActiveTaskStatus {
    const spaceId = asOptStr(row.space_id);
    const kind = asOptStr(row.kind) as ActiveTaskKind | undefined;
    return {
      id: asStr(row.id),
      threadId: asStr(row.thread_id),
      label: asStr(row.label),
      ...(kind ? { kind } : {}),
      cancellable: asBool(row.cancellable),
      status: asStr(row.status, 'running') as ActiveTaskStatus['status'],
      ...(spaceId ? { spaceId } : {}),
      startedAt: asStr(row.started_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  listActiveTasks(): ActiveTaskStatus[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM active_tasks WHERE status IN ('running', 'waiting_user', 'cancelling') ORDER BY started_at ASC",
      )
      .all();
    return rows.map((r) => this.rowToTask(r));
  }

  getTask(taskId: string): ActiveTaskStatus | null {
    const row = this.db.prepare('SELECT * FROM active_tasks WHERE id = ?').get(taskId);
    return row ? this.rowToTask(row) : null;
  }

  createTask(input: {
    id?: string;
    threadId: string;
    label: string;
    kind?: ActiveTaskKind;
    cancellable?: boolean;
    status?: ActiveTaskStatus['status'];
    spaceId?: string;
  }): ActiveTaskStatus {
    const id = input.id ?? newId('task');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO active_tasks (id, thread_id, label, kind, cancellable, status, space_id, pending_question_id, started_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        input.threadId,
        input.label,
        input.kind ?? null,
        input.cancellable === false ? 0 : 1,
        input.status ?? 'running',
        input.spaceId ?? null,
        ts,
        ts,
      );
    return this.getTask(id)!;
  }

  updateTask(
    taskId: string,
    patch: { label?: string; kind?: ActiveTaskKind; status?: ActiveTaskStatus['status']; cancellable?: boolean; spaceId?: string },
  ): ActiveTaskStatus | null {
    const existing = this.getTask(taskId);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE active_tasks
         SET label = ?, kind = ?, status = ?, cancellable = ?, space_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.label ?? existing.label,
        patch.kind ?? existing.kind ?? null,
        patch.status ?? existing.status,
        (patch.cancellable ?? existing.cancellable) ? 1 : 0,
        patch.spaceId ?? existing.spaceId ?? null,
        ts,
        taskId,
      );
    return this.getTask(taskId);
  }

  deleteTask(taskId: string): void {
    this.db.prepare('DELETE FROM active_tasks WHERE id = ?').run(taskId);
  }

  // -------------------------------------------------------------------------
  // Schedules (Phase 3)
  // -------------------------------------------------------------------------

  private rowToSchedule(row: Record<string, SQLOutputValue>): ScheduleRecord {
    const runAt = asOptStr(row.run_at);
    const cronExpr = asOptStr(row.cron_expr);
    const spaceId = asOptStr(row.space_id);
    const lastRunAt = asOptStr(row.last_run_at);
    const nextRunAt = asOptStr(row.next_run_at);
    const lastStatus = asOptStr(row.last_status) as ScheduleLastStatus | undefined;
    const lastSummary = asOptStr(row.last_summary);
    return {
      id: asStr(row.id),
      title: asStr(row.title),
      instruction: asStr(row.instruction),
      kind: asStr(row.kind, 'once') as ScheduleKind,
      ...(runAt ? { runAt } : {}),
      ...(cronExpr ? { cronExpr } : {}),
      timezone: asStr(row.timezone, DEFAULT_SCHEDULE_TIMEZONE),
      enabled: asBool(row.enabled),
      silentIfNoChange: asBool(row.silent_if_no_change),
      source: asStr(row.source, 'chat') as ScheduleSource,
      ...(spaceId ? { spaceId } : {}),
      ...(lastRunAt ? { lastRunAt } : {}),
      ...(nextRunAt ? { nextRunAt } : {}),
      ...(lastStatus ? { lastStatus } : {}),
      ...(lastSummary ? { lastSummary } : {}),
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  listSchedules(): ScheduleRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM schedules ORDER BY enabled DESC, COALESCE(next_run_at, run_at, created_at) ASC')
      .all();
    return rows.map((r) => this.rowToSchedule(r));
  }

  getSchedule(id: string): ScheduleRecord | null {
    const row = this.db.prepare('SELECT * FROM schedules WHERE id = ?').get(id);
    return row ? this.rowToSchedule(row) : null;
  }

  listDueSchedules(nowIsoStr: string): ScheduleRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM schedules
         WHERE enabled = 1
           AND next_run_at IS NOT NULL
           AND next_run_at <= ?
           AND COALESCE(last_status, 'idle') != 'running'
         ORDER BY next_run_at ASC`,
      )
      .all(nowIsoStr);
    return rows.map((r) => this.rowToSchedule(r));
  }

  createSchedule(input: {
    id?: string;
    title: string;
    instruction: string;
    kind: ScheduleKind;
    runAt?: string | null;
    cronExpr?: string | null;
    timezone?: string;
    enabled?: boolean;
    silentIfNoChange?: boolean;
    source?: ScheduleSource;
    spaceId?: string | null;
    nextRunAt?: string | null;
  }): ScheduleRecord {
    const id = input.id ?? newId('sch');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO schedules (id, title, instruction, kind, run_at, cron_expr, timezone, enabled, silent_if_no_change, source, space_id, last_run_at, next_run_at, last_status, last_summary, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'idle', NULL, ?, ?)`,
      )
      .run(
        id,
        input.title,
        input.instruction,
        input.kind,
        input.runAt ?? null,
        input.cronExpr ?? null,
        input.timezone ?? DEFAULT_SCHEDULE_TIMEZONE,
        input.enabled === false ? 0 : 1,
        input.silentIfNoChange === false ? 0 : 1,
        input.source ?? 'chat',
        input.spaceId ?? null,
        input.nextRunAt ?? null,
        ts,
        ts,
      );
    return this.getSchedule(id)!;
  }

  updateSchedule(
    id: string,
    patch: {
      title?: string;
      instruction?: string;
      kind?: ScheduleKind;
      runAt?: string | null;
      cronExpr?: string | null;
      timezone?: string;
      enabled?: boolean;
      silentIfNoChange?: boolean;
      lastRunAt?: string | null;
      nextRunAt?: string | null;
      lastStatus?: ScheduleLastStatus;
      lastSummary?: string | null;
    },
  ): ScheduleRecord | null {
    const existing = this.getSchedule(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE schedules
         SET title = ?, instruction = ?, kind = ?, run_at = ?, cron_expr = ?, timezone = ?,
             enabled = ?, silent_if_no_change = ?, last_run_at = ?, next_run_at = ?,
             last_status = ?, last_summary = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.title ?? existing.title,
        patch.instruction ?? existing.instruction,
        patch.kind ?? existing.kind,
        patch.runAt === undefined ? existing.runAt ?? null : patch.runAt,
        patch.cronExpr === undefined ? existing.cronExpr ?? null : patch.cronExpr,
        patch.timezone ?? existing.timezone,
        (patch.enabled ?? existing.enabled) ? 1 : 0,
        (patch.silentIfNoChange ?? existing.silentIfNoChange) ? 1 : 0,
        patch.lastRunAt === undefined ? existing.lastRunAt ?? null : patch.lastRunAt,
        patch.nextRunAt === undefined ? existing.nextRunAt ?? null : patch.nextRunAt,
        patch.lastStatus ?? existing.lastStatus ?? 'idle',
        patch.lastSummary === undefined ? existing.lastSummary ?? null : patch.lastSummary,
        ts,
        id,
      );
    return this.getSchedule(id);
  }

  deleteSchedule(id: string): boolean {
    const res = this.db.prepare('DELETE FROM schedules WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Integrations (Phase 3)
  // -------------------------------------------------------------------------

  private rowToIntegration(row: Record<string, SQLOutputValue>): IntegrationRecord {
    const id = asStr(row.id);
    const lastTriggeredAt = asOptStr(row.last_triggered_at);
    const secretPreview = asOptStr(row.secret_preview) ?? null;
    return {
      id,
      name: asStr(row.name),
      kind: asStr(row.kind, 'webhook') as IntegrationKind,
      description: asStr(row.description),
      enabled: asBool(row.enabled),
      defaultInstruction: asStr(row.default_instruction),
      webhookPath: API_ROUTES.integrationWebhook(id),
      hasSecret: Boolean(asOptStr(row.secret_hash)),
      secretPreview,
      ...(lastTriggeredAt ? { lastTriggeredAt } : {}),
      triggerCount: asNum(row.trigger_count),
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  listIntegrations(): IntegrationRecord[] {
    const rows = this.db.prepare('SELECT * FROM integrations ORDER BY created_at DESC').all();
    return rows.map((r) => this.rowToIntegration(r));
  }

  getIntegration(id: string): IntegrationRecord | null {
    const row = this.db.prepare('SELECT * FROM integrations WHERE id = ?').get(id);
    return row ? this.rowToIntegration(row) : null;
  }

  getIntegrationWithSecret(id: string): { record: IntegrationRecord; secretHash: string } | null {
    const row = this.db.prepare('SELECT * FROM integrations WHERE id = ?').get(id);
    if (!row) return null;
    return {
      record: this.rowToIntegration(row),
      secretHash: asStr(row.secret_hash),
    };
  }

  createIntegration(input: {
    id: string;
    name: string;
    kind: IntegrationKind;
    description: string;
    enabled: boolean;
    defaultInstruction: string;
    secretHash: string;
    secretPreview: string;
  }): IntegrationRecord {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO integrations (id, name, kind, description, enabled, default_instruction, secret_hash, secret_preview, last_triggered_at, trigger_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)`,
      )
      .run(
        input.id,
        input.name,
        input.kind,
        input.description,
        input.enabled ? 1 : 0,
        input.defaultInstruction,
        input.secretHash,
        input.secretPreview,
        ts,
        ts,
      );
    return this.getIntegration(input.id)!;
  }

  updateIntegration(
    id: string,
    patch: {
      name?: string;
      description?: string;
      enabled?: boolean;
      defaultInstruction?: string;
      secretHash?: string;
      secretPreview?: string;
    },
  ): IntegrationRecord | null {
    const row = this.db.prepare('SELECT * FROM integrations WHERE id = ?').get(id);
    if (!row) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE integrations
         SET name = ?, description = ?, enabled = ?, default_instruction = ?,
             secret_hash = ?, secret_preview = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.name ?? asStr(row.name),
        patch.description ?? asStr(row.description),
        patch.enabled === undefined ? asNum(row.enabled) : patch.enabled ? 1 : 0,
        patch.defaultInstruction ?? asStr(row.default_instruction),
        patch.secretHash ?? asStr(row.secret_hash),
        patch.secretPreview ?? asStr(row.secret_preview),
        ts,
        id,
      );
    return this.getIntegration(id);
  }

  recordIntegrationTrigger(id: string): IntegrationRecord | null {
    const ts = nowIso();
    this.db
      .prepare(
        'UPDATE integrations SET last_triggered_at = ?, trigger_count = trigger_count + 1, updated_at = ? WHERE id = ?',
      )
      .run(ts, ts, id);
    return this.getIntegration(id);
  }

  deleteIntegration(id: string): boolean {
    const res = this.db.prepare('DELETE FROM integrations WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // -------------------------------------------------------------------------
  // Debug Logs (Isolated Settings Developer View)
  // -------------------------------------------------------------------------

  appendDebugLog(input: {
    level: DebugLogLevel;
    source: DebugLogSource;
    message: string;
    threadId?: string;
    spaceId?: string;
    taskId?: string;
    meta?: JsonObject;
  }): DebugLogEntry {
    const entry: DebugLogEntry = {
      id: newId('log'),
      timestamp: nowIso(),
      level: input.level,
      source: input.source,
      message: input.message,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      ...(input.spaceId ? { spaceId: input.spaceId } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      ...(input.meta ? { meta: input.meta } : {}),
    };
    this.db
      .prepare(
        `INSERT INTO debug_logs (id, timestamp, level, source, message, thread_id, space_id, task_id, meta_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.timestamp,
        entry.level,
        entry.source,
        entry.message,
        entry.threadId ?? null,
        entry.spaceId ?? null,
        entry.taskId ?? null,
        entry.meta ? JSON.stringify(entry.meta) : null,
      );

    // Keep debug table bounded to most recent 1000 rows
    this.db
      .prepare(
        `DELETE FROM debug_logs WHERE id NOT IN (
           SELECT id FROM debug_logs ORDER BY timestamp DESC LIMIT 1000
         )`,
      )
      .run();

    return entry;
  }

  listDebugLogs(limit = 200): DebugLogEntry[] {
    const capped = Math.max(1, Math.min(1000, limit));
    const rows = this.db
      .prepare('SELECT * FROM debug_logs ORDER BY timestamp DESC LIMIT ?')
      .all(capped);
    return rows.map((r) => {
      const threadId = asOptStr(r.thread_id);
      const spaceId = asOptStr(r.space_id);
      const taskId = asOptStr(r.task_id);
      const metaRaw = asOptStr(r.meta_json);
      const meta = metaRaw ? safeJsonParse<JsonObject | undefined>(metaRaw, undefined) : undefined;
      return {
        id: asStr(r.id),
        timestamp: asStr(r.timestamp),
        level: asStr(r.level, 'info') as DebugLogLevel,
        source: asStr(r.source, 'system') as DebugLogSource,
        message: asStr(r.message),
        ...(threadId ? { threadId } : {}),
        ...(spaceId ? { spaceId } : {}),
        ...(taskId ? { taskId } : {}),
        ...(meta ? { meta } : {}),
      };
    });
  }

  clearDebugLogs(): void {
    this.db.prepare('DELETE FROM debug_logs').run();
  }
}
