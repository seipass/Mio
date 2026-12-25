import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export class PromptLoader {
  private readonly defaultsDir: string;

  constructor(defaultsDir: string) {
    this.defaultsDir = defaultsDir;
  }

  private async readRelative(relPath: string, fallback: string): Promise<string> {
    const target = path.join(this.defaultsDir, relPath);
    if (!existsSync(target)) return fallback;
    try {
      return await readFile(target, 'utf8');
    } catch {
      return fallback;
    }
  }

  async loadHarnessOrchestrationSkill(): Promise<string> {
    return this.readRelative('skills/harness-orchestration.md', '');
  }

  async loadSubagentBase(): Promise<string> {
    return this.readRelative(
      'subagent/SUBAGENT_BASE.md',
      'あなたはMioの裏方サブエージェントです。タスクを正確かつ安全に完了してください。',
    );
  }

  async loadSpaceBuilderSkill(): Promise<string> {
    return this.readRelative('skills/space-builder.md', '');
  }

  async loadPcWorkerSkill(): Promise<string> {
    return this.readRelative('skills/pc-worker.md', '');
  }

  async loadBrowserWorkerSkill(): Promise<string> {
    return this.readRelative('skills/browser-worker.md', '');
  }

  async loadTriggerWorkerSkill(): Promise<string> {
    return this.readRelative('skills/trigger-worker.md', '');
  }
}
