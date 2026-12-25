import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  SPACE_SDK_VERSION,
  sanitizeSpaceSlug,
  type SpaceManifest,
  type SpaceRecord,
  type SpaceSnapshot,
  type SpaceSummary,
  type UpdateSpaceMetaRequest,
} from '@mio/shared';
import type { MainDatabase } from '../db/mainDb.js';
import type { SpaceDbManager } from '../db/spaceDb.js';
import { AppError } from '../errors.js';
import { newId, nowIso } from '../utils/ids.js';
import { resolveSafeChildPath } from '../utils/http.js';

export interface SpaceFileMap {
  [relativePath: string]: string;
}

const UNSAFE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(window\s*\.\s*)?parent\s*\.\s*document\b/i, reason: 'Access to parent.document is not allowed.' },
  { pattern: /\b(window\s*\.\s*)?top\s*\.\s*document\b/i, reason: 'Access to top.document is not allowed.' },
  { pattern: /\bparent\s*\.\s*localStorage\b/i, reason: 'Access to parent.localStorage is not allowed.' },
  { pattern: /\btop\s*\.\s*localStorage\b/i, reason: 'Access to top.localStorage is not allowed.' },
  { pattern: /\bparent\s*\.\s*fetch\b/i, reason: 'Access to parent.fetch is not allowed.' },
  { pattern: /\btop\s*\.\s*location\b/i, reason: 'Navigation of top.location is not allowed.' },
];

export function validateSpaceFiles(files: SpaceFileMap): void {
  const indexContent = files['index.html'];
  if (!indexContent || indexContent.trim().length === 0) {
    throw new AppError('SPACE_ERROR', 'Space build must include a non-empty index.html.');
  }

  for (const [relPath, content] of Object.entries(files)) {
    const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized.includes('..') || normalized.startsWith('/')) {
      throw new AppError('SPACE_ERROR', `Invalid file path in Space build: ${relPath}`);
    }
    if (/\.(html?|js|mjs|css)$/i.test(normalized)) {
      for (const rule of UNSAFE_PATTERNS) {
        if (rule.pattern.test(content)) {
          throw new AppError('SPACE_ERROR', `Unsafe pattern in ${relPath}: ${rule.reason}`);
        }
      }
    }
  }
}

export class SpaceService {
  private readonly db: MainDatabase;
  private readonly spaceDbs: SpaceDbManager;
  private readonly spacesDir: string;

  constructor(db: MainDatabase, spaceDbs: SpaceDbManager, spacesDir: string) {
    this.db = db;
    this.spaceDbs = spaceDbs;
    this.spacesDir = spacesDir;
  }

  getSpaceRootDir(spaceId: string): string {
    return path.join(this.spacesDir, spaceId);
  }

  getActiveDir(spaceId: string): string {
    return path.join(this.getSpaceRootDir(spaceId), 'active');
  }

  getVersionDir(spaceId: string, version: number): string {
    return path.join(this.getSpaceRootDir(spaceId), 'versions', `v${version}`);
  }

  getSnapshotDir(spaceId: string, snapshotId: string): string {
    return path.join(this.getSpaceRootDir(spaceId), 'snapshots', snapshotId);
  }

  list(): SpaceSummary[] {
    return this.db.listSpaces();
  }

  get(spaceId: string): SpaceRecord {
    const space = this.db.getSpace(spaceId);
    if (!space) {
      throw new AppError('NOT_FOUND', `Space '${spaceId}' not found.`);
    }
    return space;
  }

  createPlaceholder(input: {
    title: string;
    description: string;
    icon?: string;
    accentColor?: string;
    sideThreadId?: string;
  }): SpaceRecord {
    const id = newId('sp');
    const slug = sanitizeSpaceSlug(input.title, 'space');
    const ts = nowIso();
    const manifest: SpaceManifest = {
      id,
      slug,
      title: input.title,
      description: input.description,
      icon: input.icon ?? '✨',
      ...(input.accentColor ? { accentColor: input.accentColor } : {}),
      version: 0,
      sdkVersion: SPACE_SDK_VERSION,
      entry: 'index.html',
      collections: [],
      createdAt: ts,
      updatedAt: ts,
    };
    return this.db.createSpace({
      id,
      slug,
      title: input.title,
      description: input.description,
      icon: input.icon ?? '✨',
      accentColor: input.accentColor,
      status: 'creating',
      sideThreadId: input.sideThreadId,
      manifest,
    });
  }

