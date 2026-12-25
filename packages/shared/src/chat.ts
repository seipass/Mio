/**
 * Threads, chat messages, structured rich UI blocks, replies, and subtle async task status.
 *
 * Visibility rule (SPEC 3.5):
 * Normal chat messages and ActiveTaskStatus MUST NEVER expose tool calls,
 * raw JSON outputs, shell logs, or subagent IDs/internals.
 */

import type {
  ApprovalId,
  AttachmentId,
  ISOTimestamp,
  JsonValue,
  MessageId,
  SpaceId,
  TaskId,
  ThreadId,
} from './common.js';

// ---------------------------------------------------------------------------
// Threads
// ---------------------------------------------------------------------------

export type ThreadKind = 'main' | 'side';

export interface Thread {
  id: ThreadId;
  kind: ThreadKind;
  title: string;
  /** Optional linked Space when this side chat focuses on a specific Space. */
  spaceId?: SpaceId;
  /** Short preview of the latest message for sidebar lists. */
  lastMessagePreview?: string;
  unreadCount: number;
  archived: boolean;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface CreateThreadRequest {
  title: string;
  spaceId?: SpaceId;
}

export interface UpdateThreadRequest {
  title?: string;
  archived?: boolean;
}

// ---------------------------------------------------------------------------
// Rich Output Blocks (SPEC 3.4)
// ---------------------------------------------------------------------------

export interface MarkdownBlock {
  id: string;
  type: 'markdown';
  content: string;
}

export interface ChoiceOption {
  id: string;
  label: string;
  description?: string;
  /** Optional emoji or icon key. */
  icon?: string;
}

export interface ChoiceBlock {
  id: string;
  type: 'choice';
  /** Short prompt displayed above the options. */
  prompt?: string;
  mode: 'single' | 'multi';
  options: ChoiceOption[];
  /** Always defaults to true so the user can type a custom reply instead. */
  allowFreeText: boolean;
  freeTextPlaceholder?: string;
  /** Optional correlation id to route the user's answer back to a pending question. */
  questionId?: string;
  /** Set once the user has answered this choice block. */
  submitted?: boolean;
  selectedOptionIds?: string[];
  freeText?: string;
}

export type ConfirmDecision = 'approved' | 'cancelled';

export type ConfirmKind =
  | 'pc_approval'
  | 'browser_approval'
  | 'browser_takeover'
  | 'general';

export const CONFIRM_KINDS: readonly ConfirmKind[] = [
  'pc_approval',
  'browser_approval',
  'browser_takeover',
  'general',
] as const;

export interface ConfirmBlock {
  id: string;
  type: 'confirm';
  approvalId: ApprovalId;
  /** Optional category guiding visual styling and harness routing without leaking tool calls. */
  kind?: ConfirmKind;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  /** Visual emphasis for destructive/irreversible actions. */
  severity?: 'default' | 'warning' | 'danger';
  /** Optional non-technical structured context (e.g. target domain/path label). */
  metadata?: Record<string, JsonValue>;
  /** Current resolution state if already decided. */
  decision?: ConfirmDecision;
  decidedAt?: ISOTimestamp;
}

export type FormFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'time'
  | 'select'
  | 'toggle';

export interface FormFieldOption {
  value: string;
  label: string;
}

export interface FormField {
  name: string;
  label: string;
  type: FormFieldType;
  placeholder?: string;
  required?: boolean;
  defaultValue?: string | number | boolean;
  description?: string;
  options?: FormFieldOption[];
  min?: number;
  max?: number;
  step?: number;
}

export interface FormBlock {
  id: string;
  type: 'form';
  formId: string;
  title?: string;
  description?: string;
  fields: FormField[];
  submitLabel?: string;
  /** Set once the user submits this form. */
  submitted?: boolean;
  submittedValues?: Record<string, JsonValue>;
}

export interface SpaceCardBlock {
  id: string;
  type: 'space_card';
  spaceId: SpaceId;
  title: string;
  description: string;
  icon: string;
  /** Optional subtle label such as "作成完了" or "更新済み". */
  statusLabel?: string;
  accentColor?: string;
  actionLabel?: string;
}

export type AttachmentKind = 'image' | 'file';

export interface AttachmentBlock {
  id: string;
  type: 'attachment';
  attachmentId: AttachmentId;
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** Authenticated URL to fetch/preview the file. */
  url: string;
  /** Optional thumbnail URL for images. */
  thumbnailUrl?: string;
  width?: number;
  height?: number;
  caption?: string;
}

export type RichBlock =
  | MarkdownBlock
  | ChoiceBlock
  | ConfirmBlock
  | FormBlock
  | SpaceCardBlock
  | AttachmentBlock;

export type RichBlockType = RichBlock['type'];

// ---------------------------------------------------------------------------
// Messages & User Replies
// ---------------------------------------------------------------------------

export type MessageRole = 'user' | 'assistant' | 'system';
export type MessageStatus = 'streaming' | 'final' | 'error' | 'cancelled';

export interface MessageReplyRef {
  messageId: MessageId;
  blockId?: string;
}

export interface ChoiceReplyPayload {
  kind: 'choice';
  messageId: MessageId;
  blockId: string;
  questionId?: string;
  selectedOptionIds: string[];
  freeText?: string;
}

export interface ConfirmReplyPayload {
  kind: 'confirm';
  messageId: MessageId;
  blockId: string;
  approvalId: ApprovalId;
  decision: ConfirmDecision;
  /** Optional category echoed from ConfirmBlock for approval/takeover routing. */
  confirmKind?: ConfirmKind;
  metadata?: Record<string, JsonValue>;
}

export interface FormReplyPayload {
  kind: 'form';
  messageId: MessageId;
  blockId: string;
  formId: string;
  values: Record<string, JsonValue>;
}

export type UserReplyPayload =
  | ChoiceReplyPayload
  | ConfirmReplyPayload
  | FormReplyPayload;

export interface ChatMessage {
  id: MessageId;
  threadId: ThreadId;
  role: MessageRole;
  /** Plain/Markdown fallback summary (also used for search, previews, and model history). */
  content: string;
  /** Structured UI blocks rendered in order within the bubble. */
  blocks: RichBlock[];
  status: MessageStatus;
  /** Reference to an earlier message/block when this message answers a choice/confirm/form. */
  replyTo?: MessageReplyRef;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface SendMessageRequest {
  /** Optional client-generated idempotency key for optimistic UI reconciliation. */
  clientMessageId?: string;
  /** Free-text input from the user. May be empty when submitting only a structured reply or attachments. */
  text?: string;
  /** Previously uploaded attachment IDs to attach to this message. */
  attachmentIds?: AttachmentId[];
  /** Structured interaction payload (choice answer, confirm button, or form submit). */
  reply?: UserReplyPayload;
}

// ---------------------------------------------------------------------------
// Subtle Background Activity Indicator (SPEC 3.5)
// ---------------------------------------------------------------------------

export type ActiveTaskKind = 'space' | 'pc' | 'browser' | 'trigger';

export const ACTIVE_TASK_KINDS: readonly ActiveTaskKind[] = [
  'space',
  'pc',
  'browser',
  'trigger',
] as const;

export type ActiveTaskState =
  | 'running'
  | 'waiting_user'
  | 'cancelling'
  | 'completed'
  | 'cancelled'
  | 'failed';

/**
 * Shown discretely in the UI header/status bar (e.g. "家計簿を作成中… [中止]").
 * Intentionally excludes subagent IDs, tool names, or stack traces.
 */
export interface ActiveTaskStatus {
  id: TaskId;
  threadId: ThreadId;
  /** Optional task category for subtle UI icon selection (never exposes subagent IDs). */
  kind?: ActiveTaskKind;
  /** Natural-language Japanese label safe to show directly to the user. */
  label: string;
  cancellable: boolean;
  status: ActiveTaskState;
  /** Optional linked Space when creating/updating a Space. */
  spaceId?: SpaceId;
  startedAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}
