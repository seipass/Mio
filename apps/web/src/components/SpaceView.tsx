import React, { useEffect, useRef, useState } from 'react';
import {
  Pin,
  PinOff,
  History,
  Archive,
  ArchiveRestore,
  Trash2,
  RefreshCw,
  MessageSquareCode,
  LayoutGrid,
  Menu,
  Loader2,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import {
  API_ROUTES,
  type ActiveTaskStatus,
  type MioDesignTokens,
  type SpaceId,
  type SpaceRecord,
  type SpaceSnapshot,
  type TaskId,
} from '@mio/shared';
import { attachSpaceHostBridge, type SpaceHostBridgeController } from '../lib/spaceBridge';
import { formatDateTime, isEmojiLike } from '../lib/format';
import { TaskStatusPill } from './TaskStatusPill';

interface SpaceViewProps {
  space: SpaceRecord | null;
  loading: boolean;
  error: string | null;
  tokens: MioDesignTokens;
  tasks: ActiveTaskStatus[];
  snapshots: SpaceSnapshot[];
  snapshotsLoading: boolean;
  chatOpen: boolean;
  dataChangeVersion: {
    seq: number;
    spaceId: SpaceId;
    collection: string;
    action: 'insert' | 'update' | 'delete';
    itemId?: string;
  } | null;
  onTogglePin: (space: SpaceRecord) => void;
  onToggleArchive: (space: SpaceRecord) => void;
  onRequestDelete: (space: SpaceRecord) => void;
  onOpenSnapshots: (spaceId: SpaceId) => void;
  onRequestRollback: (space: SpaceRecord, snapshot: SpaceSnapshot) => void;
  onToggleChat: (target?: 'main' | 'side') => void;
  onCancelTask: (taskId: TaskId) => void;
  onOpenMobileMenu?: () => void;
}

export const SpaceView: React.FC<SpaceViewProps> = ({
  space,
  loading,
  error,
  tokens,
  tasks,
  snapshots,
  snapshotsLoading,
  chatOpen,
  dataChangeVersion,
  onTogglePin,
  onToggleArchive,
  onRequestDelete,
  onOpenSnapshots,
  onRequestRollback,
  onToggleChat,
  onCancelTask,
  onOpenMobileMenu,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeRef = useRef<SpaceHostBridgeController | null>(null);
  const tokensRef = useRef(tokens);
  tokensRef.current = tokens;

  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyRef = useRef<HTMLDivElement | null>(null);

  // Close snapshot popover on outside click
  useEffect(() => {
    if (!historyOpen) return;
    const onClick = (e: MouseEvent) => {
      if (historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [historyOpen]);

  // Attach official @mio/space-sdk host bridge whenever space or iframe reloads
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!space || !iframe) return;

    bridgeRef.current?.destroy();
    const bridge = attachSpaceHostBridge({
      spaceId: space.id,
      iframe,
      getTokens: () => tokensRef.current,
      onOpenChat: (target) => onToggleChat(target),
    });
    bridgeRef.current = bridge;

    return () => {
      bridge.destroy();
      if (bridgeRef.current === bridge) {
        bridgeRef.current = null;
      }
    };
  }, [space?.id, reloadNonce]);

  // Push live theme changes into the open Space iframe
  useEffect(() => {
    bridgeRef.current?.pushTheme(tokens);
  }, [tokens]);

  // Push external DB mutations (e.g. Main Chat updates) into the Space iframe
  useEffect(() => {
    if (!space || !dataChangeVersion || dataChangeVersion.spaceId !== space.id) return;
    bridgeRef.current?.pushDataChanged({
      collection: dataChangeVersion.collection,
      action: dataChangeVersion.action,
      id: dataChangeVersion.itemId,
    });
  }, [dataChangeVersion, space?.id]);

  // Reset loaded indicator when space or version changes
  useEffect(() => {
    setIframeLoaded(false);
  }, [space?.id, space?.version, reloadNonce]);

  const handleReload = () => {
    setReloadNonce((n) => n + 1);
  };

  if (loading && !space) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--mio-bg)] text-[var(--mio-text-muted)]">
        <Loader2 className="mr-2 h-4.5 w-4.5 animate-spin text-[var(--mio-accent)]" />
        <span className="text-[15px]">スペースを読み込み中…</span>
      </div>
    );
  }

  if (error || !space) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[var(--mio-bg)] px-6 text-center">
        <AlertCircle className="h-7 w-7 text-[var(--mio-danger)]" />
        <h3 className="mt-4 text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
          スペースを開けませんでした
        </h3>
        <p className="mt-1.5 max-w-sm text-[15px] text-[var(--mio-text-secondary)]">
          {error ?? '指定されたスペースが見つかりませんでした。'}
        </p>
      </div>
    );
  }

  const baseSandboxUrl = space.sandboxUrl || API_ROUTES.spaceSandboxBase(space.id);
  const iframeSrc = `${baseSandboxUrl}${baseSandboxUrl.includes('?') ? '&' : '?'}v=${space.version}&r=${reloadNonce}`;

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-[var(--mio-bg)]">
      {/* Space Toolbar */}
      <header className="pt-safe flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 sm:px-5">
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
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-bg)] text-[17px]">
            {isEmojiLike(space.icon) ? (
              space.icon
            ) : (
              <LayoutGrid className="h-4 w-4 text-[var(--mio-accent)]" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-[var(--mio-text)]">
                {space.title}
              </h2>
              {space.archived && (
                <span className="shrink-0 rounded-[6px] border border-[var(--mio-border)] bg-[var(--mio-surface-muted)] px-1.5 py-0.5 text-[12px] font-medium text-[var(--mio-text-muted)]">
                  アーカイブ
                </span>
              )}
              {(space.status === 'creating' || space.status === 'updating') && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-[var(--mio-accent)]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {space.status === 'creating' ? '作成中' : '更新中'}
                </span>
              )}
            </div>
            <p className="mio-num hidden truncate text-[13px] text-[var(--mio-text-muted)] sm:block">
              v{space.version}・{space.description}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <div className="hidden xl:block">
            <TaskStatusPill tasks={tasks} onCancel={onCancelTask} />
          </div>

          {/* Reload */}
          <button
            type="button"
            onClick={handleReload}
            className="mio-press flex h-8.5 w-8.5 items-center justify-center rounded-[8px] text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
            title="再読み込み"
            aria-label="再読み込み"
          >
            <RefreshCw className="h-4 w-4" />
          </button>

          {/* Pin / Unpin */}
          <button
            type="button"
            onClick={() => onTogglePin(space)}
            className={`mio-press flex h-8.5 w-8.5 items-center justify-center rounded-[8px] ${
              space.pinned
                ? 'bg-[var(--mio-accent-soft)] text-[var(--mio-accent)]'
                : 'text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]'
            }`}
            title={space.pinned ? 'ピン留め解除' : 'ピン留め'}
            aria-label={space.pinned ? 'ピン留め解除' : 'ピン留め'}
          >
            {space.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
          </button>

          {/* Snapshot History Dropdown */}
          <div className="relative" ref={historyRef}>
            <button
              type="button"
              onClick={() => {
                const next = !historyOpen;
                setHistoryOpen(next);
                if (next) onOpenSnapshots(space.id);
              }}
              className={`mio-press flex h-8.5 w-8.5 items-center justify-center rounded-[8px] ${
                historyOpen
                  ? 'bg-[var(--mio-surface-muted)] text-[var(--mio-text)]'
                  : 'text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]'
              }`}
              title="履歴・ロールバック"
              aria-label="履歴・ロールバック"
            >
              <History className="h-4 w-4" />
            </button>

            {historyOpen && (
              <div className="animate-mio-popover origin-top-right absolute right-0 z-30 mt-2 w-80 overflow-hidden rounded-[12px] border border-[var(--mio-border)] bg-[var(--mio-surface-elevated)] shadow-[var(--mio-shadow-md)]">
                <div className="border-b border-[var(--mio-border)] px-4 py-3">
                  <h3 className="text-[13px] font-semibold text-[var(--mio-text)]">
                    変更履歴・ロールバック
                  </h3>
                  <p className="mt-0.5 text-[12px] text-[var(--mio-text-muted)]">
                    データは維持したまま、以前のバージョンへ戻せます。
                  </p>
                </div>

                <div className="mio-scroll max-h-72 overflow-y-auto">
                  {snapshotsLoading ? (
                    <div className="flex items-center justify-center py-8 text-[13px] text-[var(--mio-text-muted)]">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--mio-accent)]" />
                      読み込み中…
                    </div>
                  ) : snapshots.length === 0 ? (
                    <div className="py-8 text-center text-[13px] text-[var(--mio-text-muted)]">
                      まだ履歴スナップショットはありません。
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--mio-border)]">
                      {snapshots.map((snap) => (
                        <div
                          key={snap.id}
                          className="flex items-center justify-between gap-2.5 px-4 py-2.5 transition-colors duration-150 ease-[var(--mio-ease-out)] hover:bg-[var(--mio-bg)]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="mio-num shrink-0 font-mono text-[12px] font-medium text-[var(--mio-text-secondary)]">
                                v{snap.version}
                              </span>
                              <span className="truncate text-[13px] font-medium text-[var(--mio-text)]">
                                {snap.label}
                              </span>
                            </div>
                            <div className="mio-num mt-0.5 text-[12px] text-[var(--mio-text-muted)]">
                              {formatDateTime(snap.createdAt)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setHistoryOpen(false);
                              onRequestRollback(space, snap);
                            }}
                            className="mio-press inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--mio-text)] hover:border-[var(--mio-border-strong)] hover:bg-[var(--mio-surface-muted)]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            復元
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Archive / Unarchive */}
          <button
            type="button"
            onClick={() => onToggleArchive(space)}
            className="mio-press hidden h-8.5 w-8.5 items-center justify-center rounded-[8px] text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)] sm:flex"
            title={space.archived ? 'アーカイブ解除' : 'アーカイブ'}
            aria-label={space.archived ? 'アーカイブ解除' : 'アーカイブ'}
          >
            {space.archived ? (
              <ArchiveRestore className="h-4 w-4" />
            ) : (
              <Archive className="h-4 w-4" />
            )}
          </button>

          {/* Delete */}
          <button
            type="button"
            onClick={() => onRequestDelete(space)}
            className="mio-press hidden h-8.5 w-8.5 items-center justify-center rounded-[8px] text-[var(--mio-text-secondary)] hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)] sm:flex"
            title="削除"
            aria-label="スペースを削除"
          >
            <Trash2 className="h-4 w-4" />
          </button>

          {/* Toggle Side Chat Panel */}
          <button
            type="button"
            onClick={() => onToggleChat('side')}
            className={`mio-press ml-1 inline-flex h-8.5 items-center gap-1.5 rounded-[8px] px-3 text-[13px] font-medium ${
              chatOpen
                ? 'bg-[var(--mio-ink)] text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)]'
                : 'border border-[var(--mio-border)] bg-[var(--mio-surface)] text-[var(--mio-text)] hover:border-[var(--mio-border-strong)] hover:bg-[var(--mio-surface-muted)]'
            }`}
          >
            <MessageSquareCode className="h-4 w-4" />
            <span className="hidden sm:inline">チャットで改修</span>
          </button>
        </div>
      </header>

      {/* Sandboxed Iframe Container */}
      <div className="relative min-h-0 flex-1 bg-[var(--mio-bg)]">
        {space.status === 'creating' ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--mio-accent)]" />
            <h3 className="mt-4 text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
              「{space.title}」を作成しています…
            </h3>
            <p className="mt-1.5 max-w-sm text-[15px] text-[var(--mio-text-secondary)]">
              準備ができたら自動で表示されます。このままチャットを続けても大丈夫です。
            </p>
          </div>
        ) : space.status === 'error' ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <AlertCircle className="h-6 w-6 text-[var(--mio-danger)]" />
            <h3 className="mt-4 text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
              スペースの表示で問題が発生しました
            </h3>
            {space.lastError && (
              <p className="mt-2 max-w-md rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-4 py-2.5 text-[13px] text-[var(--mio-text-secondary)]">
                {space.lastError}
              </p>
            )}
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(true);
                  onOpenSnapshots(space.id);
                }}
                className="mio-press inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-4 py-2 text-[13px] font-medium text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)]"
              >
                <History className="h-4 w-4" />
                前のバージョンに戻す
              </button>
              <button
                type="button"
                onClick={() => onToggleChat('side')}
                className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)]"
              >
                <MessageSquareCode className="h-4 w-4" />
                Mioに相談する
              </button>
            </div>
          </div>
        ) : (
          <>
            {!iframeLoaded && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-[var(--mio-bg)]/85">
                <Loader2 className="h-5 w-5 animate-spin text-[var(--mio-accent)]" />
              </div>
            )}
            <iframe
              key={`${space.id}-${reloadNonce}-${space.version}`}
              ref={iframeRef}
              src={iframeSrc}
              title={space.title}
              sandbox="allow-scripts allow-forms allow-downloads"
              onLoad={() => {
                setIframeLoaded(true);
                bridgeRef.current?.pushTheme(tokensRef.current);
              }}
              className="h-full w-full border-0 bg-[var(--mio-bg)]"
            />
          </>
        )}

        {/* Mobile Floating Chat Trigger (when sheet is closed) */}
        {!chatOpen && (
          <button
            type="button"
            onClick={() => onToggleChat('side')}
            className="mio-press fixed right-4 bottom-20 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--mio-ink)] text-[var(--mio-ink-foreground)] shadow-[var(--mio-shadow-md)] hover:bg-[var(--mio-ink-hover)] lg:hidden"
            aria-label="チャットで相談・改修"
            title="チャットで相談・改修"
          >
            <MessageSquareCode className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  );
};
