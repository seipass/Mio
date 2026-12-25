import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type ActiveTaskKind,
  type ActiveTaskStatus,
  type ChatMessage,
  type ChoiceBlock,
  type ConfirmBlock,
  type DebugLogSource,
  type RichBlock,
  type ScheduleRecord,
  type SendMessageRequest,
  type UserReplyPayload,
} from '@mio/shared';
import type { MainDatabase } from '../db/mainDb.js';
import { MAIN_THREAD_ID } from '../db/mainDb.js';
import type { SpaceDbManager } from '../db/spaceDb.js';
import type { PersonaManager } from '../persona/personaManager.js';
import type { AIProviderRouter } from '../ai/providerRouter.js';
import { NoProviderConfiguredError } from '../ai/providerRouter.js';
import type { SpaceService } from '../spaces/spaceService.js';
import type { SchedulerService } from '../scheduler/schedulerService.js';
import type { IntegrationService } from '../integrations/integrationService.js';
import type { EventBus } from './eventBus.js';
import type { InternalAction, MainAgent } from './mainAgent.js';
import type { SpaceBuilderAgent } from './spaceAgent.js';
import type { PcAgentState, PcWorkerAgent } from './pcAgent.js';
import type { PcToolCall } from '../tools/pcTools.js';
import type { BrowserActionCall, BrowserAgentState, BrowserWorkerAgent } from './browserAgent.js';
import type { TriggerWorkerAgent } from './triggerAgent.js';
import { AppError } from '../errors.js';
import { newId } from '../utils/ids.js';

interface RunningTaskHandle {
  controller: AbortController;
  kind: ActiveTaskKind;
  spaceId?: string;
  threadId: string;
  cleanup?: () => Promise<void>;
}

interface PendingClarification {
  taskId: string;
  spaceId: string;
  threadId: string;
  originalInstruction: string;
}

type PendingApproval =
  | {
      kind: 'pc_approval';
      taskId: string;
      threadId: string;
      label: string;
      pendingCall: PcToolCall;
      state: PcAgentState;
    }
  | {
      kind: 'browser_approval' | 'browser_takeover';
      taskId: string;
      threadId: string;
      label: string;
      pendingAction?: BrowserActionCall;
      state: BrowserAgentState;
    };

export class MioHarness {
  private readonly db: MainDatabase;
  private readonly spaceDbs: SpaceDbManager;
  private readonly persona: PersonaManager;
  private readonly ai: AIProviderRouter;
  private readonly spaces: SpaceService;
  private readonly events: EventBus;
  private readonly mainAgent: MainAgent;
  private readonly spaceAgent: SpaceBuilderAgent;
  private readonly pcAgent?: PcWorkerAgent;
  private readonly browserAgent?: BrowserWorkerAgent;
  private readonly triggerAgent?: TriggerWorkerAgent;
  private readonly scheduler?: SchedulerService;
  private readonly integrations?: IntegrationService;
  private readonly uploadsDir?: string;

  private readonly runningTasks = new Map<string, RunningTaskHandle>();
  private readonly pendingClarifications = new Map<string, PendingClarification>();
  private readonly pendingApprovals = new Map<string, PendingApproval>();

  constructor(deps: {
    db: MainDatabase;
    spaceDbs: SpaceDbManager;
    persona: PersonaManager;
    ai: AIProviderRouter;
    spaces: SpaceService;
    events: EventBus;
    mainAgent: MainAgent;
    spaceAgent: SpaceBuilderAgent;
    pcAgent?: PcWorkerAgent;
    browserAgent?: BrowserWorkerAgent;
    triggerAgent?: TriggerWorkerAgent;
    scheduler?: SchedulerService;
    integrations?: IntegrationService;
    uploadsDir?: string;
  }) {
    this.db = deps.db;
    this.spaceDbs = deps.spaceDbs;
    this.persona = deps.persona;
    this.ai = deps.ai;
    this.spaces = deps.spaces;
    this.events = deps.events;
    this.mainAgent = deps.mainAgent;
    this.spaceAgent = deps.spaceAgent;
    this.pcAgent = deps.pcAgent;
    this.browserAgent = deps.browserAgent;
    this.triggerAgent = deps.triggerAgent;
    this.scheduler = deps.scheduler;
    this.integrations = deps.integrations;
    this.uploadsDir = deps.uploadsDir;

    if (this.scheduler) {
      this.scheduler.setExecutor(async (schedule) => this.executeScheduledTrigger(schedule));
    }
  }

  private debug(
    level: 'debug' | 'info' | 'warn' | 'error',
    source: DebugLogSource,
    message: string,
    extra?: { threadId?: string; spaceId?: string; taskId?: string; meta?: Record<string, string | number | boolean | null> },
  ): void {
    const entry = this.db.appendDebugLog({
      level,
      source,
      message,
      threadId: extra?.threadId,
      spaceId: extra?.spaceId,
      taskId: extra?.taskId,
      meta: extra?.meta,
    });
    this.events.emitDebugLog(entry);
  }

  private emitAssistantMessage(
    threadId: string,
    content: string,
    blocks: RichBlock[],
    status: ChatMessage['status'] = 'final',
  ): ChatMessage {
    const msg = this.db.createMessage({
      threadId,
      role: 'assistant',
      content,
      blocks,
      status,
    });
    this.events.emit({ type: 'chat.message.created', threadId, message: msg });
    const thread = this.db.getThread(threadId);
    if (thread) this.events.emit({ type: 'thread.updated', thread });
    return msg;
  }

