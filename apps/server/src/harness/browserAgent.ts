import { isRecord } from '@mio/shared';
import type { AIProviderRouter, LLMMessage } from '../ai/providerRouter.js';
import type { ApprovalPolicyEvaluator } from '../tools/approvalPolicy.js';
import { CdpTabSession } from '../tools/browserCdp.js';
import type { PromptLoader } from './promptLoader.js';
import { extractJsonObject } from './jsonParser.js';

export type BrowserActionName =
  | 'navigate'
  | 'inspect_page'
  | 'click'
  | 'type'
  | 'scroll'
  | 'wait'
  | 'screenshot';

export interface BrowserActionCall {
  action: BrowserActionName;
  args: Record<string, unknown>;
}

export interface BrowserAgentState {
  instruction: string;
  messages: LLMMessage[];
  stepsUsed: number;
  session: CdpTabSession;
  screenshotsBase64: string[];
}

export type BrowserAgentStepResult =
  | {
      status: 'completed';
      summary: string;
      screenshotsBase64: string[];
    }
  | {
      status: 'needs_approval';
      kind: 'browser_approval' | 'browser_takeover';
      title: string;
      description: string;
      severity: 'default' | 'warning' | 'danger';
      confirmLabel: string;
      cancelLabel: string;
      pendingAction?: BrowserActionCall;
      state: BrowserAgentState;
    };

const VALID_ACTIONS = new Set<BrowserActionName>([
  'navigate',
  'inspect_page',
  'click',
  'type',
  'scroll',
  'wait',
  'screenshot',
]);

const MAX_BROWSER_STEPS = 10;

/**
 * Disposable 1-task Browser subagent.
 * STRICT ISOLATION: NEVER receives SOUL.md, MEMORY.md, or IDENTITY.md.
 * Uses strictly its own dedicated tab created via CDP and closes it when done/cancelled/errored.
 */
export class BrowserWorkerAgent {
  private readonly ai: AIProviderRouter;
  private readonly prompts: PromptLoader;
  private readonly policy: ApprovalPolicyEvaluator;

  constructor(
    ai: AIProviderRouter,
    prompts: PromptLoader,
    policy: ApprovalPolicyEvaluator,
  ) {
    this.ai = ai;
    this.prompts = prompts;
    this.policy = policy;
  }

  private async buildSystemPrompt(policyName: string): Promise<string> {
    const [base, skill] = await Promise.all([
      this.prompts.loadSubagentBase(),
      this.prompts.loadBrowserWorkerSkill(),
    ]);
    return `${base}

---
${skill}

---
## Active Policy
- Approval Policy: ${policyName}

## Available Browser Actions (dedicated tab only)
- \`navigate\`: \`{ "url": "https://..." }\`
- \`inspect_page\`: \`{}\`
- \`click\`: \`{ "selector": "...", "externalEffect": false }\` (set \`externalEffect: true\` for submit/send/buy/post/confirm buttons!)
- \`type\`: \`{ "selector": "...", "text": "..." }\`
- \`scroll\`: \`{ "deltaY": 600 }\`
- \`wait\`: \`{ "ms": 1000 }\`
- \`screenshot\`: \`{}\`

## Output Format (STRICT JSON ONLY)
1) Action:
\`\`\`json
{
  "status": "action",
  "action": "navigate",
  "args": { "url": "https://example.com" },
  "approvalTitle": "任意：確認が必要な場合の自然な日本語タイトル",
  "approvalDescription": "任意：確認が必要な場合の自然な日本語説明"
}
\`\`\`

2) Pause for human login / 2FA / CAPTCHA takeover (NEVER bypass!):
\`\`\`json
{
  "status": "takeover",
  "title": "PCのブラウザでの操作をお願いします",
  "description": "ログイン（または2段階認証・画像確認）を完了したら『完了したよ』を押してください。"
}
\`\`\`

3) Complete:
\`\`\`json
{
  "status": "completed",
  "summary": "ユーザー向けの自然な日本語の報告（セレクタ・CDPコマンド・タブID禁止）"
}
\`\`\``;
  }

  async startSession(cdpUrl: string, instruction: string): Promise<BrowserAgentState> {
    const session = await CdpTabSession.openNewTab(cdpUrl, 'about:blank');
    return {
      instruction,
      messages: [{ role: 'user', content: instruction }],
      stepsUsed: 0,
      session,
      screenshotsBase64: [],
    };
  }

