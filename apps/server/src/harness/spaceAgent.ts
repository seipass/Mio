import {
  isRecord,
  type SpaceCollectionSchema,
  type SpaceRecord,
} from '@mio/shared';
import type { AIProviderRouter, LLMMessage } from '../ai/providerRouter.js';
import type { MainDatabase } from '../db/mainDb.js';
import type { SpaceFileMap } from '../spaces/spaceService.js';
import type { PromptLoader } from './promptLoader.js';
import { extractJsonObject } from './jsonParser.js';

export interface SpaceClarificationQuestion {
  prompt: string;
  mode: 'single' | 'multi';
  options: Array<{ id: string; label: string; description?: string }>;
}

export type SpaceAgentResult =
  | {
      status: 'clarification';
      summary: string;
      questions: SpaceClarificationQuestion[];
    }
  | {
      status: 'completed';
      summary: string;
      title: string;
      description: string;
      icon: string;
      accentColor?: string;
      bridgeSummary?: string;
      collections: SpaceCollectionSchema[];
      files: SpaceFileMap;
    };

/**
 * Persistent per-Space subagent.
 * STRICT ISOLATION: NEVER receives SOUL.md, MEMORY.md, or IDENTITY.md.
 * Only receives SUBAGENT_BASE.md + space-builder.md + Space technical context.
 */
export class SpaceBuilderAgent {
  private readonly ai: AIProviderRouter;
  private readonly db: MainDatabase;
  private readonly prompts: PromptLoader;

  constructor(ai: AIProviderRouter, db: MainDatabase, prompts: PromptLoader) {
    this.ai = ai;
    this.db = db;
    this.prompts = prompts;
  }

  private async buildSystemPrompt(
    space: SpaceRecord,
    existingFiles: SpaceFileMap,
    existingCollections: string[],
  ): Promise<string> {
    const [subagentBase, spaceSkill] = await Promise.all([
      this.prompts.loadSubagentBase(),
      this.prompts.loadSpaceBuilderSkill(),
    ]);

    const fileList = Object.keys(existingFiles);
    const filesSection =
      fileList.length > 0
        ? fileList
            .filter((name) => name !== 'manifest.json')
            .map((name) => `### Existing file: ${name}\n\`\`\`\n${(existingFiles[name] ?? '').slice(0, 12000)}\n\`\`\``)
            .join('\n\n')
        : '(No existing files yet — initial build)';

    return `${subagentBase}

---
${spaceSkill}

---
## Space Context
- Space ID: ${space.id}
- Title: ${space.title}
- Description: ${space.description}
- Icon: ${space.icon}
- Current Version: v${space.version}
- Existing DB Collections: ${existingCollections.length > 0 ? existingCollections.join(', ') : '(none yet)'}
- Declared Schema: ${JSON.stringify(space.manifest.collections)}

${filesSection}

---
## Available Browser SDK API (\`window.MioSpace\`)
The server automatically injects \`/sdk/mio-space-theme.css\` and \`/sdk/mio-space-sdk.browser.js\` into \`index.html\`.
Use \`window.MioSpace\` (wait for DOMContentLoaded if needed). Wrap calls with try/catch so the UI handles empty states and errors gracefully.
- \`window.MioSpace.db.query({ collection, filters?, orderBy?, orderDir?, limit? })\` -> returns items array \`[{ id, collection, data, createdAt, updatedAt }]\`
- \`window.MioSpace.db.insert(collection, data)\` / \`db.set(collection, id, data)\` / \`db.get(collection, id)\` / \`db.update(collection, id, data)\` / \`db.delete(collection, id)\` / \`db.list(collection?)\` / \`db.aggregate({ collection, op, field?, groupBy?, filters? })\`
- \`window.MioSpace.ai.generate(prompt | { prompt, systemPrompt? })\` / \`generateJson({ prompt, schemaHint? })\` / \`classify({ text, labels })\` / \`extract(text, schemaHint)\`
- \`window.MioSpace.chat.notify(message, target?)\` / \`registerBridge({ summary, collections? })\`
- \`window.MioSpace.trigger.register({ kind, name, instruction, schedule?, condition? })\` / \`list()\` / \`delete(id)\`
- \`window.MioSpace.theme.get()\` / \`window.MioSpace.theme.subscribe(fn)\` / \`window.MioSpace.onDataChange(fn)\`

Use Mio CSS variables (\`var(--mio-bg)\`, \`var(--mio-surface)\`, \`var(--mio-surface-muted)\`, \`var(--mio-border)\`, \`var(--mio-text)\`, \`var(--mio-text-muted)\`, \`var(--mio-accent)\`, \`var(--mio-accent-soft)\`, \`var(--mio-danger)\`, \`var(--mio-success)\`) and classes (\`.mio-card\`, \`.mio-btn\`, \`.mio-input\`, \`.mio-badge\`). Never hardcode light-only \`#fff\`/\`#000\` backgrounds so dark mode looks crisp.
Do NOT access \`parent.document\`, \`top.document\`, \`parent.localStorage\`, or external network URLs.

---
## Output Format (STRICT JSON ONLY)
Return ONLY one of these two JSON objects:

1) If critical ambiguity blocks initial design (MAX 1–2 concise Japanese questions):
\`\`\`json
{
  "status": "clarification",
  "summary": "短い要約",
  "questions": [
    {
      "prompt": "質問文（日本語）",
      "mode": "single",
      "options": [
        { "id": "opt1", "label": "選択肢1", "description": "補足" },
        { "id": "opt2", "label": "選択肢2" }
      ]
    }
  ]
}
\`\`\`

2) Otherwise, build the complete working Space right away:
\`\`\`json
{
  "status": "completed",
  "summary": "作成・改修内容の短い要約（日本語）",
  "title": "${space.title}",
  "description": "${space.description}",
  "icon": "${space.icon}",
  "accentColor": "#4F6EF7",
  "bridgeSummary": "Main Chatから読み書きできるデータ概要",
  "collections": [
    {
      "name": "entries",
      "label": "記録",
      "fields": [
        { "name": "title", "type": "string", "required": true, "description": "内容" }
      ]
    }
  ],
  "files": {
    "index.html": "<!doctype html><html lang=\\"ja\\">...</html>"
  }
}
\`\`\`

Prefer self-contained \`index.html\` (with clean inline \`<style>\` and \`<script>\`, or separate \`app.js\` / \`styles.css\`) so there are zero missing relative imports.`;
  }