  private async saveScreenshotAttachment(base64Png: string): Promise<RichBlock | null> {
    if (!this.uploadsDir || !base64Png) return null;
    try {
      await mkdir(this.uploadsDir, { recursive: true });
      const buf = Buffer.from(base64Png, 'base64');
      const id = newId('att');
      const storagePath = path.join(this.uploadsDir, `${id}.png`);
      await writeFile(storagePath, buf);
      const rec = this.db.createAttachment({
        id,
        kind: 'image',
        name: `browser-${id}.png`,
        mimeType: 'image/png',
        sizeBytes: buf.length,
        storagePath,
      });
      return this.db.toAttachmentBlock(rec);
    } catch {
      return null;
    }
  }

  private applyUserReplyState(reply: UserReplyPayload): string {
    const targetMsg = this.db.getMessage(reply.messageId);
    let summary = '';
    if (targetMsg) {
      const updatedBlocks = targetMsg.blocks.map((block): RichBlock => {
        if (block.id !== reply.blockId) return block;
        if (block.type === 'choice' && reply.kind === 'choice') {
          const labels = block.options
            .filter((o) => reply.selectedOptionIds.includes(o.id))
            .map((o) => o.label);
          summary = [...labels, reply.freeText?.trim() || ''].filter(Boolean).join(' / ') || '回答しました';
          return {
            ...block,
            submitted: true,
            selectedOptionIds: reply.selectedOptionIds,
            ...(reply.freeText ? { freeText: reply.freeText } : {}),
          };
        }
        if (block.type === 'confirm' && reply.kind === 'confirm') {
          summary = reply.decision === 'approved' ? `${block.confirmLabel}（承認）` : `${block.cancelLabel}（中止）`;
          return {
            ...block,
            decision: reply.decision,
            decidedAt: new Date().toISOString(),
          };
        }
        if (block.type === 'form' && reply.kind === 'form') {
          summary = Object.entries(reply.values)
            .map(([k, v]) => `${k}: ${String(v)}`)
            .join(', ');
          return {
            ...block,
            submitted: true,
            submittedValues: reply.values,
          };
        }
        return block;
      });
      const updated = this.db.updateMessage(targetMsg.id, { blocks: updatedBlocks });
      if (updated) {
        this.events.emit({
          type: 'chat.message.updated',
          threadId: updated.threadId,
          messageId: updated.id,
          blocks: updated.blocks,
          updatedAt: updated.updatedAt,
        });
      }
    }
    return summary || '回答しました';
  }

  /**
   * Handles incoming user messages non-blockingly:
   * persists user message immediately, returns it to HTTP caller,
   * and executes Main Agent + async delegations / approval resumes in the background.
   */
  handleUserMessage(threadId: string, req: SendMessageRequest): { userMessage: ChatMessage } {
    const thread = this.db.getThread(threadId);
    if (!thread) {
      throw new AppError('NOT_FOUND', `Thread '${threadId}' not found.`);
    }

    const blocks: RichBlock[] = [];
    let replySummary = '';
    if (req.reply) {
      replySummary = this.applyUserReplyState(req.reply);
    }

    const textPart = req.text?.trim() ?? '';
    const displayText = textPart || replySummary || (req.attachmentIds?.length ? 'ファイルを添付しました' : '');

    if (displayText) {
      blocks.push({ id: newId('blk'), type: 'markdown', content: displayText });
    }

    if (req.attachmentIds && req.attachmentIds.length > 0) {
      for (const attId of req.attachmentIds) {
        const rec = this.db.getAttachment(attId);
        if (rec) {
          blocks.push(this.db.toAttachmentBlock(rec));
        }
      }
    }

    const userMessage = this.db.createMessage({
      threadId,
      role: 'user',
      content: displayText,
      blocks,
      status: 'final',
      ...(req.reply ? { replyTo: { messageId: req.reply.messageId, blockId: req.reply.blockId } } : {}),
      ...(req.clientMessageId ? { clientMessageId: req.clientMessageId } : {}),
    });

    this.events.emit({
      type: 'chat.message.created',
      threadId,
      message: userMessage,
      ...(req.clientMessageId ? { clientMessageId: req.clientMessageId } : {}),
    });

    // 1. Check paused PC / Browser approval or browser takeover
    if (req.reply && req.reply.kind === 'confirm') {
      const pending = this.pendingApprovals.get(req.reply.approvalId);
      if (pending) {
        this.pendingApprovals.delete(req.reply.approvalId);
        const approved = req.reply.decision === 'approved';
        if (pending.kind === 'pc_approval') {
          void this.resumePcTask(pending, approved);
        } else {
          void this.resumeBrowserTask(pending, approved);
        }
        return { userMessage };
      }
    }

    // 2. Check paused Space clarification question
    if (req.reply && req.reply.kind === 'choice' && req.reply.questionId) {
      const pending = this.pendingClarifications.get(req.reply.questionId);
      if (pending) {
        this.pendingClarifications.delete(req.reply.questionId);
        void this.resumeSpaceTask(pending, displayText);
        return { userMessage };
      }
    }

    // 3. Fire-and-forget Main Agent turn so HTTP & chat composer stay unblocked
    void this.runMainTurn(threadId, thread.spaceId);

    return { userMessage };
  }