  async run(
    state: BrowserAgentState,
    options: {
      approvedAction?: BrowserActionCall;
      takeoverCompleted?: boolean;
      deniedReason?: string;
      getApprovalPolicy: () => string;
      signal?: AbortSignal;
    },
  ): Promise<BrowserAgentStepResult> {
    if (options.approvedAction) {
      const execMsg = await this.execAction(state, options.approvedAction);
      state.messages.push({ role: 'user', content: `承認されたブラウザ操作の結果:\n${execMsg}` });
    } else if (options.takeoverCompleted) {
      const snap = await state.session.inspectPage().catch(() => null);
      state.messages.push({
        role: 'user',
        content: `ユーザーがPCブラウザ上でログイン／認証操作を完了しました。現在のページ状態を確認して作業を続けてください。\n${snap ? JSON.stringify(snap) : ''}`,
      });
    } else if (options.deniedReason) {
      state.messages.push({
        role: 'user',
        content: `ユーザーが操作を見送りました: ${options.deniedReason}。現在の状況を踏まえて簡潔に完了報告してください。`,
      });
    }

    const systemPrompt = await this.buildSystemPrompt(options.getApprovalPolicy());

    while (state.stepsUsed < MAX_BROWSER_STEPS) {
      if (options.signal?.aborted) {
        return {
          status: 'completed',
          summary: 'ブラウザ操作を中止しました。',
          screenshotsBase64: state.screenshotsBase64,
        };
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
          summary: res.text.trim().slice(0, 1200) || 'ブラウザでの確認を完了しました。',
          screenshotsBase64: state.screenshotsBase64,
        };
      }

      if (parsed.status === 'completed') {
        const summary =
          typeof parsed.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : 'ブラウザでの操作を完了しました。';
        return { status: 'completed', summary, screenshotsBase64: state.screenshotsBase64 };
      }

      if (parsed.status === 'takeover') {
        state.messages.push({ role: 'assistant', content: JSON.stringify(parsed) });
        // Bring the dedicated tab to the front so the user sees it immediately!
        await state.session.activateTab();
        return {
          status: 'needs_approval',
          kind: 'browser_takeover',
          title:
            typeof parsed.title === 'string' && parsed.title.trim()
              ? parsed.title.trim()
              : 'PCのブラウザでの操作をお願いします',
          description:
            typeof parsed.description === 'string' && parsed.description.trim()
              ? parsed.description.trim()
              : 'ログインや本人確認（2段階認証・画像確認など）をPCのブラウザ上で完了したら「完了したよ」を押してください。',
          severity: 'warning',
          confirmLabel: '完了したよ',
          cancelLabel: 'やめる',
          state,
        };
      }

      const rawAction = parsed.action;
      if (typeof rawAction !== 'string' || !VALID_ACTIONS.has(rawAction as BrowserActionName)) {
        return {
          status: 'completed',
          summary:
            typeof parsed.summary === 'string'
              ? parsed.summary
              : 'ブラウザでの確認を完了しました。',
          screenshotsBase64: state.screenshotsBase64,
        };
      }

      const actionCall: BrowserActionCall = {
        action: rawAction as BrowserActionName,
        args: isRecord(parsed.args) ? parsed.args : {},
      };
      state.messages.push({ role: 'assistant', content: JSON.stringify(parsed) });

      // Approval gate for external-effect browser interactions (submit/purchase/post)
      const isExternalEffect =
        actionCall.action === 'click' && actionCall.args.externalEffect === true;
      const risk = isExternalEffect
        ? 'destructive_or_external'
        : actionCall.action === 'type'
          ? 'write_local'
          : 'read_safe';

      if (risk !== 'read_safe') {
        const evalRes = this.policy.evaluate({ risk });
        if (evalRes.decision === 'confirm') {
          return {
            status: 'needs_approval',
            kind: 'browser_approval',
            title:
              typeof parsed.approvalTitle === 'string' && parsed.approvalTitle.trim()
                ? parsed.approvalTitle.trim()
                : 'ブラウザ操作の確認',
            description:
              typeof parsed.approvalDescription === 'string' && parsed.approvalDescription.trim()
                ? parsed.approvalDescription.trim()
                : '送信・確定などの操作を実行する前に確認させてください。よろしいですか？',
            severity: isExternalEffect ? 'danger' : 'warning',
            confirmLabel: '実行する',
            cancelLabel: 'やめる',
            pendingAction: actionCall,
            state,
          };
        }
      }

      const execMsg = await this.execAction(state, actionCall);
      state.messages.push({ role: 'user', content: `操作結果:\n${execMsg}` });
    }

    return {
      status: 'completed',
      summary: '操作ステップの上限に達したため、ここで一度区切りました。',
      screenshotsBase64: state.screenshotsBase64,
    };
  }

  private async execAction(state: BrowserAgentState, call: BrowserActionCall): Promise<string> {
    try {
      switch (call.action) {
        case 'navigate': {
          const url = typeof call.args.url === 'string' ? call.args.url : '';
          if (!url) return 'Error: url is required.';
          await state.session.navigate(url);
          const snap = await state.session.inspectPage();
          return `Navigated to ${snap.url} (${snap.title})`;
        }
        case 'inspect_page': {
          const snap = await state.session.inspectPage();
          return JSON.stringify(snap).slice(0, 5000);
        }
        case 'click': {
          const selector = typeof call.args.selector === 'string' ? call.args.selector : '';
          if (!selector) return 'Error: selector is required.';
          const ok = await state.session.click(selector);
          await state.session.wait(400);
          return ok ? `Clicked ${selector}` : `Element not found: ${selector}`;
        }
        case 'type': {
          const selector = typeof call.args.selector === 'string' ? call.args.selector : '';
          const text = typeof call.args.text === 'string' ? call.args.text : '';
          if (!selector) return 'Error: selector is required.';
          const ok = await state.session.type(selector, text);
          return ok ? `Typed into ${selector}` : `Element not found: ${selector}`;
        }
        case 'scroll': {
          const deltaY = Number(call.args.deltaY ?? 600);
          await state.session.scroll(deltaY);
          return `Scrolled by ${deltaY}px`;
        }
        case 'wait': {
          const ms = Number(call.args.ms ?? 1000);
          await state.session.wait(ms);
          return `Waited ${ms}ms`;
        }
        case 'screenshot': {
          const b64 = await state.session.screenshotBase64();
          if (b64) {
            state.screenshotsBase64.push(b64);
            return 'Screenshot captured.';
          }
          return 'Screenshot returned empty data.';
        }
      }
    } catch (err) {
      return `Error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}
