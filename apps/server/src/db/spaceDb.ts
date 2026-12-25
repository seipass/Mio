import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import type {
  JsonObject,
  JsonValue,
  SpaceDataAggregateRequest,
  SpaceDataAggregateResult,
  SpaceDataFilter,
  SpaceDataItem,
  SpaceDataMutation,
  SpaceDataQuery,
} from '@mio/shared';
import { AppError } from '../errors.js';
import { newId, nowIso } from '../utils/ids.js';

function asStr(v: SQLOutputValue | undefined, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function getFieldValue(obj: JsonObject, fieldPath: string): JsonValue | undefined {
  const parts = fieldPath.split('.');
  let current: JsonValue | undefined = obj;
  for (const p of parts) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) {
      return undefined;
    }
    current = (current as JsonObject)[p];
  }
  return current;
}

function matchesFilter(item: SpaceDataItem, filter: SpaceDataFilter): boolean {
  const rawVal =
    filter.field === 'id'
      ? item.id
      : filter.field === 'createdAt'
        ? item.createdAt
        : filter.field === 'updatedAt'
          ? item.updatedAt
          : getFieldValue(item.data, filter.field);
  const expected = filter.value;

  switch (filter.op) {
    case 'eq':
      return rawVal === expected;
    case 'neq':
      return rawVal !== expected;
    case 'gt':
      if (typeof rawVal === 'number' && typeof expected === 'number') return rawVal > expected;
      if (typeof rawVal === 'string' && typeof expected === 'string') return rawVal > expected;
      return false;
    case 'gte':
      if (typeof rawVal === 'number' && typeof expected === 'number') return rawVal >= expected;
      if (typeof rawVal === 'string' && typeof expected === 'string') return rawVal >= expected;
      return false;
    case 'lt':
      if (typeof rawVal === 'number' && typeof expected === 'number') return rawVal < expected;
      if (typeof rawVal === 'string' && typeof expected === 'string') return rawVal < expected;
      return false;
    case 'lte':
      if (typeof rawVal === 'number' && typeof expected === 'number') return rawVal <= expected;
      if (typeof rawVal === 'string' && typeof expected === 'string') return rawVal <= expected;
      return false;
    case 'contains':
      if (typeof rawVal === 'string' && typeof expected === 'string') {
        return rawVal.toLowerCase().includes(expected.toLowerCase());
      }
      if (Array.isArray(rawVal)) {
        return rawVal.includes(expected);
      }
      return false;
    default:
      return false;
  }
}

export class SpaceDatabase {
  readonly spaceId: string;
  readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(spaceId: string, dbPath: string) {
    this.spaceId = spaceId;
    this.dbPath = dbPath;
    mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.init();
  }

  private init(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS items (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (collection, id)
      );
      CREATE INDEX IF NOT EXISTS idx_space_items_collection ON items(collection, updated_at DESC);

      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    if (this.db.isOpen) {
      this.db.close();
    }
  }

  // KV Storage
  kvGet(key: string): JsonValue | null {
    const row = this.db.prepare('SELECT value_json FROM kv WHERE key = ?').get(key);
    if (!row) return null;
    try {
      return JSON.parse(asStr(row.value_json, 'null')) as JsonValue;
    } catch {
      return null;
    }
  }

  kvSet(key: string, value: JsonValue): void {
    this.db
      .prepare('INSERT OR REPLACE INTO kv (key, value_json, updated_at) VALUES (?, ?, ?)')
      .run(key, JSON.stringify(value), nowIso());
  }

  kvDelete(key: string): boolean {
    const res = this.db.prepare('DELETE FROM kv WHERE key = ?').run(key);
    return res.changes > 0;
  }

  kvList(prefix?: string): Record<string, JsonValue> {
    const rows = prefix
      ? this.db.prepare('SELECT key, value_json FROM kv WHERE key LIKE ? ORDER BY key ASC').all(`${prefix}%`)
      : this.db.prepare('SELECT key, value_json FROM kv ORDER BY key ASC').all();
    const out: Record<string, JsonValue> = {};
    for (const r of rows) {
      const k = asStr(r.key);
      try {
        out[k] = JSON.parse(asStr(r.value_json, 'null')) as JsonValue;
      } catch {
        out[k] = null;
      }
    }
    return out;
  }

