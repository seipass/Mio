import {
  isConfirmKind,
  isRecord,
  type ChatMessage,
  type ChoiceBlock,
  type ConfirmBlock,
  type FormBlock,
  type JsonObject,
  type RichBlock,
  type ScheduleKind,
  type ScheduleRecord,
  type SpaceDataAggregateRequest,
  type SpaceDataMutation,
  type SpaceDataQuery,
  type SpaceRecord,
} from '@mio/shared';
import type { AIProviderRouter, LLMMessage } from '../ai/providerRouter.js';
import type { PersonaManager } from '../persona/personaManager.js';
import type { PromptLoader } from './promptLoader.js';
import { extractJsonObject } from './jsonParser.js';
import { newId } from '../utils/ids.js';

export type InternalAction =
  | { type: 'update_memory'; content: string }
  | { type: 'update_identity'; content: string }
  | {
      type: 'delegate_space_create';
      title: string;
      description: string;
      icon?: string;
      instructions: string;
      statusLabel?: string;
    }
  | {
      type: 'delegate_space_edit';
      spaceId: string;
      instructions: string;
      statusLabel?: string;
    }
  | {
      type: 'delegate_pc_task';
      instructions: string;
      statusLabel?: string;
      baseDir?: string;
    }
  | {
      type: 'delegate_browser_task';
      instructions: string;
      statusLabel?: string;
    }
  | {
      type: 'schedule_create';
      title: string;
      instruction: string;
      kind: ScheduleKind;
      runAt?: string;
      cronExpr?: string;
      timezone?: string;
      silentIfNoChange?: boolean;
    }
  | { type: 'schedule_list' }
  | {
      type: 'schedule_update';
      id: string;
      title?: string;
      instruction?: string;
      runAt?: string | null;
      cronExpr?: string | null;
      enabled?: boolean;
      silentIfNoChange?: boolean;
    }
  | { type: 'schedule_toggle'; id: string; enabled: boolean }
  | { type: 'schedule_delete'; id: string }
  | {
      type: 'space_data_read';
      spaceId: string;
      query?: SpaceDataQuery;
      aggregate?: SpaceDataAggregateRequest;
    }
  | {
      type: 'space_data_write';
      spaceId: string;
      mutation: SpaceDataMutation;
    }
  | {
      type: 'reply_to_subagent';
      taskId: string;
      answer: string;
    }
  | {
      type: 'cancel_task';
      taskId: string;
    };

export interface MainAgentResponse {
  text: string;
  blocks: RichBlock[];
  actions: InternalAction[];
  provider?: string;
  model?: string;
}