  private async runMainTurn(threadId: string, linkedSpaceId?: string): Promise<void> {
    if (!this.ai.hasAnyConfiguredProvider()) {
      const notice =
        'はじめまして！Mioと会話するには、まず設定画面の **「AIモデル」** から Gemini / Claude / OpenAI / OpenRouter / Groq のAPIキー、または Ollama などのローカルプロバイダを設定してください。設定できたらすぐにお話しできますよ。';
      this.emitAssistantMessage(threadId, notice, [
        { id: newId('blk'), type: 'markdown', content: notice },
      ]);
      return;
    }

    try {
      const history = this.db.getRecentMessages(threadId, 24);
      const spaces = this.db.listSpaceRecords();
      const schedules = this.db.listSchedules();
      const customDocs = this.integrations ? await this.integrations.loadCustomDocs() : [];
      const customDocsSummary =
        customDocs.length > 0
          ? customDocs.map((d) => `- [${d.source}] ${d.name}: ${d.content.slice(0, 200)}`).join('\n')
          : undefined;

      this.debug('info', 'main_agent', 'Running Main Agent turn', {
        threadId,
        spaceId: linkedSpaceId,
      });

      const response = await this.mainAgent.runTurn({
        history,
        spaces,
        schedules,
        customDocsSummary,
        linkedSpaceId,
      });

      this.debug('info', 'main_agent', 'Main Agent responded', {
        threadId,
        meta: {
          blocks: response.blocks.length,
          actions: response.actions.length,
          provider: response.provider ?? '',
          model: response.model ?? '',
        },
      });

      if (response.blocks.length > 0) {
        this.emitAssistantMessage(threadId, response.text, response.blocks);
      }

      await this.executeActions(threadId, response.actions);
    } catch (err) {
      const isNoProvider = err instanceof NoProviderConfiguredError;
      const errMsg = err instanceof Error ? err.message : String(err);
      this.debug('error', 'main_agent', `Main Agent error: ${errMsg}`, { threadId });
      const userFacing = isNoProvider
        ? errMsg
        : 'すみません、うまく応答を作成できませんでした。少し時間をおいてもう一度試してみてくださいね。';
      this.emitAssistantMessage(
        threadId,
        userFacing,
        [{ id: newId('blk'), type: 'markdown', content: userFacing }],
        'error',
      );
    }
  }

