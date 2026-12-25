import type { AIProviderRouter } from '../ai/providerRouter.js';
import type { PromptLoader } from './promptLoader.js';
import { extractJsonObject } from './jsonParser.js';

export interface TriggerWorkerResult {
  summary: string;
  changed: boolean;
  completed: boolean;
  followUpHint?: string;
}

/**
 * Ephemeral triggered subagent (runs once for a schedule / Space event / Webhook, then discarded).
 * STRICT ISOLATION: NEVER receives SOUL.md, MEMORY.md, or IDENTITY.md.
 */
export class TriggerWorkerAgent {
  private readonly ai: AIProviderRouter;
  private readonly prompts: PromptLoader;

  constructor(ai: AIProviderRouter, prompts: PromptLoader) {
    this.ai = ai;
    this.prompts = prompts;
  }

  async run(input: {
    sourceLabel: string;
    instruction: string;
    context?: string;
    followUpNote?: string;
    signal?: AbortSignal;
  }): Promise<TriggerWorkerResult> {
    const [base, skill] = await Promise.all([
      this.prompts.loadSubagentBase(),
      this.prompts.loadTriggerWorkerSkill(),
    ]);

    const systemPrompt = `${base}

---
${skill}

---
## Output Format (STRICT JSON ONLY)
\`\`\`json
{
  "summary": "事実ベースの簡潔な要約（生JSON・内部ID・秘密情報禁止）",
  "changed": true,
  "completed": true,
  "followUpHint": "completed が false の場合のみ、追加確認すべき1文"
}
\`\`\``;

    const userContent = [
      `トリガー種別: ${input.sourceLabel}`,
      `指示内容: ${input.instruction}`,
      input.context ? `補足情報:\n${input.context}` : '',
      input.followUpNote ? `追加指示:\n${input.followUpNote}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await this.ai.generate({
      role: 'generalTask',
      systemPrompt,
      messages: [{ role: 'user', content: userContent }],
      jsonMode: true,
      signal: input.signal,
    });

    const parsed = extractJsonObject(res.text);
    if (!parsed) {
      return {
        summary: res.text.trim().slice(0, 800) || input.instruction,
        changed: true,
        completed: true,
      };
    }

    return {
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : input.instruction,
      changed: parsed.changed !== false,
      completed: parsed.completed !== false,
      ...(typeof parsed.followUpHint === 'string' && parsed.followUpHint.trim()
        ? { followUpHint: parsed.followUpHint.trim() }
        : {}),
    };
  }
}
