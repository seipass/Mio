import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  CheckCircle2,
  XCircle,
  Send,
  ExternalLink,
  Download,
  FileText,
  LayoutGrid,
  ShieldAlert,
  ArrowUpRight,
  Globe,
  Monitor,
  ShieldCheck,
} from 'lucide-react';
import type {
  AttachmentBlock,
  ChoiceBlock,
  ConfirmBlock,
  FormBlock,
  JsonValue,
  MarkdownBlock,
  MessageId,
  RichBlock,
  SpaceCardBlock,
  SpaceId,
  UserReplyPayload,
} from '@mio/shared';
import { formatBytes, isEmojiLike } from '../lib/format';

interface RichBlocksProps {
  messageId: MessageId;
  blocks: RichBlock[];
  isUser?: boolean;
  onReply: (reply: UserReplyPayload) => Promise<void> | void;
  onOpenSpace: (spaceId: SpaceId) => void;
}

export const RichBlocks: React.FC<RichBlocksProps> = ({
  messageId,
  blocks,
  isUser = false,
  onReply,
  onOpenSpace,
}) => {
  return (
    <div className="flex flex-col gap-3">
      {blocks.map((block) => {
        switch (block.type) {
          case 'markdown':
            return <MarkdownBlockView key={block.id} block={block} isUser={isUser} />;
          case 'choice':
            return (
              <ChoiceBlockView
                key={block.id}
                messageId={messageId}
                block={block}
                onReply={onReply}
              />
            );
          case 'confirm':
            return (
              <ConfirmBlockView
                key={block.id}
                messageId={messageId}
                block={block}
                onReply={onReply}
              />
            );
          case 'form':
            return (
              <FormBlockView
                key={block.id}
                messageId={messageId}
                block={block}
                onReply={onReply}
              />
            );
          case 'space_card':
            return (
              <SpaceCardBlockView
                key={block.id}
                block={block}
                onOpenSpace={onOpenSpace}
              />
            );
          case 'attachment':
            return <AttachmentBlockView key={block.id} block={block} isUser={isUser} />;
          default:
            return null;
        }
      })}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

const MarkdownBlockView: React.FC<{ block: MarkdownBlock; isUser: boolean }> = ({
  block,
  isUser,
}) => {
  if (!block.content) return null;
  return (
    <div className={`mio-markdown ${isUser ? 'mio-markdown-user' : ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children, ...props }) => (
            <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
              {children}
            </a>
          ),
        }}
      >
        {block.content}
      </ReactMarkdown>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Choice (single / multi + optional free-text)
// ---------------------------------------------------------------------------

const ChoiceBlockView: React.FC<{
  messageId: MessageId;
  block: ChoiceBlock;
  onReply: (reply: UserReplyPayload) => Promise<void> | void;
}> = ({ messageId, block, onReply }) => {
  const [selectedIds, setSelectedIds] = useState<string[]>(block.selectedOptionIds ?? []);
  const [freeText, setFreeText] = useState<string>(block.freeText ?? '');
  const [submitting, setSubmitting] = useState(false);

  const isSubmitted = Boolean(block.submitted);

  const submitChoice = async (optionIds: string[], textValue: string) => {
    if (isSubmitted || submitting) return;
    const trimmed = textValue.trim();
    if (optionIds.length === 0 && !trimmed) return;
    setSubmitting(true);
    try {
      await onReply({
        kind: 'choice',
        messageId,
        blockId: block.id,
        questionId: block.questionId,
        selectedOptionIds: optionIds,
        freeText: trimmed || undefined,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleOption = (optionId: string) => {
    if (isSubmitted || submitting) return;
    if (block.mode === 'single') {
      setSelectedIds([optionId]);
      void submitChoice([optionId], '');
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId]
    );
  };

  const activeSelectedIds = isSubmitted ? block.selectedOptionIds ?? [] : selectedIds;

  return (
    <div className="rounded-[12px] border border-[var(--mio-border)] bg-[var(--mio-surface)] p-4">
      {block.prompt && (
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-[15px] font-medium text-[var(--mio-text)]">{block.prompt}</p>
          {isSubmitted && (
            <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-[var(--mio-success)]">
              <Check className="h-3.5 w-3.5" />
              回答済み
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {block.options.map((opt) => {
          const isSelected = activeSelectedIds.includes(opt.id);
          return (
            <button
              key={opt.id}
              type="button"
              disabled={isSubmitted || submitting}
              onClick={() => handleToggleOption(opt.id)}
              className={`mio-press inline-flex flex-col items-start rounded-[10px] border px-3.5 py-2 text-left ${
                isSelected
                  ? 'border-[var(--mio-ink)] bg-[var(--mio-surface-muted)] text-[var(--mio-text)]'
                  : 'border-[var(--mio-border)] bg-[var(--mio-surface)] text-[var(--mio-text)] hover:border-[var(--mio-border-strong)] hover:bg-[var(--mio-bg)]'
              } ${isSubmitted && !isSelected ? 'opacity-50' : ''}`}
            >
              <div className="flex items-center gap-2">
                {opt.icon && isEmojiLike(opt.icon) && (
                  <span className="text-[15px] leading-none">{opt.icon}</span>
                )}
                <span className="text-[13px] font-medium">{opt.label}</span>
                {isSelected && (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[var(--mio-accent)]" />
                )}
              </div>
              {opt.description && (
                <span className="mt-0.5 text-[13px] text-[var(--mio-text-muted)]">
                  {opt.description}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {!isSubmitted && (block.allowFreeText || block.mode === 'multi') && (
        <div className="mt-3 flex items-center gap-2">
          {block.allowFreeText && (
            <input
              type="text"
              value={freeText}
              disabled={submitting}
              onChange={(e) => setFreeText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submitChoice(selectedIds, freeText);
                }
              }}
              placeholder={block.freeTextPlaceholder ?? 'その他・自由に入力…'}
              className="flex-1 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          )}
          <button
            type="button"
            disabled={submitting || (selectedIds.length === 0 && !freeText.trim())}
            onClick={() => void submitChoice(selectedIds, freeText)}
            className="mio-press inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-3.5 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            送信
          </button>
        </div>
      )}

      {isSubmitted && block.freeText && (
        <div className="mt-2.5 rounded-[10px] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text-secondary)]">
          回答: {block.freeText}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Confirm (approval card — clean direct heading, zero eyebrow kickers)
// ---------------------------------------------------------------------------

const ConfirmBlockView: React.FC<{
  messageId: MessageId;
  block: ConfirmBlock;
  onReply: (reply: UserReplyPayload) => Promise<void> | void;
}> = ({ messageId, block, onReply }) => {
  const [submitting, setSubmitting] = useState(false);

  const kind = block.kind ?? 'general';
  const confirmLabel =
    block.confirmLabel || (kind === 'browser_takeover' ? '完了したよ' : '実行する');
  const cancelLabel =
    block.cancelLabel || (kind === 'browser_takeover' ? 'やめる' : 'キャンセル');

  const decide = async (decision: 'approved' | 'cancelled') => {
    if (block.decision || submitting) return;
    setSubmitting(true);
    try {
      await onReply({
        kind: 'confirm',
        messageId,
        blockId: block.id,
        approvalId: block.approvalId,
        decision,
        ...(block.kind ? { confirmKind: block.kind } : {}),
        ...(block.metadata ? { metadata: block.metadata } : {}),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const isTakeover = kind === 'browser_takeover';
  const isPcApproval = kind === 'pc_approval';
  const isBrowserApproval = kind === 'browser_approval';

  const severityBorder =
    block.severity === 'danger'
      ? 'border-[var(--mio-danger)]/40'
      : isTakeover || isBrowserApproval
        ? 'border-[var(--mio-border-strong)]'
        : isPcApproval || block.severity === 'warning'
          ? 'border-[var(--mio-warning)]/40'
          : 'border-[var(--mio-border)]';

  const iconClass =
    block.severity === 'danger'
      ? 'text-[var(--mio-danger)]'
      : isPcApproval || block.severity === 'warning'
        ? 'text-[var(--mio-warning)]'
        : 'text-[var(--mio-accent)]';

  const Icon = isTakeover
    ? Monitor
    : isPcApproval
      ? ShieldCheck
      : isBrowserApproval
        ? Globe
        : ShieldAlert;

  return (
    <div className={`rounded-[12px] border ${severityBorder} bg-[var(--mio-bg)] p-4`}>
      <div className="flex items-start gap-3">
        <div className={`mt-0.5 shrink-0 ${iconClass}`}>
          <Icon className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <h4 className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--mio-text)]">
            {block.title}
          </h4>
          <p className="mt-1 text-[13px] leading-relaxed whitespace-pre-wrap text-[var(--mio-text-secondary)]">
            {block.description}
          </p>
          {isTakeover && !block.decision && (
            <p className="mt-2.5 border-t border-[var(--mio-border)] pt-2.5 text-[13px] leading-relaxed text-[var(--mio-text-secondary)]">
              PCのブラウザタブで認証や確認を完了したら、「{confirmLabel}」を押してください。
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {block.decision ? (
          <div
            className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${
              block.decision === 'approved'
                ? 'text-[var(--mio-success)]'
                : 'text-[var(--mio-text-muted)]'
            }`}
          >
            {block.decision === 'approved' ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                {confirmLabel}（{isTakeover ? '再開済み' : '承認済み'}）
              </>
            ) : (
              <>
                <XCircle className="h-3.5 w-3.5" />
                {cancelLabel}（中止済み）
              </>
            )}
          </div>
        ) : (
          <>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void decide('cancelled')}
              className="mio-press rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3.5 py-2 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)] disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void decide('approved')}
              className={
                block.severity === 'danger'
                  ? 'mio-press rounded-[10px] bg-[var(--mio-danger)] px-4 py-2 text-[13px] font-medium text-white hover:opacity-90 disabled:opacity-50'
                  : 'mio-press rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-50'
              }
            >
              {confirmLabel}
            </button>
          </>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Inline Form
// ---------------------------------------------------------------------------

const FormBlockView: React.FC<{
  messageId: MessageId;
  block: FormBlock;
  onReply: (reply: UserReplyPayload) => Promise<void> | void;
}> = ({ messageId, block, onReply }) => {
  const [values, setValues] = useState<Record<string, JsonValue>>(() => {
    if (block.submittedValues) return block.submittedValues;
    const init: Record<string, JsonValue> = {};
    for (const field of block.fields) {
      if (field.defaultValue !== undefined) {
        init[field.name] = field.defaultValue;
      } else if (field.type === 'toggle') {
        init[field.name] = false;
      } else {
        init[field.name] = '';
      }
    }
    return init;
  });
  const [submitting, setSubmitting] = useState(false);

  const isSubmitted = Boolean(block.submitted);

  const updateValue = (name: string, val: JsonValue) => {
    setValues((prev) => ({ ...prev, [name]: val }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitted || submitting) return;
    setSubmitting(true);
    try {
      await onReply({
        kind: 'form',
        messageId,
        blockId: block.id,
        formId: block.formId,
        values,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="rounded-[12px] border border-[var(--mio-border)] bg-[var(--mio-surface)] p-4"
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          {block.title && (
            <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">{block.title}</h4>
          )}
          {block.description && (
            <p className="mt-0.5 text-[13px] text-[var(--mio-text-secondary)]">
              {block.description}
            </p>
          )}
        </div>
        {isSubmitted && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-[var(--mio-success)]">
            <Check className="h-3.5 w-3.5" />
            送信済み
          </span>
        )}
      </div>

      <div className="space-y-3">
        {block.fields.map((field) => {
          const val = isSubmitted ? block.submittedValues?.[field.name] : values[field.name];
          const fieldId = `${block.id}-${field.name}`;

          if (field.type === 'toggle') {
            const checked = Boolean(val);
            return (
              <div key={field.name} className="flex items-center justify-between gap-3 py-1">
                <div>
                  <label
                    htmlFor={fieldId}
                    className="text-[13px] font-medium text-[var(--mio-text)]"
                  >
                    {field.label}
                  </label>
                  {field.description && (
                    <p className="text-[13px] text-[var(--mio-text-muted)]">{field.description}</p>
                  )}
                </div>
                <button
                  id={fieldId}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  disabled={isSubmitted || submitting}
                  onClick={() => updateValue(field.name, !checked)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ease-[var(--mio-ease-out)] ${
                    checked ? 'bg-[var(--mio-accent)]' : 'bg-[var(--mio-border-strong)]'
                  } disabled:opacity-60`}
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-[var(--mio-surface)] shadow-[var(--mio-shadow-sm)] transition-transform duration-150 ease-[var(--mio-ease-out)] ${
                      checked ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            );
          }

          return (
            <div key={field.name}>
              <label
                htmlFor={fieldId}
                className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]"
              >
                {field.label}
                {field.required && <span className="ml-1 text-[var(--mio-danger)]">*</span>}
              </label>

              {field.type === 'textarea' ? (
                <textarea
                  id={fieldId}
                  rows={3}
                  required={field.required}
                  disabled={isSubmitted || submitting}
                  value={String(val ?? '')}
                  onChange={(e) => updateValue(field.name, e.target.value)}
                  placeholder={field.placeholder}
                  className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)] disabled:opacity-65"
                />
              ) : field.type === 'select' ? (
                <select
                  id={fieldId}
                  required={field.required}
                  disabled={isSubmitted || submitting}
                  value={String(val ?? '')}
                  onChange={(e) => updateValue(field.name, e.target.value)}
                  className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)] disabled:opacity-65"
                >
                  <option value="">選択してください</option>
                  {(field.options ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id={fieldId}
                  type={
                    field.type === 'number'
                      ? 'number'
                      : field.type === 'date'
                        ? 'date'
                        : field.type === 'time'
                          ? 'time'
                          : 'text'
                  }
                  required={field.required}
                  disabled={isSubmitted || submitting}
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  value={val === null || val === undefined ? '' : String(val)}
                  onChange={(e) =>
                    updateValue(
                      field.name,
                      field.type === 'number'
                        ? e.target.value === ''
                          ? ''
                          : Number(e.target.value)
                        : e.target.value
                    )
                  }
                  placeholder={field.placeholder}
                  className="mio-num w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)] disabled:opacity-65"
                />
              )}

              {field.description && (
                <p className="mt-1 text-[13px] text-[var(--mio-text-muted)]">
                  {field.description}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {!isSubmitted && (
        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-55"
          >
            <Send className="h-3.5 w-3.5" />
            {block.submitLabel ?? '送信する'}
          </button>
        </div>
      )}
    </form>
  );
};

// ---------------------------------------------------------------------------
// Space Link Card
// ---------------------------------------------------------------------------

const SpaceCardBlockView: React.FC<{
  block: SpaceCardBlock;
  onOpenSpace: (spaceId: SpaceId) => void;
}> = ({ block, onOpenSpace }) => {
  return (
    <div className="flex items-center gap-3.5 rounded-[12px] border border-[var(--mio-border)] bg-[var(--mio-bg)] p-4 transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] hover:border-[var(--mio-border-strong)]">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] text-[20px] text-[var(--mio-text-secondary)]">
        {isEmojiLike(block.icon) ? (
          <span>{block.icon}</span>
        ) : (
          <LayoutGrid className="h-4.5 w-4.5 text-[var(--mio-accent)]" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h4 className="truncate text-[15px] font-semibold text-[var(--mio-text)]">
            {block.title}
          </h4>
          {block.statusLabel && (
            <span className="shrink-0 text-[12px] font-medium text-[var(--mio-accent)]">
              {block.statusLabel}
            </span>
          )}
        </div>
        <p className="mt-0.5 line-clamp-2 text-[13px] text-[var(--mio-text-secondary)]">
          {block.description}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onOpenSpace(block.spaceId)}
        className="mio-press inline-flex shrink-0 items-center gap-1 rounded-[10px] bg-[var(--mio-ink)] px-3.5 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)]"
      >
        {block.actionLabel ?? '開く'}
        <ArrowUpRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Attachment (image preview / downloadable file chip)
// ---------------------------------------------------------------------------

const AttachmentBlockView: React.FC<{ block: AttachmentBlock; isUser: boolean }> = ({
  block,
  isUser,
}) => {
  if (block.kind === 'image') {
    return (
      <figure className="overflow-hidden rounded-[12px] border border-[var(--mio-border)] bg-[var(--mio-surface)]">
        <a
          href={block.url}
          target="_blank"
          rel="noopener noreferrer"
          className="group relative block"
        >
          <img
            src={block.thumbnailUrl ?? block.url}
            alt={block.caption ?? block.name}
            loading="lazy"
            className="max-h-72 w-full object-cover"
          />
          <span className="absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-[6px] bg-black/60 px-2 py-1 text-[12px] font-medium text-white opacity-0 backdrop-blur-sm transition-opacity duration-150 ease-[var(--mio-ease-out)] group-hover:opacity-100">
            <ExternalLink className="h-3 w-3" />
            拡大
          </span>
        </a>
        {block.caption && (
          <figcaption className="px-3 py-2 text-[13px] text-[var(--mio-text-secondary)]">
            {block.caption}
          </figcaption>
        )}
      </figure>
    );
  }

  return (
    <a
      href={block.url}
      download={block.name}
      className={`mio-press flex items-center gap-3 rounded-[10px] border px-3.5 py-2.5 ${
        isUser
          ? 'border-[var(--mio-border)] bg-[var(--mio-surface)] text-[var(--mio-text)] hover:border-[var(--mio-border-strong)]'
          : 'border-[var(--mio-border)] bg-[var(--mio-bg)] text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)]'
      }`}
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] text-[var(--mio-accent)]">
        <FileText className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium">{block.name}</div>
        <div className="mio-num text-[12px] text-[var(--mio-text-muted)]">
          {formatBytes(block.sizeBytes)}
        </div>
      </div>
      <Download className="h-4 w-4 shrink-0 text-[var(--mio-text-muted)]" />
    </a>
  );
};