  private async executeActions(threadId: string, actions: InternalAction[]): Promise<void> {
    const bridgeResults: string[] = [];

    for (const action of actions) {
      try {
        switch (action.type) {
          case 'update_memory':
            await this.persona.write('MEMORY.md', action.content, 'ai');
            this.events.emit({
              type: 'persona.updated',
              key: 'MEMORY.md',
              updatedAt: new Date().toISOString(),
            });
            this.debug('info', 'harness', 'Updated MEMORY.md silently', { threadId });
            break;

          case 'update_identity':
            await this.persona.write('IDENTITY.md', action.content, 'ai');
            this.events.emit({
              type: 'persona.updated',
              key: 'IDENTITY.md',
              updatedAt: new Date().toISOString(),
            });
            this.debug('info', 'harness', 'Updated IDENTITY.md silently', { threadId });
            break;

          case 'delegate_space_create': {
            const placeholder = this.spaces.createPlaceholder({
              title: action.title,
              description: action.description,
              icon: action.icon,
            });
            this.events.emit({
              type: 'space.updated',
              space: this.db.toSpaceSummary(placeholder),
            });
            const label = action.statusLabel?.trim() || `${action.title}を作成中…`;
            void this.runSpaceBuildTask({
              threadId,
              spaceId: placeholder.id,
              instruction: action.instructions,
              label,
              isCreate: true,
            });
            break;
          }

          case 'delegate_space_edit': {
            const existing = this.db.getSpace(action.spaceId);
            if (!existing) {
              this.debug('warn', 'harness', `Space edit target not found: ${action.spaceId}`, { threadId });
              break;
            }
            const updating = this.db.updateSpace(existing.id, { status: 'updating' });
            if (updating) {
              this.events.emit({ type: 'space.updated', space: this.db.toSpaceSummary(updating) });
            }
            const label = action.statusLabel?.trim() || `${existing.title}を更新中…`;
            void this.runSpaceBuildTask({
              threadId,
              spaceId: existing.id,
              instruction: action.instructions,
              label,
              isCreate: false,
            });
            break;
          }

          case 'delegate_pc_task': {
            if (!this.pcAgent) break;
            const label = action.statusLabel?.trim() || 'PC作業を進めています…';
            void this.startPcTask({
              threadId,
              instruction: action.instructions,
              label,
              baseDir: action.baseDir,
            });
            break;
          }

          case 'delegate_browser_task': {
            if (!this.browserAgent) break;
            const label = action.statusLabel?.trim() || 'ブラウザで確認中…';
            void this.startBrowserTask({
              threadId,
              instruction: action.instructions,
              label,
            });
            break;
          }

          case 'schedule_create': {
            if (!this.scheduler) break;
            const created = this.scheduler.create({
              title: action.title,
              instruction: action.instruction,
              kind: action.kind,
              runAt: action.runAt,
              cronExpr: action.cronExpr,
              timezone: action.timezone,
              silentIfNoChange: action.silentIfNoChange,
              source: 'chat',
            });
            bridgeResults.push(`予定を登録しました: ${created.title}（${created.kind === 'recurring' ? created.cronExpr : created.runAt}）`);
            break;
          }

          case 'schedule_list': {
            const list = this.db.listSchedules();
            bridgeResults.push(
              list.length > 0
                ? `登録済みの予定一覧:\n${list.map((s) => `- ${s.title}（${s.enabled ? '有効' : '停止中'} / ${s.kind === 'recurring' ? s.cronExpr : s.runAt}）`).join('\n')}`
                : '現在登録されている予定はありません。',
            );
            break;
          }

          case 'schedule_update': {
            if (!this.scheduler) break;
            const upd = this.scheduler.update(action.id, {
              title: action.title,
              instruction: action.instruction,
              runAt: action.runAt,
              cronExpr: action.cronExpr,
              enabled: action.enabled,
              silentIfNoChange: action.silentIfNoChange,
            });
            bridgeResults.push(`予定を更新しました: ${upd.title}`);
            break;
          }

          case 'schedule_toggle': {
            if (!this.scheduler) break;
            const upd = this.scheduler.update(action.id, { enabled: action.enabled });
            bridgeResults.push(`予定「${upd.title}」を${upd.enabled ? '有効' : '一時停止'}にしました。`);
            break;
          }

          case 'schedule_delete': {
            if (!this.scheduler) break;
            this.scheduler.delete(action.id);
            bridgeResults.push('予定を削除しました。');
            break;
          }

          case 'space_data_read': {
            const space = this.db.getSpace(action.spaceId);
            if (!space) break;
            const sdb = this.spaceDbs.open(space.id);
            if (action.aggregate) {
              const agg = sdb.aggregate(action.aggregate);
              bridgeResults.push(`「${space.title}」の集計結果: ${JSON.stringify(agg)}`);
            } else if (action.query) {
              const items = sdb.query(action.query);
              bridgeResults.push(`「${space.title}」の取得データ(${items.length}件): ${JSON.stringify(items.slice(0, 30))}`);
            }
            break;
          }

          case 'space_data_write': {
            const space = this.db.getSpace(action.spaceId);
            if (!space) break;
            const sdb = this.spaceDbs.open(space.id);
            const result = sdb.mutate(action.mutation);
            this.events.emit({
              type: 'space.data.changed',
              spaceId: space.id,
              collection: action.mutation.collection,
              action: action.mutation.type,
              itemId: 'id' in result ? result.id : undefined,
            });
            bridgeResults.push(`「${space.title}」へのデータ更新完了: ${JSON.stringify(result)}`);
            break;
          }

          case 'reply_to_subagent': {
            const pending = this.pendingClarifications.get(action.taskId);
            if (pending) {
              this.pendingClarifications.delete(action.taskId);
              void this.resumeSpaceTask(pending, action.answer);
            }
            break;
          }

          case 'cancel_task': {
            this.cancelTask(action.taskId);
            break;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.debug('error', 'harness', `Action ${action.type} failed: ${msg}`, { threadId });
      }
    }

    if (bridgeResults.length > 0) {
      try {
        const spaces = this.db.listSpaceRecords();
        const history = this.db.getRecentMessages(threadId, 16);
        const followUp = await this.mainAgent.synthesizeMessage({
          history,
          spaces,
          schedules: this.db.listSchedules(),
          extraContext: `裏側の操作が完了しました。以下の結果をもとに、DB名・内部ID・アクション名は一切出さず自然な日本語でユーザーに報告してください。\n${bridgeResults.join('\n')}`,
        });
        if (followUp.blocks.length > 0) {
          this.emitAssistantMessage(threadId, followUp.text, followUp.blocks);
        }
      } catch (err) {
        this.debug('error', 'harness', `Bridge follow-up synthesis failed: ${String(err)}`, { threadId });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Phase 2A: PC Worker Task Lifecycle (with approval pause/resume/cancel)
  // -------------------------------------------------------------------------

  async startPcTask(input: {
    threadId: string;
    instruction: string;
    label: string;
    baseDir?: string;
  }): Promise<string> {
    if (!this.pcAgent) {
      throw new AppError('INTERNAL_ERROR', 'PC worker is not initialized.');
    }
    const state = this.pcAgent.createInitialState(input.instruction, input.baseDir);
    const task = this.db.createTask({
      threadId: input.threadId,
      label: input.label,
      kind: 'pc',
      cancellable: true,
      status: 'running',
    });
    void this.drivePcTask(task, state);
    return task.id;
  }

  private async resumePcTask(
    pending: Extract<PendingApproval, { kind: 'pc_approval' }>,
    approved: boolean,
  ): Promise<void> {
    const task = this.db.updateTask(pending.taskId, {
      status: 'running',
      label: pending.label,
    });
    if (!task) return;
    this.events.emit({ type: 'task.updated', task });
    await this.drivePcTask(
      task,
      pending.state,
      approved ? { approvedCall: pending.pendingCall } : { deniedReason: 'ユーザーが中止を選択しました。' },
    );
  }

  private async drivePcTask(
    task: ActiveTaskStatus,
    state: PcAgentState,
    resume?: { approvedCall?: PcToolCall; deniedReason?: string },
  ): Promise<void> {
    if (!this.pcAgent) return;
    const controller = new AbortController();
    this.runningTasks.set(task.id, {
      controller,
      kind: 'pc',
      threadId: task.threadId,
    });
    this.events.emit({ type: 'task.updated', task });
    this.debug('info', 'pc_agent', 'Running PC worker task', {
      threadId: task.threadId,
      taskId: task.id,
    });

    let pausedForApproval = false;
    try {
      const result = await this.pcAgent.run(state, {
        approvedCall: resume?.approvedCall,
        deniedReason: resume?.deniedReason,
        getApprovalConfig: () => this.db.getStoredSettings().approval,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (result.status === 'needs_approval') {
        pausedForApproval = true;
        const waiting = this.db.updateTask(task.id, {
          status: 'waiting_user',
          label: '操作の確認待ち',
        });
        if (waiting) this.events.emit({ type: 'task.updated', task: waiting });

        const approvalId = newId('apr');
        this.pendingApprovals.set(approvalId, {
          kind: 'pc_approval',
          taskId: task.id,
          threadId: task.threadId,
          label: task.label,
          pendingCall: result.pendingCall,
          state: result.state,
        });

        const confirmBlock: ConfirmBlock = {
          id: newId('blk'),
          type: 'confirm',
          approvalId,
          kind: 'pc_approval',
          title: result.title,
          description: result.description,
          confirmLabel: '実行する',
          cancelLabel: 'やめる',
          severity: result.severity,
        };
        this.emitAssistantMessage(task.threadId, `${result.title}\n${result.description}`, [
          { id: newId('blk'), type: 'markdown', content: 'この操作を進める前に、念のため確認させてくださいね。' },
          confirmBlock,
        ]);
        return;
      }

      this.emitAssistantMessage(task.threadId, result.summary, [
        { id: newId('blk'), type: 'markdown', content: result.summary },
      ]);
      this.debug('info', 'pc_agent', 'PC worker task completed', {
        threadId: task.threadId,
        taskId: task.id,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        this.debug('error', 'pc_agent', `PC worker error: ${msg}`, {
          threadId: task.threadId,
          taskId: task.id,
        });
        const failText = 'すみません、PC上の作業中にうまくいかないことがありました。もう一度試すか、やり方を少し変えて教えてくださいね。';
        this.emitAssistantMessage(
          task.threadId,
          failText,
          [{ id: newId('blk'), type: 'markdown', content: failText }],
          'error',
        );
      }
    } finally {
      this.runningTasks.delete(task.id);
      if (!pausedForApproval) {
        this.db.deleteTask(task.id);
        this.events.emit({ type: 'task.removed', taskId: task.id, threadId: task.threadId });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Phase 2B: Disposable Browser Subagent Lifecycle (dedicated tab + takeover)
  // -------------------------------------------------------------------------

  async startBrowserTask(input: {
    threadId: string;
    instruction: string;
    label: string;
  }): Promise<string> {
    if (!this.browserAgent) {
      throw new AppError('INTERNAL_ERROR', 'Browser worker is not initialized.');
    }
    const task = this.db.createTask({
      threadId: input.threadId,
      label: input.label,
      kind: 'browser',
      cancellable: true,
      status: 'running',
    });
    this.events.emit({ type: 'task.updated', task });

    void (async () => {
      const settings = this.db.getStoredSettings();
      if (!settings.browser.enabled) {
        this.db.deleteTask(task.id);
        this.events.emit({ type: 'task.removed', taskId: task.id, threadId: task.threadId });
        const msg = 'ブラウザ連携が現在オフになっています。設定画面の「ブラウザ・外部連携」から有効にしてくださいね。';
        this.emitAssistantMessage(task.threadId, msg, [{ id: newId('blk'), type: 'markdown', content: msg }]);
        return;
      }

      let state: BrowserAgentState;
      try {
        state = await this.browserAgent!.startSession(settings.browser.cdpUrl, input.instruction);
      } catch (err) {
        this.debug('error', 'browser_agent', `CDP open tab failed: ${String(err)}`, {
          threadId: input.threadId,
          taskId: task.id,
        });
        this.db.deleteTask(task.id);
        this.events.emit({ type: 'task.removed', taskId: task.id, threadId: task.threadId });
        const msg =
          'PCのブラウザに接続できませんでした。設定画面の「ブラウザ・外部連携」で接続状態と起動コマンドを確認してみてくださいね。';
        this.emitAssistantMessage(task.threadId, msg, [{ id: newId('blk'), type: 'markdown', content: msg }], 'error');
        return;
      }

      await this.driveBrowserTask(task, state);
    })();

    return task.id;
  }

  private async resumeBrowserTask(
    pending: Extract<PendingApproval, { kind: 'browser_approval' | 'browser_takeover' }>,
    approved: boolean,
  ): Promise<void> {
    if (!approved) {
      // User cancelled -> ALWAYS close the dedicated tab!
      await pending.state.session.close();
      this.db.deleteTask(pending.taskId);
      this.events.emit({ type: 'task.removed', taskId: pending.taskId, threadId: pending.threadId });
      const msg =
        pending.kind === 'browser_takeover'
          ? 'ブラウザでの操作を中断しました。また必要になったらいつでも声をかけてくださいね。'
          : 'その操作は実行せず中止しました。';
      this.emitAssistantMessage(pending.threadId, msg, [{ id: newId('blk'), type: 'markdown', content: msg }]);
      return;
    }

    const task = this.db.updateTask(pending.taskId, {
      status: 'running',
      label: pending.label,
    });
    if (!task) {
      await pending.state.session.close();
      return;
    }
    this.events.emit({ type: 'task.updated', task });

    await this.driveBrowserTask(
      task,
      pending.state,
      pending.kind === 'browser_takeover'
        ? { takeoverCompleted: true }
        : { approvedAction: pending.pendingAction },
    );
  }

  private async driveBrowserTask(
    task: ActiveTaskStatus,
    state: BrowserAgentState,
    resume?: { approvedAction?: BrowserActionCall; takeoverCompleted?: boolean },
  ): Promise<void> {
    if (!this.browserAgent) {
      await state.session.close();
      return;
    }

    const controller = new AbortController();
    this.runningTasks.set(task.id, {
      controller,
      kind: 'browser',
      threadId: task.threadId,
      cleanup: () => state.session.close(),
    });
    this.debug('info', 'browser_agent', 'Running browser worker task', {
      threadId: task.threadId,
      taskId: task.id,
    });

    let pausedForUser = false;
    try {
      const result = await this.browserAgent.run(state, {
        approvedAction: resume?.approvedAction,
        takeoverCompleted: resume?.takeoverCompleted,
        getApprovalPolicy: () => this.db.getStoredSettings().approval.policy,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (result.status === 'needs_approval') {
        pausedForUser = true;
        const waiting = this.db.updateTask(task.id, {
          status: 'waiting_user',
          label:
            result.kind === 'browser_takeover'
              ? 'ブラウザでの操作待ち'
              : 'ブラウザ操作の確認待ち',
        });
        if (waiting) this.events.emit({ type: 'task.updated', task: waiting });

        const approvalId = newId('apr');
        this.pendingApprovals.set(approvalId, {
          kind: result.kind,
          taskId: task.id,
          threadId: task.threadId,
          label: task.label,
          pendingAction: result.pendingAction,
          state: result.state,
        });

        const confirmBlock: ConfirmBlock = {
          id: newId('blk'),
          type: 'confirm',
          approvalId,
          kind: result.kind,
          title: result.title,
          description: result.description,
          confirmLabel: result.confirmLabel,
          cancelLabel: result.cancelLabel,
          severity: result.severity,
        };
        const intro =
          result.kind === 'browser_takeover'
            ? 'PCのブラウザに専用タブを開きました。お手数ですが、そちらで操作をお願いします。'
            : '次の操作を実行する前に確認させてくださいね。';
        this.emitAssistantMessage(task.threadId, `${intro}\n${result.description}`, [
          { id: newId('blk'), type: 'markdown', content: intro },
          confirmBlock,
        ]);
        return;
      }

      const blocks: RichBlock[] = [
        { id: newId('blk'), type: 'markdown', content: result.summary },
      ];
      for (const b64 of result.screenshotsBase64.slice(0, 3)) {
        const att = await this.saveScreenshotAttachment(b64);
        if (att) blocks.push(att);
      }
      this.emitAssistantMessage(task.threadId, result.summary, blocks);
      this.debug('info', 'browser_agent', 'Browser worker completed & tab closed', {
        threadId: task.threadId,
        taskId: task.id,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        this.debug('error', 'browser_agent', `Browser worker error: ${msg}`, {
          threadId: task.threadId,
          taskId: task.id,
        });
        const failText = 'すみません、ブラウザの確認中にうまくいかないことがありました。もう一度試してみてくださいね。';
        this.emitAssistantMessage(
          task.threadId,
          failText,
          [{ id: newId('blk'), type: 'markdown', content: failText }],
          'error',
        );
      }
    } finally {
      this.runningTasks.delete(task.id);
      if (!pausedForUser) {
        // Strictly close ONLY the dedicated tab we created
        await state.session.close();
        this.db.deleteTask(task.id);
        this.events.emit({ type: 'task.removed', taskId: task.id, threadId: task.threadId });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Phase 3: Trigger Worker -> Main Chat Evaluation -> Discard Lifecycle
  // -------------------------------------------------------------------------

  async executeScheduledTrigger(schedule: ScheduleRecord): Promise<{
    ok: boolean;
    summary: string;
    silent: boolean;
  }> {
    return this.runTriggerLifecycle({
      sourceLabel:
        schedule.source === 'space'
          ? `スペース予定（${schedule.title}）`
          : `定期・単発予定（${schedule.title}）`,
      instruction: schedule.instruction,
      silentIfNoChange: schedule.silentIfNoChange,
      spaceId: schedule.spaceId,
    });
  }

  async executeIntegrationTrigger(input: {
    integrationId: string;
    name: string;
    instruction: string;
    eventName?: string;
    payload?: Record<string, unknown>;
  }): Promise<{ ok: boolean; summary: string; silent: boolean; taskId?: string }> {
    const contextParts: string[] = [];
    if (input.eventName) contextParts.push(`イベント名: ${input.eventName}`);
    if (input.payload) {
      const formatted = Object.entries(input.payload)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `- ${k}: ${typeof v === 'object' ? '詳細あり' : String(v)}`)
        .join('\n');
      if (formatted) contextParts.push(`受信内容:\n${formatted}`);
    }

    return this.runTriggerLifecycle({
      sourceLabel: `外部連携（${input.name}）`,
      instruction: input.instruction,
      context: contextParts.join('\n') || undefined,
      silentIfNoChange: false,
    });
  }

  async runTriggerLifecycle(input: {
    sourceLabel: string;
    instruction: string;
    context?: string;
    silentIfNoChange: boolean;
    spaceId?: string;
  }): Promise<{ ok: boolean; summary: string; silent: boolean; taskId: string }> {
    const task = this.db.createTask({
      threadId: MAIN_THREAD_ID,
      label: `${input.sourceLabel}を実行中…`,
      kind: 'trigger',
      cancellable: true,
      status: 'running',
      spaceId: input.spaceId,
    });
    this.events.emit({ type: 'task.updated', task });

    const controller = new AbortController();
    this.runningTasks.set(task.id, {
      controller,
      kind: 'trigger',
      threadId: MAIN_THREAD_ID,
      spaceId: input.spaceId,
    });

    try {
      this.debug('info', 'trigger_agent', `Trigger fired: ${input.sourceLabel}`, {
        threadId: MAIN_THREAD_ID,
        taskId: task.id,
        spaceId: input.spaceId,
      });

      let workerResult: { summary: string; changed: boolean; completed: boolean; followUpHint?: string };

      if (!this.ai.hasAnyConfiguredProvider() || !this.triggerAgent) {
        // Clean fallback without AI provider so schedules/webhooks still work deterministically!
        workerResult = {
          summary: `${input.instruction}${input.context ? `\n${input.context}` : ''}`,
          changed: true,
          completed: true,
        };
      } else {
        workerResult = await this.triggerAgent.run({
          sourceLabel: input.sourceLabel,
          instruction: input.instruction,
          context: input.context,
          signal: controller.signal,
        });

        // Allow at most 1 follow-up turn if worker says incomplete before discarding
        if (!workerResult.completed && !controller.signal.aborted) {
          this.debug('info', 'trigger_agent', 'Running single follow-up turn before discard', {
            taskId: task.id,
          });
          workerResult = await this.triggerAgent.run({
            sourceLabel: input.sourceLabel,
            instruction: input.instruction,
            context: `${input.context ?? ''}\n前回結果: ${workerResult.summary}`,
            followUpNote: workerResult.followUpHint ?? '残りの確認を完了して簡潔にまとめてください。',
            signal: controller.signal,
          });
        }
      }

      if (controller.signal.aborted) {
        return { ok: false, summary: '中止されました', silent: true, taskId: task.id };
      }

      // Silent completion when monitoring task had no notable changes
      if (input.silentIfNoChange && !workerResult.changed) {
        this.debug('info', 'scheduler', 'Trigger completed silently (no change); subagent discarded', {
          taskId: task.id,
        });
        return { ok: true, summary: workerResult.summary, silent: true, taskId: task.id };
      }

      const blocks: RichBlock[] = [
        { id: newId('blk'), type: 'markdown', content: workerResult.summary },
      ];
      if (input.spaceId) {
        const space = this.db.getSpace(input.spaceId);
        if (space) {
          blocks.push({
            id: newId('blk'),
            type: 'space_card',
            spaceId: space.id,
            title: space.title,
            description: space.description,
            icon: space.icon,
            statusLabel: 'お知らせ',
            actionLabel: '開く',
          });
        }
      }

      this.emitAssistantMessage(MAIN_THREAD_ID, workerResult.summary, blocks);
      this.debug('info', 'trigger_agent', 'Trigger reported to Main Chat and subagent discarded', {
        taskId: task.id,
      });
      return { ok: true, summary: workerResult.summary, silent: false, taskId: task.id };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.debug('error', 'trigger_agent', `Trigger lifecycle failed: ${msg}`, {
        taskId: task.id,
      });
      return { ok: false, summary: msg, silent: true, taskId: task.id };
    } finally {
      // Ephemeral subagent always discarded on exit
      this.runningTasks.delete(task.id);
      this.db.deleteTask(task.id);
      this.events.emit({ type: 'task.removed', taskId: task.id, threadId: MAIN_THREAD_ID });
    }
  }

  // -------------------------------------------------------------------------
  // Space Builder Lifecycle (Phase 1)
  // -------------------------------------------------------------------------

  private async resumeSpaceTask(pending: PendingClarification, userAnswer: string): Promise<void> {
    const space = this.db.getSpace(pending.spaceId);
    if (!space) return;
    await this.runSpaceBuildTask({
      threadId: pending.threadId,
      spaceId: pending.spaceId,
      instruction: `ユーザーからの回答: ${userAnswer}\n元の依頼: ${pending.originalInstruction}\nこの回答を踏まえてスペースを構築してください。`,
      label: `${space.title}を作成中…`,
      isCreate: space.version === 0,
      existingTaskId: pending.taskId,
    });
  }

  private async runSpaceBuildTask(input: {
    threadId: string;
    spaceId: string;
    instruction: string;
    label: string;
    isCreate: boolean;
    existingTaskId?: string;
  }): Promise<void> {
    const controller = new AbortController();
    const task: ActiveTaskStatus = input.existingTaskId
      ? (this.db.updateTask(input.existingTaskId, { status: 'running', kind: 'space', label: input.label }) ??
        this.db.createTask({
          id: input.existingTaskId,
          threadId: input.threadId,
          label: input.label,
          kind: 'space',
          cancellable: true,
          status: 'running',
          spaceId: input.spaceId,
        }))
      : this.db.createTask({
          threadId: input.threadId,
          label: input.label,
          kind: 'space',
          cancellable: true,
          status: 'running',
          spaceId: input.spaceId,
        });

    this.runningTasks.set(task.id, {
      controller,
      kind: 'space',
      spaceId: input.spaceId,
      threadId: input.threadId,
    });
    this.events.emit({ type: 'task.updated', task });
    this.debug('info', 'space_agent', `Started Space build task (${input.isCreate ? 'create' : 'edit'})`, {
      threadId: input.threadId,
      spaceId: input.spaceId,
      taskId: task.id,
    });

    try {
      const space = this.spaces.get(input.spaceId);
      const existingFiles = await this.spaces.readActiveFiles(input.spaceId);
      const existingCollections = this.spaceDbs.open(input.spaceId).listCollections();

      const result = await this.spaceAgent.run({
        space,
        instruction: input.instruction,
        existingFiles,
        existingCollections,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (result.status === 'clarification') {
        const waitingTask = this.db.updateTask(task.id, {
          status: 'waiting_user',
          label: `${space.title}の確認待ち`,
        });
        if (waitingTask) this.events.emit({ type: 'task.updated', task: waitingTask });

        const qId = newId('q');
        this.pendingClarifications.set(qId, {
          taskId: task.id,
          spaceId: input.spaceId,
          threadId: input.threadId,
          originalInstruction: input.instruction,
        });

        const blocks: RichBlock[] = [
          {
            id: newId('blk'),
            type: 'markdown',
            content: `${space.title}を作るにあたって、少しだけ教えてくださいね。`,
          },
          ...result.questions.map((q, idx): ChoiceBlock => ({
            id: newId('blk'),
            type: 'choice',
            prompt: q.prompt,
            mode: q.mode,
            options: q.options.length > 0 ? q.options : [{ id: 'default', label: 'おまかせで作る' }],
            allowFreeText: true,
            ...(idx === 0 ? { questionId: qId } : {}),
          })),
        ];

        this.emitAssistantMessage(
          input.threadId,
          result.questions.map((q) => q.prompt).join(' / '),
          blocks,
        );
        return;
      }

      const { space: deployed, snapshot } = await this.spaces.deployVersion(
        input.spaceId,
        result.files,
        {
          title: result.title,
          description: result.description,
          icon: result.icon,
          accentColor: result.accentColor,
          bridgeSummary: result.bridgeSummary,
          collections: result.collections,
        },
        'auto_before_update',
      );

      if (snapshot) {
        this.events.emit({
          type: 'space.snapshot.created',
          spaceId: deployed.id,
          snapshot,
          snapshotId: snapshot.id,
        });
      }
      this.events.emit({
        type: 'space.updated',
        space: this.db.toSpaceSummary(deployed),
      });

      const statusLabel = input.isCreate ? '作成完了' : '更新完了';
      const summaryText = input.isCreate
        ? `${deployed.icon} **${deployed.title}** ができました！さっそく開いてみてくださいね。気になるところがあればいつでも調整します。`
        : `${deployed.icon} **${deployed.title}** を更新しました！前のバージョンにもいつでも戻せるので、安心して使ってみてください。`;

      this.emitAssistantMessage(input.threadId, summaryText, [
        { id: newId('blk'), type: 'markdown', content: summaryText },
        {
          id: newId('blk'),
          type: 'space_card',
          spaceId: deployed.id,
          title: deployed.title,
          description: deployed.description,
          icon: deployed.icon,
          statusLabel,
          ...(deployed.accentColor ? { accentColor: deployed.accentColor } : {}),
          actionLabel: '開く',
        },
      ]);

      this.debug('info', 'space_agent', `Space build completed v${deployed.version}`, {
        threadId: input.threadId,
        spaceId: deployed.id,
        taskId: task.id,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        this.debug('info', 'space_agent', 'Space build task cancelled', {
          threadId: input.threadId,
          spaceId: input.spaceId,
          taskId: task.id,
        });
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        this.debug('error', 'space_agent', `Space build failed: ${msg}`, {
          threadId: input.threadId,
          spaceId: input.spaceId,
          taskId: task.id,
        });
        const failed = this.db.updateSpace(input.spaceId, {
          status: 'error',
          lastError: msg,
        });
        if (failed) {
          this.events.emit({ type: 'space.updated', space: this.db.toSpaceSummary(failed) });
        }
        const failText = 'すみません、スペースの作成・更新中にエラーが起きてしまいました。もう一度試すか、内容を少し分けて教えていただけますか？';
        this.emitAssistantMessage(
          input.threadId,
          failText,
          [{ id: newId('blk'), type: 'markdown', content: failText }],
          'error',
        );
      }
    } finally {
      this.runningTasks.delete(task.id);
      const latest = this.db.getTask(task.id);
      if (!latest || latest.status !== 'waiting_user') {
        this.db.deleteTask(task.id);
        this.events.emit({ type: 'task.removed', taskId: task.id, threadId: input.threadId });
      }
    }
  }

  cancelTask(taskId: string): ActiveTaskStatus {
    const task = this.db.getTask(taskId);
    if (!task) {
      throw new AppError('NOT_FOUND', `Task '${taskId}' not found.`);
    }
    const handle = this.runningTasks.get(taskId);
    if (handle) {
      handle.controller.abort();
      if (handle.cleanup) void handle.cleanup();
      this.runningTasks.delete(taskId);
    }
    for (const [qId, pending] of this.pendingClarifications) {
      if (pending.taskId === taskId) {
        this.pendingClarifications.delete(qId);
      }
    }
    for (const [aId, pending] of this.pendingApprovals) {
      if (pending.taskId === taskId) {
        if (pending.kind !== 'pc_approval') {
          void pending.state.session.close();
        }
        this.pendingApprovals.delete(aId);
      }
    }
    const cancelled: ActiveTaskStatus = {
      ...task,
      status: 'cancelled',
      updatedAt: new Date().toISOString(),
    };
    this.db.deleteTask(taskId);
    this.events.emit({ type: 'task.removed', taskId, threadId: task.threadId });
    this.debug('info', 'harness', 'Task cancelled by user', { taskId, threadId: task.threadId });
    return cancelled;
  }

  /** Hook allowing a Space trigger event to notify Main Chat cleanly via the trigger lifecycle. */
  async fireSpaceTrigger(spaceId: string, triggerId: string, eventPayload?: Record<string, unknown>): Promise<void> {
    const trigger = this.db.getSpaceTrigger(spaceId, triggerId);
    const space = this.db.getSpace(spaceId);
    if (!trigger || !space || !trigger.enabled) return;

    this.debug('info', 'harness', `Space trigger fired: ${trigger.name}`, {
      spaceId,
      threadId: MAIN_THREAD_ID,
      meta: { triggerId },
    });

    const detailLines = eventPayload
      ? Object.entries(eventPayload)
          .filter(([, value]) => value !== undefined && value !== null && value !== '')
          .map(([key, value]) => `- ${key}: ${typeof value === 'object' ? '更新あり' : String(value)}`)
      : [];
    const messageText = [
      `${space.icon} **${space.title}** からのお知らせ: ${trigger.instruction}`,
      ...detailLines,
    ].join('\n');

    this.emitAssistantMessage(MAIN_THREAD_ID, messageText, [
      { id: newId('blk'), type: 'markdown', content: messageText },
      {
        id: newId('blk'),
        type: 'space_card',
        spaceId: space.id,
        title: space.title,
        description: space.description,
        icon: space.icon,
        statusLabel: trigger.name,
        actionLabel: '開く',
      },
    ]);
  }
}
