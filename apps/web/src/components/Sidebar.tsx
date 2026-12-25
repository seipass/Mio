import React, { useState } from 'react';
import {
  MessageCircle,
  MessageSquarePlus,
  ChevronDown,
  ChevronRight,
  Pin,
  Archive,
  Settings,
  ArrowUp,
  ArrowDown,
  LayoutGrid,
  Trash2,
  X,
  GripVertical,
} from 'lucide-react';
import type { SpaceId, SpaceSummary, Thread, ThreadId } from '@mio/shared';
import { MioLogo } from './MioLogo';
import { isEmojiLike } from '../lib/format';

export type ActiveRoute =
  | { kind: 'chat'; threadId: ThreadId }
  | { kind: 'space'; spaceId: SpaceId }
  | { kind: 'spaces' }
  | { kind: 'settings' };

interface SidebarProps {
  route: ActiveRoute;
  threads: Thread[];
  spaces: SpaceSummary[];
  onSelectMainChat: () => void;
  onSelectThread: (threadId: ThreadId) => void;
  onCreateSideChat: () => void;
  onDeleteThread: (thread: Thread) => void;
  onSelectSpace: (spaceId: SpaceId) => void;
  onReorderSpaces: (orderedIds: SpaceId[]) => void;
  onOpenSettings: () => void;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  route,
  threads,
  spaces,
  onSelectMainChat,
  onSelectThread,
  onCreateSideChat,
  onDeleteThread,
  onSelectSpace,
  onReorderSpaces,
  onOpenSettings,
  onCloseMobile,
}) => {
  const [sideChatsOpen, setSideChatsOpen] = useState(true);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [draggingSpaceId, setDraggingSpaceId] = useState<SpaceId | null>(null);

  const mainThread = threads.find((t) => t.kind === 'main');
  const sideThreads = threads
    .filter((t) => t.kind === 'side' && !t.archived)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const pinnedSpaces = spaces
    .filter((s) => s.pinned && !s.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const regularSpaces = spaces
    .filter((s) => !s.pinned && !s.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const archivedSpaces = spaces
    .filter((s) => s.archived)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const isMainActive =
    route.kind === 'chat' && (mainThread ? route.threadId === mainThread.id : true);

  const handleMovePinned = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= pinnedSpaces.length) return;
    const nextPinned = [...pinnedSpaces];
    const [moved] = nextPinned.splice(index, 1);
    if (!moved) return;
    nextPinned.splice(target, 0, moved);
    const orderedIds = [
      ...nextPinned.map((s) => s.id),
      ...regularSpaces.map((s) => s.id),
      ...archivedSpaces.map((s) => s.id),
    ];
    onReorderSpaces(orderedIds);
  };

  const handleDropOnPinned = (targetSpaceId: SpaceId) => {
    if (!draggingSpaceId || draggingSpaceId === targetSpaceId) {
      setDraggingSpaceId(null);
      return;
    }
    const fromIdx = pinnedSpaces.findIndex((s) => s.id === draggingSpaceId);
    const toIdx = pinnedSpaces.findIndex((s) => s.id === targetSpaceId);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggingSpaceId(null);
      return;
    }
    const nextPinned = [...pinnedSpaces];
    const [moved] = nextPinned.splice(fromIdx, 1);
    if (!moved) {
      setDraggingSpaceId(null);
      return;
    }
    nextPinned.splice(toIdx, 0, moved);
    const orderedIds = [
      ...nextPinned.map((s) => s.id),
      ...regularSpaces.map((s) => s.id),
      ...archivedSpaces.map((s) => s.id),
    ];
    onReorderSpaces(orderedIds);
    setDraggingSpaceId(null);
  };

  const renderSpaceRow = (
    space: SpaceSummary,
    options?: { pinnedIndex?: number; pinnedTotal?: number }
  ) => {
    const active = route.kind === 'space' && route.spaceId === space.id;
    const isPinnedItem = options?.pinnedIndex !== undefined;

    return (
      <div
        key={space.id}
        draggable={isPinnedItem}
        onDragStart={() => {
          if (isPinnedItem) setDraggingSpaceId(space.id);
        }}
        onDragOver={(e) => {
          if (isPinnedItem && draggingSpaceId) e.preventDefault();
        }}
        onDrop={() => {
          if (isPinnedItem) handleDropOnPinned(space.id);
        }}
        onDragEnd={() => setDraggingSpaceId(null)}
        className={`group flex items-center gap-1.5 rounded-[10px] border px-2.5 py-2 text-[13px] transition-[background-color,border-color,color] duration-150 ease-[var(--mio-ease-out)] ${
          active
            ? 'border-[var(--mio-border)] bg-[var(--mio-surface)] font-semibold text-[var(--mio-text)] shadow-[var(--mio-shadow-sm)]'
            : 'border-transparent text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]'
        } ${draggingSpaceId === space.id ? 'opacity-45' : ''}`}
      >
        {isPinnedItem && (
          <GripVertical className="hidden h-3.5 w-3.5 shrink-0 cursor-grab text-[var(--mio-text-muted)] opacity-0 transition-opacity duration-150 ease-[var(--mio-ease-out)] group-hover:opacity-70 lg:block" />
        )}
        <button
          type="button"
          onClick={() => {
            onSelectSpace(space.id);
            onCloseMobile?.();
          }}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[15px]">
            {isEmojiLike(space.icon) ? (
              space.icon
            ) : (
              <LayoutGrid
                className={`h-4 w-4 ${active ? 'text-[var(--mio-accent)]' : 'text-[var(--mio-text-muted)]'}`}
              />
            )}
          </span>
          <span className="truncate">{space.title}</span>
        </button>

        {space.status === 'creating' || space.status === 'updating' ? (
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--mio-accent)]" />
        ) : space.status === 'error' ? (
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--mio-danger)]" />
        ) : isPinnedItem && options?.pinnedTotal && options.pinnedTotal > 1 ? (
          <div className="hidden items-center gap-0.5 opacity-0 transition-opacity duration-150 ease-[var(--mio-ease-out)] group-hover:opacity-100 lg:flex">
            <button
              type="button"
              disabled={options.pinnedIndex === 0}
              onClick={(e) => {
                e.stopPropagation();
                handleMovePinned(options.pinnedIndex!, -1);
              }}
              className="mio-press rounded-[6px] p-0.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-hover)] hover:text-[var(--mio-text)] disabled:opacity-30"
              aria-label="上へ移動"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={options.pinnedIndex === options.pinnedTotal - 1}
              onClick={(e) => {
                e.stopPropagation();
                handleMovePinned(options.pinnedIndex!, 1);
              }}
              className="mio-press rounded-[6px] p-0.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-hover)] hover:text-[var(--mio-text)] disabled:opacity-30"
              aria-label="下へ移動"
            >
              <ArrowDown className="h-3 w-3" />
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <aside className="flex h-full w-full flex-col border-r border-[var(--mio-border)] bg-[var(--mio-bg)]">
      {/* Brand Header */}
      <div className="pt-safe flex h-14 shrink-0 items-center justify-between px-4">
        <MioLogo size={26} withWordmark />
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="mio-press rounded-[8px] p-1.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)] lg:hidden"
            aria-label="メニューを閉じる"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        )}
      </div>

      {/* Main Nav */}
      <div className="mio-scroll min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
        {/* Main Chat pinned top */}
        <button
          type="button"
          onClick={() => {
            onSelectMainChat();
            onCloseMobile?.();
          }}
          className={`mio-press flex w-full items-center gap-2.5 rounded-[10px] border px-3 py-2 text-[15px] ${
            isMainActive
              ? 'border-[var(--mio-border)] bg-[var(--mio-surface)] font-semibold text-[var(--mio-text)] shadow-[var(--mio-shadow-sm)]'
              : 'border-transparent font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]'
          }`}
        >
          <MessageCircle
            className={`h-4 w-4 shrink-0 ${isMainActive ? 'text-[var(--mio-accent)]' : 'text-[var(--mio-text-muted)]'}`}
          />
          <span className="flex-1 truncate text-left">Main Chat</span>
          {mainThread && mainThread.unreadCount > 0 && !isMainActive && (
            <span className="mio-num rounded-[6px] bg-[var(--mio-ink)] px-1.5 py-0.5 text-[12px] font-medium leading-none text-[var(--mio-ink-foreground)]">
              {mainThread.unreadCount}
            </span>
          )}
        </button>

        {/* Side Chats */}
        <div className="mt-6">
          <div className="flex items-center justify-between px-2 py-1">
            <button
              type="button"
              onClick={() => setSideChatsOpen((v) => !v)}
              className="flex items-center gap-1 text-[13px] font-medium text-[var(--mio-text-muted)] transition-colors duration-150 ease-[var(--mio-ease-out)] hover:text-[var(--mio-text-secondary)]"
            >
              {sideChatsOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              サイドチャット
            </button>
            <button
              type="button"
              onClick={() => {
                onCreateSideChat();
                onCloseMobile?.();
              }}
              className="mio-press inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[13px] font-medium text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
              title="新しいサイドチャット"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span className="sr-only sm:not-sr-only">新規</span>
            </button>
          </div>

          {sideChatsOpen && (
            <div className="mt-1 space-y-0.5">
              {sideThreads.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    onCreateSideChat();
                    onCloseMobile?.();
                  }}
                  className="mio-press flex w-full items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  <span>新しいチャットを開始</span>
                </button>
              ) : (
                sideThreads.map((t) => {
                  const active = route.kind === 'chat' && route.threadId === t.id;
                  return (
                    <div
                      key={t.id}
                      className={`group flex items-center gap-1.5 rounded-[10px] border px-2.5 py-2 text-[13px] transition-[background-color,border-color,color] duration-150 ease-[var(--mio-ease-out)] ${
                        active
                          ? 'border-[var(--mio-border)] bg-[var(--mio-surface)] font-semibold text-[var(--mio-text)] shadow-[var(--mio-shadow-sm)]'
                          : 'border-transparent text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectThread(t.id);
                          onCloseMobile?.();
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate">{t.title}</div>
                      </button>
                      {t.unreadCount > 0 && !active && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--mio-accent)]" />
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteThread(t);
                        }}
                        className="mio-press shrink-0 rounded-[6px] p-1 text-[var(--mio-text-muted)] opacity-0 transition-opacity duration-150 ease-[var(--mio-ease-out)] group-hover:opacity-100 hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)]"
                        title="削除"
                        aria-label="チャットを削除"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Spaces */}
        <div className="mt-6">
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[13px] font-medium text-[var(--mio-text-muted)]">
              スペース
            </span>
          </div>

          {pinnedSpaces.length === 0 && regularSpaces.length === 0 ? (
            <p className="mt-1 px-3 py-1.5 text-[13px] leading-relaxed text-[var(--mio-text-muted)]">
              「家計簿を作って」と話しかけると、専用スペースが追加されます。
            </p>
          ) : (
            <div className="mt-1 space-y-2.5">
              {pinnedSpaces.length > 0 && (
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1 px-2.5 py-0.5 text-[12px] font-medium text-[var(--mio-text-muted)]">
                    <Pin className="h-3 w-3" />
                    ピン留め
                  </div>
                  {pinnedSpaces.map((s, idx) =>
                    renderSpaceRow(s, { pinnedIndex: idx, pinnedTotal: pinnedSpaces.length })
                  )}
                </div>
              )}

              {regularSpaces.length > 0 && (
                <div className="space-y-0.5">
                  {pinnedSpaces.length > 0 && (
                    <div className="px-2.5 py-0.5 text-[12px] font-medium text-[var(--mio-text-muted)]">
                      すべて
                    </div>
                  )}
                  {regularSpaces.map((s) => renderSpaceRow(s))}
                </div>
              )}
            </div>
          )}

          {/* Archived Spaces */}
          {archivedSpaces.length > 0 && (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setArchivedOpen((v) => !v)}
                className="flex w-full items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-[13px] font-medium text-[var(--mio-text-muted)] transition-colors duration-150 ease-[var(--mio-ease-out)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text-secondary)]"
              >
                {archivedOpen ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <Archive className="h-3.5 w-3.5" />
                <span className="mio-num">アーカイブ（{archivedSpaces.length}）</span>
              </button>
              {archivedOpen && (
                <div className="mt-0.5 space-y-0.5 opacity-80">
                  {archivedSpaces.map((s) => renderSpaceRow(s))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer Settings Button */}
      <div className="pb-safe shrink-0 border-t border-[var(--mio-border)] p-2.5">
        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile?.();
          }}
          className={`mio-press flex w-full items-center gap-2.5 rounded-[10px] border px-3 py-2 text-[15px] ${
            route.kind === 'settings'
              ? 'border-[var(--mio-border)] bg-[var(--mio-surface)] font-semibold text-[var(--mio-text)] shadow-[var(--mio-shadow-sm)]'
              : 'border-transparent font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]'
          }`}
        >
          <Settings
            className={`h-4 w-4 shrink-0 ${route.kind === 'settings' ? 'text-[var(--mio-accent)]' : 'text-[var(--mio-text-muted)]'}`}
          />
          <span>設定</span>
        </button>
      </div>
    </aside>
  );
};