  async run(input: {
    space: SpaceRecord;
    instruction: string;
    existingFiles: SpaceFileMap;
    existingCollections: string[];
    signal?: AbortSignal;
  }): Promise<SpaceAgentResult> {
    const systemPrompt = await this.buildSystemPrompt(
      input.space,
      input.existingFiles,
      input.existingCollections,
    );

    // Load persistent per-Space conversation history
    const past = this.db.listSpaceAgentMessages(input.space.id, 20);
    const messages: LLMMessage[] = past
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content,
      }));
    messages.push({ role: 'user', content: input.instruction });

    this.db.appendSpaceAgentMessage(input.space.id, 'user', input.instruction);

    const res = await this.ai.generate({
      role: 'spaceBuilder',
      systemPrompt,
      messages,
      jsonMode: true,
      maxOutputTokens: 8192,
      signal: input.signal,
    });

    const parsed = extractJsonObject(res.text);
    if (!parsed) {
      throw new Error('Space build output could not be parsed as valid JSON.');
    }

    if (parsed.status === 'clarification' && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
      const questions: SpaceClarificationQuestion[] = parsed.questions
        .slice(0, 2)
        .filter((q): q is Record<string, unknown> => isRecord(q) && typeof q.prompt === 'string')
        .map((q) => ({
          prompt: String(q.prompt),
          mode: q.mode === 'multi' ? 'multi' : 'single',
          options: Array.isArray(q.options)
            ? q.options
                .filter((o): o is Record<string, unknown> => isRecord(o) && typeof o.label === 'string')
                .map((o, i) => ({
                  id: typeof o.id === 'string' && o.id.trim() ? o.id : `opt_${i + 1}`,
                  label: String(o.label),
                  ...(typeof o.description === 'string' ? { description: o.description } : {}),
                }))
            : [],
        }));

      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary
          : '仕様の確認が必要です';

      this.db.appendSpaceAgentMessage(
        input.space.id,
        'assistant',
        JSON.stringify({ status: 'clarification', summary, questions }),
      );

      return { status: 'clarification', summary, questions };
    }

    const rawFiles = isRecord(parsed.files) ? parsed.files : null;
    const files: SpaceFileMap = {};
    if (rawFiles) {
      for (const [k, v] of Object.entries(rawFiles)) {
        if (typeof v === 'string') files[k] = v;
      }
    }
    if (!files['index.html'] && typeof parsed.html === 'string') {
      files['index.html'] = parsed.html;
    }
    if (!files['index.html']) {
      throw new Error('Space build did not produce index.html.');
    }

    const collections: SpaceCollectionSchema[] = Array.isArray(parsed.collections)
      ? parsed.collections
          .filter((c): c is Record<string, unknown> => isRecord(c) && typeof c.name === 'string')
          .map((c) => ({
            name: String(c.name),
            label: typeof c.label === 'string' ? c.label : String(c.name),
            ...(typeof c.description === 'string' ? { description: c.description } : {}),
            fields: Array.isArray(c.fields)
              ? c.fields
                  .filter((f): f is Record<string, unknown> => isRecord(f) && typeof f.name === 'string')
                  .map((f) => ({
                    name: String(f.name),
                    type:
                      f.type === 'number' ||
                      f.type === 'boolean' ||
                      f.type === 'date' ||
                      f.type === 'json'
                        ? f.type
                        : 'string',
                    ...(typeof f.required === 'boolean' ? { required: f.required } : {}),
                    ...(typeof f.description === 'string' ? { description: f.description } : {}),
                  }))
              : [],
          }))
      : input.space.manifest.collections;

    const summary =
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary
        : `${input.space.title}を構築しました。`;

    // Store compact summary in persistent history (not huge HTML dumps)
    this.db.appendSpaceAgentMessage(
      input.space.id,
      'assistant',
      JSON.stringify({
        status: 'completed',
        summary,
        files: Object.keys(files),
        collections: collections.map((c) => c.name),
      }),
    );

    return {
      status: 'completed',
      summary,
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : input.space.title,
      description:
        typeof parsed.description === 'string' && parsed.description.trim()
          ? parsed.description.trim()
          : input.space.description,
      icon: typeof parsed.icon === 'string' && parsed.icon.trim() ? parsed.icon.trim() : input.space.icon,
      ...(typeof parsed.accentColor === 'string' ? { accentColor: parsed.accentColor } : {}),
      ...(typeof parsed.bridgeSummary === 'string' ? { bridgeSummary: parsed.bridgeSummary } : {}),
      collections,
      files,
    };
  }
}