  // Collection Storage
  private rowToItem(row: Record<string, SQLOutputValue>): SpaceDataItem {
    let data: JsonObject = {};
    try {
      const parsed = JSON.parse(asStr(row.data_json, '{}'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as JsonObject;
      }
    } catch {
      data = {};
    }
    return {
      id: asStr(row.id),
      collection: asStr(row.collection),
      data,
      createdAt: asStr(row.created_at),
      updatedAt: asStr(row.updated_at),
    };
  }

  listCollections(): string[] {
    const rows = this.db.prepare('SELECT DISTINCT collection FROM items ORDER BY collection ASC').all();
    return rows.map((r) => asStr(r.collection)).filter((c) => c.length > 0);
  }

  get(collection: string, id: string): SpaceDataItem | null {
    const row = this.db
      .prepare('SELECT * FROM items WHERE collection = ? AND id = ?')
      .get(collection, id);
    return row ? this.rowToItem(row) : null;
  }

  insert(collection: string, data: JsonObject, customId?: string): SpaceDataItem {
    if (!collection || typeof collection !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'Collection name is required.');
    }
    const id = customId && customId.trim().length > 0 ? customId.trim() : newId('item');
    const ts = nowIso();
    this.db
      .prepare(
        'INSERT OR REPLACE INTO items (collection, id, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(collection, id, JSON.stringify(data), ts, ts);
    return this.get(collection, id)!;
  }

  update(collection: string, id: string, data: JsonObject, upsert = false): SpaceDataItem {
    const existing = this.get(collection, id);
    if (!existing) {
      if (upsert) {
        return this.insert(collection, data, id);
      }
      throw new AppError('NOT_FOUND', `Item '${id}' not found in collection '${collection}'.`);
    }
    const merged: JsonObject = { ...existing.data, ...data };
    const ts = nowIso();
    this.db
      .prepare('UPDATE items SET data_json = ?, updated_at = ? WHERE collection = ? AND id = ?')
      .run(JSON.stringify(merged), ts, collection, id);
    return this.get(collection, id)!;
  }

  delete(collection: string, id: string): { deleted: true; id: string } {
    this.db.prepare('DELETE FROM items WHERE collection = ? AND id = ?').run(collection, id);
    return { deleted: true, id };
  }

  query(query: SpaceDataQuery): SpaceDataItem[] {
    const rows = this.db
      .prepare('SELECT * FROM items WHERE collection = ? ORDER BY created_at DESC')
      .all(query.collection);
    let items = rows.map((r) => this.rowToItem(r));

    if (query.filters && query.filters.length > 0) {
      items = items.filter((item) => query.filters!.every((f) => matchesFilter(item, f)));
    }

    if (query.orderBy) {
      const dir = query.orderDir === 'asc' ? 1 : -1;
      const field = query.orderBy;
      items.sort((a, b) => {
        const av =
          field === 'id' ? a.id : field === 'createdAt' ? a.createdAt : field === 'updatedAt' ? a.updatedAt : getFieldValue(a.data, field);
        const bv =
          field === 'id' ? b.id : field === 'createdAt' ? b.createdAt : field === 'updatedAt' ? b.updatedAt : getFieldValue(b.data, field);
        if (av === bv) return 0;
        if (av === undefined || av === null) return 1;
        if (bv === undefined || bv === null) return -1;
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
        return String(av).localeCompare(String(bv)) * dir;
      });
    }

    const offset = Math.max(0, query.offset ?? 0);
    const limit = query.limit !== undefined ? Math.max(0, query.limit) : items.length;
    return items.slice(offset, offset + limit);
  }

  aggregate(req: SpaceDataAggregateRequest): SpaceDataAggregateResult {
    const items = this.query({ collection: req.collection, filters: req.filters });

    const computeMetric = (subset: SpaceDataItem[]): number => {
      if (req.op === 'count') return subset.length;
      if (!req.field) return subset.length;
      const nums: number[] = [];
      for (const item of subset) {
        const v = getFieldValue(item.data, req.field);
        if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
        else if (typeof v === 'string') {
          const parsed = Number(v);
          if (Number.isFinite(parsed)) nums.push(parsed);
        }
      }
      if (nums.length === 0) return 0;
      switch (req.op) {
        case 'sum':
          return nums.reduce((a, b) => a + b, 0);
        case 'avg':
          return nums.reduce((a, b) => a + b, 0) / nums.length;
        case 'min':
          return Math.min(...nums);
        case 'max':
          return Math.max(...nums);
      }
    };

    const total = computeMetric(items);
    if (!req.groupBy) {
      return { op: req.op, total };
    }

    const buckets = new Map<string, SpaceDataItem[]>();
    for (const item of items) {
      const gv = getFieldValue(item.data, req.groupBy);
      const key = gv === undefined || gv === null ? '(未設定)' : String(gv);
      const list = buckets.get(key) ?? [];
      list.push(item);
      buckets.set(key, list);
    }

    const groups: Record<string, number> = {};
    for (const [k, subset] of buckets) {
      groups[k] = computeMetric(subset);
    }
    return { op: req.op, total, groups };
  }

  mutate(mutation: SpaceDataMutation): SpaceDataItem | { deleted: true; id: string } {
    switch (mutation.type) {
      case 'insert':
        return this.insert(mutation.collection, mutation.data);
      case 'update':
        return this.update(mutation.collection, mutation.id, mutation.data);
      case 'delete':
        return this.delete(mutation.collection, mutation.id);
    }
  }
}

export class SpaceDbManager {
  private readonly spacesDir: string;
  private readonly pool = new Map<string, SpaceDatabase>();

  constructor(spacesDir: string) {
    this.spacesDir = spacesDir;
  }

  getDbPath(spaceId: string): string {
    return path.join(this.spacesDir, spaceId, 'space.sqlite');
  }

  open(spaceId: string): SpaceDatabase {
    const safeId = spaceId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId || safeId !== spaceId) {
      throw new AppError('BAD_REQUEST', 'Invalid space ID.');
    }
    const existing = this.pool.get(safeId);
    if (existing) return existing;
    const db = new SpaceDatabase(safeId, this.getDbPath(safeId));
    this.pool.set(safeId, db);
    return db;
  }

  closeSpace(spaceId: string): void {
    const db = this.pool.get(spaceId);
    if (db) {
      db.close();
      this.pool.delete(spaceId);
    }
  }

  closeAll(): void {
    for (const db of this.pool.values()) {
      db.close();
    }
    this.pool.clear();
  }
}
