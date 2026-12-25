import { isRecord } from '@mio/shared';
import type { AIProviderRouter, LLMMessage } from '../ai/providerRouter.js';
import type { ApprovalPolicyEvaluator } from '../tools/approvalPolicy.js';
import { classifyPcToolCall, executePcTool, type PcToolCall, type PcToolName } from '../tools/pcTools.js';
import type { PromptLoader } from './promptLoader.js';
import { extractJsonObject } from './jsonParser.js';

export interface PcAgentState {
  instruction: string;
  messages: LLMMessage[];
  stepsUsed: number;
  baseDir: string;
}

export type PcAgentStepResult =
  | {
      status: 'completed';
      summary: string;
      details?: string;
    }
  | {
      status: 'needs_approval';
      title: string;
      description: string;
      severity: 'default' | 'warning' | 'danger';
      pendingCall: PcToolCall;
      state: PcAgentState;
    };

const VALID_PC_TOOLS = new Set<PcToolName>([
  'list_dir',
  'read_file',
  'search_text',
  'write_file',
  'edit_file',
  'delete_path',
  'move_path',
  'run_shell',
]);

const MAX_PC_STEPS = 8;

/**
 * General PC task subagent.
 * STRICT ISOLATION: NEVER receives SOUL.md, MEMORY.md, or IDENTITY.md.
 * Receives ONLY SUBAGENT_BASE.md + pc-worker.md + scoped task context.
 */
export class PcWorkerAgent {
  private readonly ai: AIProviderRouter;
  private readonly prompts: PromptLoader;
  private readonly policy: ApprovalPolicyEvaluator;
  private readonly defaultBaseDir: string;

  constructor(
    ai: AIProviderRouter,
    prompts: PromptLoader,
    policy: ApprovalPolicyEvaluator,
    defaultBaseDir = process.cwd(),
  ) {
    this.ai = ai;
    this.prompts = prompts;
    this.policy = policy;
    this.defaultBaseDir = defaultBaseDir;
  }

  private async buildSystemPrompt(policyName: string, allowedDirs: string[]): Promise<string> {
    const [base, skill] = await Promise.all([
      this.prompts.loadSubagentBase(),
      this.prompts.loadPcWorkerSkill(),
    ]);

    const dirsLine =
      allowedDirs.length > 0
        ? `Allowed directories (STRICT): ${allowedDirs.join(', ')}`
        : 'Allowed directories: unrestricted (still protect secrets/credentials)';

    return `${base}

---
${skill}

---
## Active Policy & Bounds
- Approval Policy: ${policyName}
- ${dirsLine}

## Available Tools
Call one tool per turn using strict JSON, OR finish with \`status: "completed"\`.

Tools:
- \`list_dir\`: \`{ "path": "..." }\`
- \`read_file\`: \`{ "path": "..." }\`
- \`search_text\`: \`{ "path": "...", "query": "..." }\`
- \`write_file\`: \`{ "path": "...", "content": "..." }\`
- \`edit_file\`: \`{ "path": "...", "find": "...", "replace": "..." }\`
- \`delete_path\`: \`{ "path": "..." }\`
- \`move_path\`: \`{ "from": "...", "to": "..." }\`
- \`run_shell\`: \`{ "command": "...", "cwd": "..." }\`

## Output Format (STRICT JSON ONLY)
Tool call:
\`\`\`json
{
  "status": "tool",
  "tool": "list_dir",
  "args": { "path": "." },
  "approvalTitle": "任意：確認が必要な場合の自然な日本語タイトル",
  "approvalDescription": "任意：確認が必要な場合の自然な日本語説明"
}
\`\`\`

Or completion:
\`\`\`json
{
  "status": "completed",
  "summary": "ユーザー向けの簡潔で自然な日本語の完了報告（内部ID・ツール名・生ログ禁止）"
}
\`\`\``;
  }

  createInitialState(instruction: string, baseDir?: string): PcAgentState {
    return {
      instruction,
      messages: [{ role: 'user', content: instruction }],
      stepsUsed: 0,
      baseDir: baseDir ?? this.defaultBaseDir,
    };
  }

