import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  Paperclip,
  X,
  FileText,
  Loader2,
  Menu,
  ArrowUpRight,
} from 'lucide-react';
import type {
  ActiveTaskStatus,
  AttachmentBlock,
  ChatMessage,
  RichBlock,
  SpaceId,
  TaskId,
  Thread,
  UserReplyPayload,
} from '@mio/shared';
import { RichBlocks } from './RichBlocks';
import { MioLogo } from './MioLogo';
import { TaskStatusPill } from './TaskStatusPill';
import { formatClockTime, formatBytes } from '../lib/format';

interface ChatViewProps {
  thread: Thread | null;
  messages: ChatMessage[];
  loading: boolean;
  tasks: ActiveTaskStatus[];
  compact?: boolean;
  onSendMessage: (payload: {
    text?: string;
    attachmentIds?: string[];
    reply?: UserReplyPayload;
  }) => Promise<void>;
  onUploadFile: (file: File) => Promise<AttachmentBlock>;
  onOpenSpace: (spaceId: SpaceId) => void;
  onCancelTask: (taskId: TaskId) => void;
  onOpenMobileMenu?: () => void;
  headerRight?: React.ReactNode;
}

const STARTER_PROMPTS = [
  {
    label: 'シンプルな家計簿スペースを作る',
    text: 'シンプルな家計簿スペースを作ってほしいです。',
  },
  {
    label: '毎日の習慣トラッカーを用意する',
    text: '毎日の習慣を記録できるトラッカーのスペースを作って。',
  },
  {
    label: '英語の単語帳スペースを作る',
    text: '英語の単語帳スペースを作ってほしいな。',
  },
  {
    label: '今日やるべきことを整理する',
    text: '今日やるべきことを一緒に整理してもらえる？',
  },
];

function getRenderableBlocks(message: ChatMessage): RichBlock[] {
  if (message.blocks && message.blocks.length > 0) {
    return message.blocks;
  }
  if (message.content) {
    return [
      {
        id: `${message.id}-md`,
        type: 'markdown',
        content: message.content,
      },
    ];
  }
  return [];
}