function buildSpacesContext(spaces: SpaceRecord[]): string {
  if (spaces.length === 0) {
    return '（現在作成済みのスペースはありません）';
  }
  return spaces
    .map((s) => {
      const cols = s.manifest.collections
        .map((c) => `${c.name}(${c.label}: ${c.fields.map((f) => f.name).join(',')})`)
        .join(', ');
      return [
        `- ID: ${s.id} | タイトル: ${s.icon} ${s.title} | 状態: ${s.status} | v${s.version}`,
        `  概要: ${s.description}`,
        cols ? `  コレクション: ${cols}` : '',
        s.manifest.bridgeSummary ? `  ブリッジ説明: ${s.manifest.bridgeSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');
}

function sanitizeBlock(raw: unknown): RichBlock | null {
  if (!isRecord(raw) || typeof raw.type !== 'string') return null;
  const id = typeof raw.id === 'string' && raw.id.trim().length > 0 ? raw.id : newId('blk');

  switch (raw.type) {
    case 'markdown': {
      if (typeof raw.content !== 'string' || raw.content.trim().length === 0) return null;
      return { id, type: 'markdown', content: raw.content };
    }
    case 'choice': {
      const optionsRaw = Array.isArray(raw.options) ? raw.options : [];
      const options = optionsRaw
        .filter((o): o is Record<string, unknown> => isRecord(o) && typeof o.label === 'string')
        .map((o, idx) => ({
          id: typeof o.id === 'string' && o.id.trim() ? o.id : `opt_${idx + 1}`,
          label: String(o.label),
          ...(typeof o.description === 'string' ? { description: o.description } : {}),
          ...(typeof o.icon === 'string' ? { icon: o.icon } : {}),
        }));
      if (options.length === 0) return null;
      const block: ChoiceBlock = {
        id,
        type: 'choice',
        mode: raw.mode === 'multi' ? 'multi' : 'single',
        options,
        allowFreeText: true,
        ...(typeof raw.prompt === 'string' ? { prompt: raw.prompt } : {}),
        ...(typeof raw.freeTextPlaceholder === 'string'
          ? { freeTextPlaceholder: raw.freeTextPlaceholder }
          : {}),
        ...(typeof raw.questionId === 'string' ? { questionId: raw.questionId } : {}),
      };
      return block;
    }
    case 'confirm': {
      if (typeof raw.title !== 'string' || typeof raw.description !== 'string') return null;
      const block: ConfirmBlock = {
        id,
        type: 'confirm',
        approvalId: typeof raw.approvalId === 'string' && raw.approvalId.trim() ? raw.approvalId : newId('apr'),
        title: raw.title,
        description: raw.description,
        confirmLabel: typeof raw.confirmLabel === 'string' ? raw.confirmLabel : '実行する',
        cancelLabel: typeof raw.cancelLabel === 'string' ? raw.cancelLabel : 'やめる',
        severity:
          raw.severity === 'danger' || raw.severity === 'warning' ? raw.severity : 'default',
        ...(isConfirmKind(raw.kind) ? { kind: raw.kind } : {}),
        ...(isRecord(raw.metadata) ? { metadata: raw.metadata as JsonObject } : {}),
      };
      return block;
    }
    case 'form': {
      const fieldsRaw = Array.isArray(raw.fields) ? raw.fields : [];
      const fields = fieldsRaw
        .filter((f): f is Record<string, unknown> => isRecord(f) && typeof f.name === 'string' && typeof f.label === 'string')
        .map((f) => {
          const type =
            f.type === 'textarea' ||
            f.type === 'number' ||
            f.type === 'date' ||
            f.type === 'time' ||
            f.type === 'select' ||
            f.type === 'toggle'
              ? f.type
              : 'text';
          return {
            name: String(f.name),
            label: String(f.label),
            type: type as FormBlock['fields'][number]['type'],
            ...(typeof f.placeholder === 'string' ? { placeholder: f.placeholder } : {}),
            ...(typeof f.required === 'boolean' ? { required: f.required } : {}),
            ...(typeof f.description === 'string' ? { description: f.description } : {}),
            ...(typeof f.defaultValue === 'string' ||
            typeof f.defaultValue === 'number' ||
            typeof f.defaultValue === 'boolean'
              ? { defaultValue: f.defaultValue }
              : {}),
            ...(Array.isArray(f.options)
              ? {
                  options: f.options
                    .filter((o): o is Record<string, unknown> => isRecord(o) && typeof o.value === 'string' && typeof o.label === 'string')
                    .map((o) => ({ value: String(o.value), label: String(o.label) })),
                }
              : {}),
          };
        });
      if (fields.length === 0) return null;
      return {
        id,
        type: 'form',
        formId: typeof raw.formId === 'string' && raw.formId.trim() ? raw.formId : newId('frm'),
        ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
        ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
        fields,
        submitLabel: typeof raw.submitLabel === 'string' ? raw.submitLabel : '送信する',
      };
    }
    case 'space_card': {
      if (typeof raw.spaceId !== 'string' || typeof raw.title !== 'string') return null;
      return {
        id,
        type: 'space_card',
        spaceId: raw.spaceId,
        title: raw.title,
        description: typeof raw.description === 'string' ? raw.description : '',
        icon: typeof raw.icon === 'string' ? raw.icon : '✨',
        ...(typeof raw.statusLabel === 'string' ? { statusLabel: raw.statusLabel } : {}),
        ...(typeof raw.accentColor === 'string' ? { accentColor: raw.accentColor } : {}),
        actionLabel: typeof raw.actionLabel === 'string' ? raw.actionLabel : '開く',
      };
    }
    default:
      return null;
  }
}

function sanitizeActions(rawActions: unknown): InternalAction[] {
  if (!Array.isArray(rawActions)) return [];
  const out: InternalAction[] = [];

  for (const raw of rawActions) {
    if (!isRecord(raw) || typeof raw.type !== 'string') continue;
    switch (raw.type) {
      case 'update_memory':
        if (typeof raw.content === 'string' && raw.content.trim().length > 0) {
          out.push({ type: 'update_memory', content: raw.content });
        }
        break;
      case 'update_identity':
        if (typeof raw.content === 'string' && raw.content.trim().length > 0) {
          out.push({ type: 'update_identity', content: raw.content });
        }
        break;
      case 'delegate_space_create':
        if (typeof raw.title === 'string' && typeof raw.instructions === 'string') {
          out.push({
            type: 'delegate_space_create',
            title: raw.title.trim(),
            description: typeof raw.description === 'string' ? raw.description.trim() : raw.title.trim(),
            ...(typeof raw.icon === 'string' ? { icon: raw.icon } : {}),
            instructions: raw.instructions,
            ...(typeof raw.statusLabel === 'string' ? { statusLabel: raw.statusLabel } : {}),
          });
        }
        break;
      case 'delegate_space_edit':
        if (typeof raw.spaceId === 'string' && typeof raw.instructions === 'string') {
          out.push({
            type: 'delegate_space_edit',
            spaceId: raw.spaceId,
            instructions: raw.instructions,
            ...(typeof raw.statusLabel === 'string' ? { statusLabel: raw.statusLabel } : {}),
          });
        }
        break;
      case 'delegate_pc_task':
        if (typeof raw.instructions === 'string' && raw.instructions.trim()) {
          out.push({
            type: 'delegate_pc_task',
            instructions: raw.instructions.trim(),
            ...(typeof raw.statusLabel === 'string' ? { statusLabel: raw.statusLabel } : {}),
            ...(typeof raw.baseDir === 'string' && raw.baseDir.trim() ? { baseDir: raw.baseDir.trim() } : {}),
          });
        }
        break;
      case 'delegate_browser_task':
        if (typeof raw.instructions === 'string' && raw.instructions.trim()) {
          out.push({
            type: 'delegate_browser_task',
            instructions: raw.instructions.trim(),
            ...(typeof raw.statusLabel === 'string' ? { statusLabel: raw.statusLabel } : {}),
          });
        }
        break;
      case 'schedule_create':
        if (
          typeof raw.title === 'string' &&
          typeof raw.instruction === 'string' &&
          (raw.kind === 'once' || raw.kind === 'recurring')
        ) {
          out.push({
            type: 'schedule_create',
            title: raw.title.trim(),
            instruction: raw.instruction.trim(),
            kind: raw.kind,
            ...(typeof raw.runAt === 'string' ? { runAt: raw.runAt } : {}),
            ...(typeof raw.cronExpr === 'string' ? { cronExpr: raw.cronExpr } : {}),
            ...(typeof raw.timezone === 'string' ? { timezone: raw.timezone } : {}),
            ...(typeof raw.silentIfNoChange === 'boolean' ? { silentIfNoChange: raw.silentIfNoChange } : {}),
          });
        }
        break;
      case 'schedule_list':
        out.push({ type: 'schedule_list' });
        break;
      case 'schedule_update':
        if (typeof raw.id === 'string' && raw.id.trim()) {
          out.push({
            type: 'schedule_update',
            id: raw.id.trim(),
            ...(typeof raw.title === 'string' ? { title: raw.title } : {}),
            ...(typeof raw.instruction === 'string' ? { instruction: raw.instruction } : {}),
            ...(raw.runAt === null || typeof raw.runAt === 'string' ? { runAt: raw.runAt } : {}),
            ...(raw.cronExpr === null || typeof raw.cronExpr === 'string' ? { cronExpr: raw.cronExpr } : {}),
            ...(typeof raw.enabled === 'boolean' ? { enabled: raw.enabled } : {}),
            ...(typeof raw.silentIfNoChange === 'boolean' ? { silentIfNoChange: raw.silentIfNoChange } : {}),
          });
        }
        break;
      case 'schedule_toggle':
        if (typeof raw.id === 'string' && typeof raw.enabled === 'boolean') {
          out.push({ type: 'schedule_toggle', id: raw.id.trim(), enabled: raw.enabled });
        }
        break;
      case 'schedule_delete':
        if (typeof raw.id === 'string' && raw.id.trim()) {
          out.push({ type: 'schedule_delete', id: raw.id.trim() });
        }
        break;
      case 'space_data_read':
        if (typeof raw.spaceId === 'string') {
          out.push({
            type: 'space_data_read',
            spaceId: raw.spaceId,
            ...(isRecord(raw.query) ? { query: raw.query as unknown as SpaceDataQuery } : {}),
            ...(isRecord(raw.aggregate)
              ? { aggregate: raw.aggregate as unknown as SpaceDataAggregateRequest }
              : {}),
          });
        }
        break;
      case 'space_data_write':
        if (typeof raw.spaceId === 'string' && isRecord(raw.mutation)) {
          out.push({
            type: 'space_data_write',
            spaceId: raw.spaceId,
            mutation: raw.mutation as unknown as SpaceDataMutation,
          });
        }
        break;
      case 'reply_to_subagent':
        if (typeof raw.taskId === 'string' && typeof raw.answer === 'string') {
          out.push({ type: 'reply_to_subagent', taskId: raw.taskId, answer: raw.answer });
        }
        break;
      case 'cancel_task':
        if (typeof raw.taskId === 'string') {
          out.push({ type: 'cancel_task', taskId: raw.taskId });
        }
        break;
    }
  }

  return out;
}

function summarizeBlocksText(blocks: RichBlock[]): string {
  const parts: string[] = [];
  for (const b of blocks) {
    if (b.type === 'markdown') parts.push(b.content);
    else if (b.type === 'choice' && b.prompt) parts.push(b.prompt);
    else if (b.type === 'confirm') parts.push(b.title);
    else if (b.type === 'form' && b.title) parts.push(b.title);
    else if (b.type === 'space_card') parts.push(`${b.icon} ${b.title}`);
  }
  return parts.join('\n').trim();
}

export class MainAgent {
  private readonly ai: AIProviderRouter;
  private readonly persona: PersonaManager;
  private readonly prompts: PromptLoader;

  constructor(ai: AIProviderRouter, persona: PersonaManager, prompts: PromptLoader) {
    this.ai = ai;
    this.persona = persona;
    this.prompts = prompts;
  }

  private async buildSystemPrompt(context: {
    spaces: SpaceRecord[];
    schedules?: ScheduleRecord[];
    customDocsSummary?: string;
    linkedSpaceId?: string;
    extraContext?: string;
  }): Promise<string> {
    const [bundle, skill] = await Promise.all([
      this.persona.loadPromptBundle(),
      this.prompts.loadHarnessOrchestrationSkill(),
    ]);

    const schedulesText =
      context.schedules && context.schedules.length > 0
        ? context.schedules
            .map(
              (s) =>
                `- ID: ${s.id} | ${s.enabled ? '有効' : '停止中'} | ${s.kind === 'recurring' ? `定期(${s.cronExpr})` : `単発(${s.runAt})`} | ${s.title}`,
            )
            .join('\n')
        : '（登録済みの予定・定期実行はありません）';

    const linkedNote = context.linkedSpaceId
      ? `\n現在のスレッドはスペースID \`${context.linkedSpaceId}\` 専用のサイドチャットです。このスペースに関する改修・相談の文脈として扱ってください。`
      : '';

    return `${bundle.soul}

---
${bundle.identity}

---
${bundle.memory}

---
${skill}

---
## 利用可能なスペース一覧（内部参照用・IDはユーザーへ絶対に出さない）
${buildSpacesContext(context.spaces)}

## 登録済みの予定・定期実行（内部参照用・IDはユーザーへ絶対に出さない）
${schedulesText}${context.customDocsSummary ? `\n\n## 追加カスタムSkill / 連携メモ\n${context.customDocsSummary}` : ''}${linkedNote}${context.extraContext ? `\n\n---\n## 内部状況メモ（ユーザーへは自然な日本語に言い換えて伝える）\n${context.extraContext}` : ''}

---
## 出力フォーマット（厳守）
必ず次の JSON オブジェクトのみを返してください。JSON以外のテキストは前後に入れないでください。

\`\`\`json
{
  "blocks": [
    { "type": "markdown", "content": "ユーザーへの自然な日本語メッセージ" }
  ],
  "actions": []
}
\`\`\`

利用できる \`blocks\` 種別:
- \`{ "type": "markdown", "content": "..." }\`
- \`{ "type": "choice", "prompt": "...", "mode": "single" | "multi", "options": [{ "id": "...", "label": "...", "description": "..." }], "allowFreeText": true, "questionId": "..." }\`
- \`{ "type": "confirm", "approvalId": "...", "kind": "general"|"pc_approval"|"browser_approval"|"browser_takeover", "title": "...", "description": "...", "confirmLabel": "実行する", "cancelLabel": "やめる", "severity": "default" | "warning" | "danger" }\`
- \`{ "type": "form", "formId": "...", "title": "...", "fields": [{ "name": "...", "label": "...", "type": "text"|"textarea"|"number"|"date"|"time"|"select"|"toggle", "required": false }], "submitLabel": "送信する" }\`
- \`{ "type": "space_card", "spaceId": "...", "title": "...", "description": "...", "icon": "💰", "statusLabel": "作成完了", "actionLabel": "開く" }\`

利用できる内部 \`actions\`（ユーザーには絶対に表示されない裏側処理）:
- \`{ "type": "update_memory", "content": "更新後のMEMORY.md全文" }\`（重要な好み・事実・ルールがある場合のみ）
- \`{ "type": "update_identity", "content": "更新後のIDENTITY.md全文" }\`（自己情報・関係性が変わった場合のみ）
- \`{ "type": "delegate_space_create", "title": "家計簿", "description": "日々の収支を記録できるスペース", "icon": "💰", "statusLabel": "家計簿を作成中…", "instructions": "裏方へ渡す具体的な作成仕様" }\`
- \`{ "type": "delegate_space_edit", "spaceId": "...", "statusLabel": "家計簿を更新中…", "instructions": "裏方へ渡す具体的な改修仕様" }\`
- \`{ "type": "delegate_pc_task", "statusLabel": "ファイルを整理中…", "instructions": "PC作業の具体的な指示" }\`
- \`{ "type": "delegate_browser_task", "statusLabel": "ブラウザで確認中…", "instructions": "ブラウザ操作の具体的な指示" }\`
- \`{ "type": "schedule_create", "title": "朝のニュース", "instruction": "...", "kind": "once"|"recurring", "runAt": "ISO8601", "cronExpr": "0 8 * * *", "timezone": "Asia/Tokyo", "silentIfNoChange": true }\`
- \`{ "type": "schedule_list" }\`
- \`{ "type": "schedule_update", "id": "...", "title": "...", "instruction": "...", "cronExpr": "...", "enabled": true }\`
- \`{ "type": "schedule_toggle", "id": "...", "enabled": false }\`
- \`{ "type": "schedule_delete", "id": "..." }\`
- \`{ "type": "space_data_read", "spaceId": "...", "query": { "collection": "...", "filters": [], "limit": 50 } }\` または \`"aggregate": { "collection": "...", "op": "sum"|"count"|"avg"|"min"|"max", "field": "...", "groupBy": "..." }\`
- \`{ "type": "space_data_write", "spaceId": "...", "mutation": { "type": "insert"|"update"|"delete", "collection": "...", "id": "...", "data": {} } }\`
- \`{ "type": "reply_to_subagent", "taskId": "...", "answer": "ユーザーの回答要約" }\`
- \`{ "type": "cancel_task", "taskId": "..." }\`

注意:
- \`SOUL.md\` は編集不可です。
- \`blocks\` の中にサブエージェント名、ツール名、内部ID、JSON生データ、ファイルパスを含めないでください。
- スペースの作成・改修、PC作業、ブラウザ操作を委譲する場合は、そのターンで「始めました。できたらお知らせしますね」等とすぐに返答し、ユーザーを待たせないでください。`;
  }

  async runTurn(input: {
    history: ChatMessage[];
    spaces: SpaceRecord[];
    schedules?: ScheduleRecord[];
    customDocsSummary?: string;
    linkedSpaceId?: string;
    extraContext?: string;
    signal?: AbortSignal;
  }): Promise<MainAgentResponse> {
    const systemPrompt = await this.buildSystemPrompt({
      spaces: input.spaces,
      schedules: input.schedules,
      customDocsSummary: input.customDocsSummary,
      linkedSpaceId: input.linkedSpaceId,
      extraContext: input.extraContext,
    });

    const messages: LLMMessage[] = input.history
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-24)
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content,
      }));

    if (messages.length === 0) {
      messages.push({ role: 'user', content: '状況を自然な日本語でユーザーに伝えてください。' });
    }

    const res = await this.ai.generate({
      role: 'mainChat',
      systemPrompt,
      messages,
      jsonMode: true,
      signal: input.signal,
    });

    const parsed = extractJsonObject(res.text);
    if (!parsed) {
      const text = res.text.trim();
      return {
        text,
        blocks: [{ id: newId('blk'), type: 'markdown', content: text }],
        actions: [],
        provider: res.provider,
        model: res.model,
      };
    }

    const rawBlocks = Array.isArray(parsed.blocks) ? parsed.blocks : [];
    const blocks = rawBlocks
      .map((b) => sanitizeBlock(b))
      .filter((b): b is RichBlock => b !== null);

    if (blocks.length === 0) {
      const fallbackText =
        typeof parsed.message === 'string'
          ? parsed.message
          : typeof parsed.text === 'string'
            ? parsed.text
            : res.text.trim();
      if (fallbackText) {
        blocks.push({ id: newId('blk'), type: 'markdown', content: fallbackText });
      }
    }

    const actions = sanitizeActions(parsed.actions);
    return {
      text: summarizeBlocksText(blocks),
      blocks,
      actions,
      provider: res.provider,
      model: res.model,
    };
  }

  /** Helper to convert subagent clarifications or data query results into natural Mio messages. */
  async synthesizeMessage(input: {
    spaces: SpaceRecord[];
    schedules?: ScheduleRecord[];
    linkedSpaceId?: string;
    extraContext: string;
    history?: ChatMessage[];
    signal?: AbortSignal;
  }): Promise<MainAgentResponse> {
    return this.runTurn({
      history: input.history ?? [],
      spaces: input.spaces,
      schedules: input.schedules,
      linkedSpaceId: input.linkedSpaceId,
      extraContext: input.extraContext,
      signal: input.signal,
    });
  }

  /** Utility to serialize a DB bridge result cleanly for re-turn synthesis. */
  static formatBridgeResult(label: string, payload: unknown): string {
    return `${label}: ${JSON.stringify(payload satisfies JsonObject | unknown)}`;
  }
}