  async run(
    state: PcAgentState,
    options: {
      approvedCall?: PcToolCall;
      deniedReason?: string;
      getApprovalConfig: () => { policy: string; allowedDirs: string[] };
      signal?: AbortSignal;
    },
  ): Promise<PcAgentStepResult> {
    // If resuming after user approved a previously paused tool call, execute it now.
    if (options.approvedCall) {
      const exec = await executePcTool(options.approvedCall, {
        baseDir: state.baseDir,
        signal: options.signal,
      });
      state.messages.push({
        role: 'user',
        content: `承認された操作の結果 (${exec.ok ? '成功' : '失敗'}):\n${exec.output}`,
      });
    } else if (options.deniedReason) {
      state.messages.push({
        role: 'user',
        content: `ユーザーがこの操作を見送りました: ${options.deniedReason}\n代替手段があれば続け、なければ中止した旨を簡潔にまとめて完了してください。`,
      });
    }

    const cfg = options.getApprovalConfig();
    const systemPrompt = await this.buildSystemPrompt(cfg.policy, cfg.allowedDirs);

    while (state.stepsUsed < MAX_PC_STEPS) {
      if (options.signal?.aborted) {
        return { status: 'completed', summary: '作業を中止しました。' };
      }
      state.stepsUsed += 1;

      const res = await this.ai.generate({
        role: 'generalTask',
        systemPrompt,
        messages: state.messages,
        jsonMode: true,
        signal: options.signal,
      });

      const parsed = extractJsonObject(res.text);
      if (!parsed) {
        return {
          status: 'completed',
          summary: res.text.trim().slice(0, 1200) || '作業を完了しました。',
        };
      }

      if (parsed.status === 'completed') {
        const summary =
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : '作業を完了しました。';
        return {
          status: 'completed',
          summary,
          ...(typeof parsed.details === 'string' ? { details: parsed.details } : {}),
        };
      }

      const rawTool = parsed.tool;
      if (typeof rawTool !== 'string' || !VALID_PC_TOOLS.has(rawTool as PcToolName)) {
        const fallback =
          typeof parsed.summary === 'string' ? parsed.summary : '作業を完了しました。';
        return { status: 'completed', summary: fallback };
      }

      const call: PcToolCall = {
        tool: rawTool as PcToolName,
        args: isRecord(parsed.args) ? parsed.args : {},
      };

      // Record assistant action
      state.messages.push({ role: 'assistant', content: JSON.stringify(parsed) });

      // Evaluate approval policy strictly
      const classified = classifyPcToolCall(call, state.baseDir);
      const evaluation = this.policy.evaluate(classified, state.baseDir);

      if (evaluation.decision === 'deny') {
        state.messages.push({
          role: 'user',
          content: `操作はセキュリティ制限により拒否されました: ${evaluation.reason ?? '許可されていない場所です。'}`,
        });
        continue;
      }

      if (evaluation.decision === 'confirm') {
        const defaultTitle =
          call.tool === 'delete_path'
            ? 'ファイルまたはフォルダを削除します'
            : call.tool === 'move_path'
              ? 'ファイルまたはフォルダを移動します'
              : call.tool === 'run_shell'
                ? 'コマンドを実行します'
                : 'ファイルを変更します';
        const defaultDesc =
          call.tool === 'run_shell'
            ? String(call.args.command ?? '')
            : String(call.args.path ?? call.args.from ?? '');

        return {
          status: 'needs_approval',
          title:
            typeof parsed.approvalTitle === 'string' && parsed.approvalTitle.trim()
              ? parsed.approvalTitle.trim()
              : defaultTitle,
          description:
            typeof parsed.approvalDescription === 'string' && parsed.approvalDescription.trim()
              ? parsed.approvalDescription.trim()
              : `${defaultDesc}\n（${evaluation.reason ?? '念のため実行前にご確認ください。'}）`,
          severity: classified.risk === 'destructive_or_external' ? 'danger' : 'warning',
          pendingCall: call,
          state,
        };
      }

      const exec = await executePcTool(call, {
        baseDir: state.baseDir,
        signal: options.signal,
      });
      state.messages.push({
        role: 'user',
        content: `操作結果 (${exec.ok ? '成功' : '失敗'}):\n${exec.output}`,
      });
    }

    return {
      status: 'completed',
      summary: '必要な確認ステップの上限に達したため、ここで一度区切りました。続きが必要なら教えてくださいね。',
    };
  }
}