export const ChatView: React.FC<ChatViewProps> = ({
  thread,
  messages,
  loading,
  tasks,
  compact = false,
  onSendMessage,
  onUploadFile,
  onOpenSpace,
  onCancelTask,
  onOpenMobileMenu,
  headerRight,
}) => {
  const [text, setText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<AttachmentBlock[]>([]);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [sending, setSending] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isNearBottomRef = useRef(true);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  };

  useEffect(() => {
    isNearBottomRef.current = true;
    scrollToBottom('auto');
  }, [thread?.id]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollToBottom('auto');
    }
  }, [messages]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distance < 140;
  };

  const adjustTextareaHeight = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  useEffect(() => {
    adjustTextareaHeight();
  }, [text]);

  const submitMessage = async (overrideText?: string) => {
    const finalText = (overrideText ?? text).trim();
    const attachmentIds = pendingAttachments.map((a) => a.attachmentId);
    if (!finalText && attachmentIds.length === 0) return;
    if (sending || uploadingCount > 0) return;

    setSending(true);
    const savedText = finalText;
    const savedAttachments = pendingAttachments;
    if (overrideText === undefined) setText('');
    setPendingAttachments([]);
    isNearBottomRef.current = true;

    try {
      await onSendMessage({
        text: savedText || undefined,
        attachmentIds: attachmentIds.length > 0 ? attachmentIds : undefined,
      });
    } catch {
      if (overrideText === undefined) setText(savedText);
      setPendingAttachments(savedAttachments);
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setUploadingCount((c) => c + list.length);
    for (const file of list) {
      try {
        const res = await onUploadFile(file);
        setPendingAttachments((prev) => [...prev, res]);
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleReply = async (reply: UserReplyPayload) => {
    isNearBottomRef.current = true;
    await onSendMessage({ reply });
  };

  const threadTitle =
    thread?.kind === 'main' ? 'Mio' : thread?.title ?? 'チャット';
  const threadSubtitle =
    thread?.kind === 'main'
      ? 'Main Chat'
      : thread?.spaceId
        ? 'スペース専用チャット'
        : 'サイドチャット';

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-[var(--mio-surface)]">
      {/* Header */}
      <header
        className={`pt-safe flex shrink-0 items-center justify-between gap-3 border-b border-[var(--mio-border)] bg-[var(--mio-surface)] ${
          compact ? 'h-13 px-3.5' : 'h-14 px-4 sm:px-6'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="mio-press rounded-[10px] p-2 text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)] lg:hidden"
              aria-label="メニューを開く"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-[var(--mio-text)]">
              {threadTitle}
            </h2>
            {!compact && (
              <p className="truncate text-[13px] text-[var(--mio-text-muted)]">
                {threadSubtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!compact && <TaskStatusPill tasks={tasks} onCancel={onCancelTask} />}
          {headerRight}
        </div>
      </header>

      {/* Messages Timeline */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`mio-scroll min-h-0 flex-1 overflow-y-auto ${
          compact ? 'px-3.5 py-4' : 'px-4 py-6 sm:px-8'
        }`}
      >
        <div className={`mx-auto flex w-full flex-col gap-6 ${compact ? 'max-w-full' : 'max-w-[720px]'}`}>
          {loading ? (
            <div className="flex items-center justify-center py-20 text-[var(--mio-text-muted)]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--mio-accent)]" />
              <span className="text-[15px]">読み込み中…</span>
            </div>
          ) : messages.length === 0 ? (
            <div className={`flex flex-col ${compact ? 'items-center py-12 text-center' : 'py-16 sm:py-24'}`}>
              <div className={compact ? '' : 'mx-auto w-full max-w-[540px]'}>
                <MioLogo size={compact ? 36 : 40} />
                <h3
                  className={`mt-5 font-semibold tracking-[-0.03em] leading-tight text-[var(--mio-text)] ${
                    compact ? 'text-[18px]' : 'text-[24px]'
                  }`}
                >
                  {thread?.kind === 'main'
                    ? '今日は何を進めましょうか？'
                    : thread?.spaceId
                      ? 'このスペースについて何でもどうぞ'
                      : '新しいサイドチャット'}
                </h3>
                <p className="mt-2 text-[15px] leading-relaxed text-[var(--mio-text-secondary)]">
                  {thread?.spaceId
                    ? 'レイアウトや機能の調整、データの集計まで会話で進められます。'
                    : '調べものから専用スペースの作成まで、気軽に話しかけてください。'}
                </p>

                {!compact && (
                  <div className="mt-9 border-t border-[var(--mio-border)]">
                    {STARTER_PROMPTS.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => void submitMessage(item.text)}
                        className="group flex w-full items-center justify-between gap-4 border-b border-[var(--mio-border)] py-3.5 text-left text-[15px] text-[var(--mio-text)] transition-colors duration-150 ease-[var(--mio-ease-out)] hover:text-[var(--mio-accent)]"
                      >
                        <span>{item.label}</span>
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-[var(--mio-text-muted)] transition-[transform,color] duration-150 ease-[var(--mio-ease-out)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--mio-accent)]" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              const isSystem = msg.role === 'system';
              const blocks = getRenderableBlocks(msg);
              const isStreamingEmpty = msg.status === 'streaming' && blocks.length === 0;

              if (isSystem) {
                return (
                  <div key={msg.id} className="flex justify-center">
                    <div className="max-w-lg rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3.5 py-1.5 text-[13px] text-[var(--mio-text-muted)]">
                      {msg.content}
                    </div>
                  </div>
                );
              }

              if (isUser) {
                return (
                  <div key={msg.id} className="animate-mio-fade flex flex-col items-end gap-1.5">
                    <div className="max-w-[85%] rounded-[14px] rounded-br-[4px] bg-[var(--mio-surface-muted)] px-4 py-2.5 text-[var(--mio-text)] sm:max-w-[75%]">
                      {blocks.length > 0 ? (
                        <RichBlocks
                          messageId={msg.id}
                          blocks={blocks}
                          isUser
                          onReply={handleReply}
                          onOpenSpace={onOpenSpace}
                        />
                      ) : (
                        <p className="text-[15px] leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                      )}
                    </div>
                    <span className="mio-num px-1 text-[13px] text-[var(--mio-text-muted)]">
                      {formatClockTime(msg.createdAt)}
                    </span>
                  </div>
                );
              }

              // Assistant message — clean editorial prose directly on gallery-paper canvas
              return (
                <div key={msg.id} className="animate-mio-fade flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    <MioLogo size={24} />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    {isStreamingEmpty ? (
                      <div className="inline-flex items-center gap-1.5 py-2">
                        <span className="mio-dot-1 h-1.5 w-1.5 rounded-full bg-[var(--mio-text-muted)]" />
                        <span className="mio-dot-2 h-1.5 w-1.5 rounded-full bg-[var(--mio-text-muted)]" />
                        <span className="mio-dot-3 h-1.5 w-1.5 rounded-full bg-[var(--mio-text-muted)]" />
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <RichBlocks
                          messageId={msg.id}
                          blocks={blocks}
                          onReply={handleReply}
                          onOpenSpace={onOpenSpace}
                        />
                        {msg.status === 'streaming' && (
                          <span className="inline-block h-3.5 w-1.5 animate-pulse rounded-[2px] bg-[var(--mio-accent)] align-middle" />
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-2.5 text-[13px] text-[var(--mio-text-muted)]">
                      <span className="mio-num">{formatClockTime(msg.createdAt)}</span>
                      {msg.status === 'error' && (
                        <span className="text-[var(--mio-danger)]">送信エラー</span>
                      )}
                      {msg.status === 'cancelled' && <span>中止されました</span>}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Composer (ALWAYS unlocked during background tasks!) */}
      <div
        className={`shrink-0 bg-[var(--mio-surface)] ${
          compact ? 'px-3 pt-2 pb-3' : 'px-4 pt-2 pb-4 sm:px-8 sm:pb-6'
        }`}
      >
        <div className={`mx-auto w-full ${compact ? 'max-w-full' : 'max-w-[720px]'}`}>
          {/* Pending attachment previews */}
          {(pendingAttachments.length > 0 || uploadingCount > 0) && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {pendingAttachments.map((att) => (
                <div
                  key={att.attachmentId}
                  className="flex items-center gap-2 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] py-1.5 pr-1.5 pl-2.5 text-[13px] text-[var(--mio-text)]"
                >
                  {att.kind === 'image' ? (
                    <img
                      src={att.thumbnailUrl ?? att.url}
                      alt={att.name}
                      className="h-7 w-7 rounded-[6px] object-cover"
                    />
                  ) : (
                    <FileText className="h-4 w-4 text-[var(--mio-accent)]" />
                  )}
                  <div className="max-w-[160px]">
                    <div className="truncate font-medium">{att.name}</div>
                    <div className="mio-num text-[12px] text-[var(--mio-text-muted)]">
                      {formatBytes(att.sizeBytes)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAttachments((prev) =>
                        prev.filter((item) => item.attachmentId !== att.attachmentId)
                      )
                    }
                    className="mio-press rounded-[6px] p-1 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
                    aria-label="添付を削除"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {uploadingCount > 0 && (
                <div className="flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text-muted)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--mio-accent)]" />
                  アップロード中…
                </div>
              )}
            </div>
          )}

          {/* Crisp hairline input surface */}
          <div className="flex items-end gap-1.5 rounded-[14px] border border-[var(--mio-border)] bg-[var(--mio-bg)] p-1.5 transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus-within:border-[var(--mio-border-strong)] focus-within:bg-[var(--mio-surface)]">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => void handleFilesSelected(e.target.files)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mio-press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
              title="画像・ファイルを添付"
              aria-label="画像・ファイルを添付"
            >
              <Paperclip className="h-4.5 w-4.5" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submitMessage();
                }
              }}
              placeholder={
                thread?.spaceId
                  ? 'このスペースへの修正や相談を入力…'
                  : 'Mioにメッセージを送る…'
              }
              className="mio-scroll max-h-40 min-h-[36px] flex-1 resize-none bg-transparent py-2 text-[15px] leading-snug text-[var(--mio-text)] outline-none placeholder:text-[var(--mio-text-muted)]"
            />

            <button
              type="button"
              disabled={
                sending ||
                uploadingCount > 0 ||
                (!text.trim() && pendingAttachments.length === 0)
              }
              onClick={() => void submitMessage()}
              className="mio-press flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--mio-ink)] text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:bg-[var(--mio-surface-muted)] disabled:text-[var(--mio-text-muted)]"
              aria-label="送信"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