  async deployVersion(
    spaceId: string,
    files: SpaceFileMap,
    manifestUpdate: Partial<Omit<SpaceManifest, 'id' | 'createdAt' | 'updatedAt' | 'version' | 'sdkVersion'>>,
    snapshotReason: SpaceSnapshot['reason'] = 'auto_before_update',
  ): Promise<{ space: SpaceRecord; snapshot: SpaceSnapshot | null }> {
    validateSpaceFiles(files);
    const current = this.get(spaceId);

    // Snapshot existing active version BEFORE overwriting (never touches space.sqlite)
    let snapshot: SpaceSnapshot | null = null;
    const activeDir = this.getActiveDir(spaceId);
    if (current.version > 0 && existsSync(activeDir)) {
      snapshot = await this.createSnapshot(
        spaceId,
        `v${current.version} のバックアップ`,
        snapshotReason,
      );
    }

    const nextVersion = current.version + 1;
    const versionDir = this.getVersionDir(spaceId, nextVersion);
    await mkdir(versionDir, { recursive: true });

    const ts = nowIso();
    const nextManifest: SpaceManifest = {
      ...current.manifest,
      ...manifestUpdate,
      id: spaceId,
      version: nextVersion,
      sdkVersion: SPACE_SDK_VERSION,
      entry: manifestUpdate.entry ?? current.manifest.entry ?? 'index.html',
      collections: manifestUpdate.collections ?? current.manifest.collections ?? [],
      createdAt: current.manifest.createdAt,
      updatedAt: ts,
    };

    const allFiles: SpaceFileMap = {
      ...files,
      'manifest.json': JSON.stringify(nextManifest, null, 2),
    };

    for (const [relPath, content] of Object.entries(allFiles)) {
      const dest = resolveSafeChildPath(versionDir, relPath);
      if (!dest) {
        throw new AppError('SPACE_ERROR', `Invalid file path: ${relPath}`);
      }
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }

    // Activate new version cleanly
    await rm(activeDir, { recursive: true, force: true });
    await mkdir(activeDir, { recursive: true });
    await cp(versionDir, activeDir, { recursive: true, force: true });

    // Ensure isolated SQLite DB exists
    this.spaceDbs.open(spaceId);

    const updated = this.db.updateSpace(spaceId, {
      title: nextManifest.title,
      description: nextManifest.description,
      icon: nextManifest.icon,
      accentColor: nextManifest.accentColor ?? null,
      status: 'ready',
      version: nextVersion,
      lastError: null,
      manifest: nextManifest,
    })!;

    return { space: updated, snapshot };
  }

