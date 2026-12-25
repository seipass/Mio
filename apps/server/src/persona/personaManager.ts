import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  PERSONA_FILE_KEYS,
  PERSONA_FILE_META,
  type PersonaFile,
  type PersonaFileKey,
} from '@mio/shared';
import { SoulReadOnlyError } from '../errors.js';

export type PersonaActor = 'user' | 'ai';

export class PersonaManager {
  readonly personaDir: string;
  readonly defaultsDir: string;

  constructor(personaDir: string, defaultsDir: string) {
    this.personaDir = personaDir;
    this.defaultsDir = defaultsDir;
    this.seedIfMissing();
  }

  private filePath(key: PersonaFileKey): string {
    return path.join(this.personaDir, key);
  }

  /** Seeds data/persona/{SOUL,MEMORY,IDENTITY}.md from defaults/ on first start. */
  seedIfMissing(): void {
    mkdirSync(this.personaDir, { recursive: true });
    for (const key of PERSONA_FILE_KEYS) {
      const target = this.filePath(key);
      if (!existsSync(target)) {
        const src = path.join(this.defaultsDir, key);
        const content = existsSync(src) ? readFileSync(src, 'utf8') : `# ${key}\n`;
        writeFileSync(target, content, 'utf8');
      }
    }
  }

  /** Hot-reads the latest file content directly from disk (picks up manual PC edits immediately). */
  async read(key: PersonaFileKey): Promise<PersonaFile> {
    this.seedIfMissing();
    const target = this.filePath(key);
    const [content, st] = await Promise.all([readFile(target, 'utf8'), stat(target)]);
    const meta = PERSONA_FILE_META[key];
    return {
      key,
      title: meta.title,
      description: meta.description,
      content,
      aiEditable: meta.aiEditable,
      userEditable: meta.userEditable,
      updatedAt: st.mtime.toISOString(),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
    };
  }

  async readAll(): Promise<PersonaFile[]> {
    return Promise.all(PERSONA_FILE_KEYS.map((key) => this.read(key)));
  }

  /**
   * Writes a persona file with strict permission enforcement:
   * - actor === 'ai' attempting to edit SOUL.md ALWAYS throws SoulReadOnlyError.
   * - actor === 'user' can edit all three files (SOUL.md, MEMORY.md, IDENTITY.md).
   */
  async write(key: PersonaFileKey, content: string, actor: PersonaActor): Promise<PersonaFile> {
    if (actor === 'ai' && !PERSONA_FILE_META[key].aiEditable) {
      throw new SoulReadOnlyError();
    }
    this.seedIfMissing();
    const target = this.filePath(key);
    await writeFile(target, content, 'utf8');
    return this.read(key);
  }

  /** Convenience helper for Main Chat prompt construction (never passed to subagents). */
  async loadPromptBundle(): Promise<{ soul: string; identity: string; memory: string }> {
    const [soul, identity, memory] = await Promise.all([
      this.read('SOUL.md'),
      this.read('IDENTITY.md'),
      this.read('MEMORY.md'),
    ]);
    return {
      soul: soul.content,
      identity: identity.content,
      memory: memory.content,
    };
  }
}
