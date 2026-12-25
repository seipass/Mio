import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  maskApiKey,
  type CreateIntegrationRequest,
  type CreateIntegrationResponse,
  type IntegrationRecord,
  type UpdateIntegrationRequest,
} from '@mio/shared';
import type { MainDatabase } from '../db/mainDb.js';
import { AppError } from '../errors.js';
import { newId } from '../utils/ids.js';

const SCRYPT_KEYLEN = 32;

function hashSecret(secret: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(secret, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifySecretHash(secret: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(secret, salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

function generateWebhookSecret(): string {
  return `mio_wh_${randomBytes(24).toString('base64url')}`;
}

export class IntegrationService {
  private readonly db: MainDatabase;
  private readonly skillsDir: string;
  private readonly integrationsDir: string;

  constructor(db: MainDatabase, skillsDir: string, integrationsDir: string) {
    this.db = db;
    this.skillsDir = skillsDir;
    this.integrationsDir = integrationsDir;
  }

  list(): IntegrationRecord[] {
    return this.db.listIntegrations();
  }

  get(id: string): IntegrationRecord {
    const rec = this.db.getIntegration(id);
    if (!rec) {
      throw new AppError('NOT_FOUND', `Integration '${id}' not found.`);
    }
    return rec;
  }

  create(req: CreateIntegrationRequest): CreateIntegrationResponse {
    const id = newId('int');
    const webhookSecret = generateWebhookSecret();
    const secretHash = hashSecret(webhookSecret);
    const secretPreview = maskApiKey(webhookSecret) ?? '••••••••';
    const integration = this.db.createIntegration({
      id,
      name: req.name.trim(),
      kind: req.kind ?? 'webhook',
      description: req.description?.trim() ?? '',
      enabled: req.enabled !== false,
      defaultInstruction: req.defaultInstruction.trim(),
      secretHash,
      secretPreview,
    });
    return { integration, webhookSecret };
  }

  update(
    id: string,
    req: UpdateIntegrationRequest,
  ): { integration: IntegrationRecord; webhookSecret?: string } {
    this.get(id);
    let newSecret: string | undefined;
    let secretHash: string | undefined;
    let secretPreview: string | undefined;

    if (req.rotateSecret) {
      newSecret = generateWebhookSecret();
      secretHash = hashSecret(newSecret);
      secretPreview = maskApiKey(newSecret) ?? '••••••••';
    }

    const updated = this.db.updateIntegration(id, {
      ...(req.name !== undefined ? { name: req.name.trim() } : {}),
      ...(req.description !== undefined ? { description: req.description.trim() } : {}),
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
      ...(req.defaultInstruction !== undefined
        ? { defaultInstruction: req.defaultInstruction.trim() }
        : {}),
      ...(secretHash ? { secretHash, secretPreview } : {}),
    });
    if (!updated) throw new AppError('NOT_FOUND', `Integration '${id}' not found.`);
    return newSecret ? { integration: updated, webhookSecret: newSecret } : { integration: updated };
  }

  delete(id: string): void {
    const ok = this.db.deleteIntegration(id);
    if (!ok) {
      throw new AppError('NOT_FOUND', `Integration '${id}' not found.`);
    }
  }

  verifyWebhookSecret(id: string, providedSecret: string | null | undefined): IntegrationRecord {
    const stored = this.db.getIntegrationWithSecret(id);
    if (!stored) {
      throw new AppError('NOT_FOUND', `Integration '${id}' not found.`);
    }
    if (!stored.record.enabled) {
      throw new AppError('FORBIDDEN', 'This integration is currently disabled.', 403);
    }
    if (!providedSecret || !stored.secretHash || !verifySecretHash(providedSecret, stored.secretHash)) {
      throw new AppError('UNAUTHORIZED', 'Invalid or missing webhook secret.', 401);
    }
    return stored.record;
  }

  markTriggered(id: string): IntegrationRecord | null {
    return this.db.recordIntegrationTrigger(id);
  }

  /**
   * Loads optional user-dropped custom connector/skill Markdown docs from
   * data/skills/ and data/integrations/ cleanly without failing if missing.
   */
  async loadCustomDocs(): Promise<Array<{ source: 'skills' | 'integrations'; name: string; content: string }>> {
    const out: Array<{ source: 'skills' | 'integrations'; name: string; content: string }> = [];
    for (const [source, dir] of [
      ['skills', this.skillsDir],
      ['integrations', this.integrationsDir],
    ] as const) {
      if (!existsSync(dir)) continue;
      try {
        const entries = await readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isFile() && /\.(md|txt)$/i.test(e.name)) {
            const content = await readFile(path.join(dir, e.name), 'utf8');
            out.push({ source, name: e.name, content: content.slice(0, 8000) });
          }
        }
      } catch {
        // ignore unreadable custom dirs
      }
    }
    return out;
  }
}