  async readActiveFiles(spaceId: string): Promise<SpaceFileMap> {
    const activeDir = this.getActiveDir(spaceId);
    const out: SpaceFileMap = {};
    if (!existsSync(activeDir)) return out;
    const { readdir } = await import('node:fs/promises');
    const entries = await readdir(activeDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && /\.(html?|js|mjs|css|json)$/i.test(entry.name)) {
        const content = await readFile(path.join(activeDir, entry.name), 'utf8');
        out[entry.name] = content;
      }
    }
    return out;
  }

  async createSnapshot(
    spaceId: string,
    label?: string,
    reason: SpaceSnapshot['reason'] = 'manual',
  ): Promise<SpaceSnapshot> {
    const space = this.get(spaceId);
    const activeDir = this.getActiveDir(spaceId);
    if (!existsSync(activeDir)) {
      throw new AppError('SPACE_ERROR', 'No active files found to snapshot.');
    }
    const snapId = newId('snap');
    const snapDir = this.getSnapshotDir(spaceId, snapId);
    await mkdir(snapDir, { recursive: true });
    await cp(activeDir, snapDir, { recursive: true, force: true });

    return this.db.createSpaceSnapshot({
      id: snapId,
      spaceId,
      version: space.version,
      label: label?.trim() || `v${space.version} スナップショット`,
      reason,
    });
  }

  listSnapshots(spaceId: string): SpaceSnapshot[] {
    this.get(spaceId);
    return this.db.listSpaceSnapshots(spaceId);
  }

  async deleteSnapshot(spaceId: string, snapshotId: string): Promise<void> {
    this.get(spaceId);
    const snap = this.db.getSpaceSnapshot(spaceId, snapshotId);
    if (!snap) {
      throw new AppError('NOT_FOUND', `Snapshot '${snapshotId}' not found.`);
    }
    await rm(this.getSnapshotDir(spaceId, snapshotId), { recursive: true, force: true });
    this.db.deleteSpaceSnapshot(spaceId, snapshotId);
  }

  /**
   * Restores a previous snapshot's code/manifest without touching space.sqlite user data!
   */
  async rollback(
    spaceId: string,
    snapshotId: string,
  ): Promise<{ space: SpaceRecord; restoredSnapshot: SpaceSnapshot }> {
    const current = this.get(spaceId);
    const targetSnap = this.db.getSpaceSnapshot(spaceId, snapshotId);
    if (!targetSnap) {
      throw new AppError('NOT_FOUND', `Snapshot '${snapshotId}' not found.`);
    }
    const snapDir = this.getSnapshotDir(spaceId, snapshotId);
    if (!existsSync(snapDir)) {
      throw new AppError('SPACE_ERROR', 'Snapshot files are missing on disk.');
    }

    // Backup current version first so rollback itself is reversible
    const activeDir = this.getActiveDir(spaceId);
    if (existsSync(activeDir) && current.version > 0) {
      await this.createSnapshot(spaceId, `ロールバック前バックアップ (v${current.version})`, 'rollback_backup');
    }

    await rm(activeDir, { recursive: true, force: true });
    await mkdir(activeDir, { recursive: true });
    await cp(snapDir, activeDir, { recursive: true, force: true });

    // Read restored manifest if present
    let restoredManifest = current.manifest;
    const manifestPath = path.join(activeDir, 'manifest.json');
    if (existsSync(manifestPath)) {
      try {
        const raw = await readFile(manifestPath, 'utf8');
        restoredManifest = JSON.parse(raw) as SpaceManifest;
      } catch {
        // Keep current manifest metadata with restored version
      }
    }

    const updated = this.db.updateSpace(spaceId, {
      title: restoredManifest.title,
      description: restoredManifest.description,
      icon: restoredManifest.icon,
      version: targetSnap.version,
      status: 'ready',
      lastError: null,
      manifest: {
        ...restoredManifest,
        id: spaceId,
        version: targetSnap.version,
        updatedAt: nowIso(),
      },
    })!;

    return { space: updated, restoredSnapshot: targetSnap };
  }

  updateMeta(spaceId: string, patch: UpdateSpaceMetaRequest): SpaceRecord {
    this.get(spaceId);
    const updated = this.db.updateSpace(spaceId, {
      title: patch.title,
      description: patch.description,
      icon: patch.icon,
      accentColor: patch.accentColor,
      pinned: patch.pinned,
      archived: patch.archived,
      sortOrder: patch.sortOrder,
      ...(patch.archived === true ? { status: 'archived' } : {}),
      ...(patch.archived === false ? { status: 'ready' } : {}),
    });
    if (!updated) throw new AppError('NOT_FOUND', `Space '${spaceId}' not found.`);
    return updated;
  }

  reorder(orderedIds: string[]): SpaceSummary[] {
    return this.db.reorderSpaces(orderedIds);
  }

  async delete(spaceId: string): Promise<void> {
    this.get(spaceId);
    this.spaceDbs.closeSpace(spaceId);
    this.db.deleteSpace(spaceId);
    await rm(this.getSpaceRootDir(spaceId), { recursive: true, force: true });
  }
}
