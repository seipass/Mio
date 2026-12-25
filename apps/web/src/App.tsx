import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageCircle,
  LayoutGrid,
  Settings as SettingsIcon,
  Loader2,
  X,
  Pin,
  LayoutGrid as SpaceFallbackIcon,
  Plus,
} from 'lucide-react';
import {
  DEFAULT_APP_SETTINGS,
  type ActiveTaskStatus,
  type AppSettings,
  type AttachmentBlock,
  type AuthStatus,
  type ChatMessage,
  type IntegrationRecord,
  type ScheduleRecord,
  type ServerEvent,
  type SpaceId,
  type SpaceRecord,
  type SpaceSnapshot,
  type SpaceSummary,
  type TaskId,
  type ThemeMode,
  type Thread,
  type ThreadId,
  type UpdateSettingsRequest,
  type UserReplyPayload,
} from '@mio/shared';
import { api, ApiError, setUnauthorizedHandler } from './lib/api';
import { subscribeServerEvents } from './lib/sse';
import {
  applyThemeToDocument,
  getDesignTokens,
  readStoredTheme,
  saveStoredTheme,
} from './lib/theme';
import { createClientId, isEmojiLike } from './lib/format';
import { AuthScreen } from './components/AuthScreen';
import { Sidebar, type ActiveRoute } from './components/Sidebar';
import { ChatView } from './components/ChatView';
import { SpaceView } from './components/SpaceView';
import { SettingsView } from './components/SettingsView';
import { ConfirmModal } from './components/ConfirmModal';
import { ToastContainer, type ToastItem } from './components/Toast';
import { MioLogo } from './components/MioLogo';

type PendingConfirm =
  | { kind: 'delete_space'; space: SpaceRecord }
  | { kind: 'rollback_space'; space: SpaceRecord; snapshot: SpaceSnapshot }
  | { kind: 'delete_thread'; thread: Thread };

export const App: React.FC = () => {
  // Auth
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Theme
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readStoredTheme());
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() =>
    applyThemeToDocument(readStoredTheme())
  );

  // Core data
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [messagesByThread, setMessagesByThread] = useState<Record<ThreadId, ChatMessage[]>>({});
  const [loadingThreads, setLoadingThreads] = useState<Record<ThreadId, boolean>>({});
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const [activeSpaceRecord, setActiveSpaceRecord] = useState<SpaceRecord | null>(null);
  const [activeSpaceLoading, setActiveSpaceLoading] = useState(false);
  const [activeSpaceError, setActiveSpaceError] = useState<string | null>(null);
  const [snapshotsBySpace, setSnapshotsBySpace] = useState<Record<SpaceId, SpaceSnapshot[]>>({});
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [tasks, setTasks] = useState<ActiveTaskStatus[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [schedulesLoading, setSchedulesLoading] = useState(false);
  const [integrations, setIntegrations] = useState<IntegrationRecord[]>([]);
  const [integrationsLoading, setIntegrationsLoading] = useState(false);
  const [dataChangeEvent, setDataChangeEvent] = useState<{
    seq: number;
    spaceId: SpaceId;
    collection: string;
    action: 'insert' | 'update' | 'delete';
    itemId?: string;
  } | null>(null);

  // Navigation & layout
  const [route, setRoute] = useState<ActiveRoute>({ kind: 'chat', threadId: 'main' });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [spaceChatOpen, setSpaceChatOpen] = useState(false);
  const [spaceChatTarget, setSpaceChatTarget] = useState<'main' | 'side'>('side');
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const loadedMessagesRef = useRef<Set<ThreadId>>(new Set());
  const routeRef = useRef(route);
  routeRef.current = route;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;

  const designTokens = useMemo(() => getDesignTokens(resolvedTheme), [resolvedTheme]);

  // Toast helper
  const notify = useCallback((tone: ToastItem['tone'], message: string) => {
    const id = createClientId('toast');
    setToasts((prev) => [...prev, { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Theme application & system color-scheme listener
  useEffect(() => {
    setResolvedTheme(applyThemeToDocument(themeMode));
    saveStoredTheme(themeMode);

    if (themeMode !== 'system' || !window.matchMedia) return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => setResolvedTheme(applyThemeToDocument('system'));
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [themeMode]);

  // Auth boot check
  const checkAuth = useCallback(async () => {
    setAuthError(null);
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
    } catch {
      setAuthError('サーバーに接続できませんでした。起動状態を確認してください。');
    }
  }, []);

  useEffect(() => {
    void checkAuth();
    setUnauthorizedHandler(() => {
      setAuthStatus((prev) =>
        prev ? { ...prev, authenticated: false } : { initialized: true, authenticated: false, methods: ['password'] }
      );
    });
    return () => setUnauthorizedHandler(null);
  }, [checkAuth]);

  // Load messages for a thread
  const loadThreadMessages = useCallback(
    async (threadId: ThreadId, force = false) => {
      if (!force && loadedMessagesRef.current.has(threadId)) return;
      loadedMessagesRef.current.add(threadId);
      setLoadingThreads((prev) => ({ ...prev, [threadId]: true }));
      try {
        const res = await api.listMessages(threadId, 100);
        setMessagesByThread((prev) => ({ ...prev, [threadId]: res.items }));
      } catch (err) {
        loadedMessagesRef.current.delete(threadId);
        if (err instanceof ApiError && err.status !== 401) {
          notify('error', 'メッセージの読み込みに失敗しました');
        }
      } finally {
        setLoadingThreads((prev) => ({ ...prev, [threadId]: false }));
      }
    },
    [notify]
  );

  // Load initial app state once authenticated
  const hydrateApp = useCallback(async () => {
    try {
      const [settingsRes, threadsRes, spacesRes, tasksRes] = await Promise.all([
        api.getSettings(),
        api.listThreads(),
        api.listSpaces(true),
        api.listTasks(),
      ]);

      setSettings(settingsRes.settings);
      setThemeMode(settingsRes.settings.theme);
      setThreads(threadsRes.threads);
      setSpaces(spacesRes.spaces);
      setTasks(tasksRes.tasks);

      const main = threadsRes.threads.find((t) => t.kind === 'main') ?? threadsRes.threads[0];
      if (main) {
        setRoute({ kind: 'chat', threadId: main.id });
        void loadThreadMessages(main.id, true);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      notify('error', '初期データの読み込みに失敗しました');
    }
  }, [loadThreadMessages, notify]);

  useEffect(() => {
    if (!authStatus?.authenticated) return;
    void hydrateApp();
  }, [authStatus?.authenticated, hydrateApp]);

  // Real-time SSE subscription (strictly NO debug logs!)
  useEffect(() => {
    if (!authStatus?.authenticated) return;

    const handleEvent = (event: ServerEvent) => {
      switch (event.type) {
        case 'chat.message.created': {
          const { threadId, message, clientMessageId } = event;
          setMessagesByThread((prev) => {
            const existing = prev[threadId] ?? [];
            const alreadyIdx = existing.findIndex(
              (m) =>
                m.id === message.id ||
                (clientMessageId !== undefined && m.id === clientMessageId)
            );
            if (alreadyIdx >= 0) {
              const next = [...existing];
              next[alreadyIdx] = message;
              return { ...prev, [threadId]: next };
            }
            return { ...prev, [threadId]: [...existing, message] };
          });
          break;
        }
        case 'chat.message.delta': {
          const { threadId, messageId, textDelta } = event;
          setMessagesByThread((prev) => {
            const existing = prev[threadId] ?? [];
            const idx = existing.findIndex((m) => m.id === messageId);
            if (idx === -1) return prev;
            const msg = existing[idx];
            if (!msg) return prev;
            const nextBlocks = [...msg.blocks];
            const firstMdIdx = nextBlocks.findIndex((b) => b.type === 'markdown');
            if (firstMdIdx >= 0) {
              const md = nextBlocks[firstMdIdx];
              if (md && md.type === 'markdown') {
                nextBlocks[firstMdIdx] = { ...md, content: md.content + textDelta };
              }
            } else {
              nextBlocks.push({
                id: `${messageId}-md`,
                type: 'markdown',
                content: textDelta,
              });
            }
            const next = [...existing];
            next[idx] = {
              ...msg,
              content: msg.content + textDelta,
              blocks: nextBlocks,
              status: 'streaming',
            };
            return { ...prev, [threadId]: next };
          });
          break;
        }
        case 'chat.message.updated': {
          const { threadId, messageId, content, blocks, status, updatedAt } = event;
          setMessagesByThread((prev) => {
            const existing = prev[threadId] ?? [];
            const idx = existing.findIndex((m) => m.id === messageId);
            if (idx === -1) return prev;
            const msg = existing[idx];
            if (!msg) return prev;
            const next = [...existing];
            next[idx] = {
              ...msg,
              ...(content !== undefined ? { content } : {}),
              ...(blocks !== undefined ? { blocks } : {}),
              ...(status !== undefined ? { status } : {}),
              updatedAt,
            };
            return { ...prev, [threadId]: next };
          });
          break;
        }
        case 'chat.message.finalized': {
          const { threadId, message } = event;
          setMessagesByThread((prev) => {
            const existing = prev[threadId] ?? [];
            const idx = existing.findIndex((m) => m.id === message.id);
            if (idx === -1) {
              return { ...prev, [threadId]: [...existing, message] };
            }
            const next = [...existing];
            next[idx] = message;
            return { ...prev, [threadId]: next };
          });
          break;
        }
        case 'thread.created':
        case 'thread.updated': {
          const { thread } = event;
          setThreads((prev) => {
            const idx = prev.findIndex((t) => t.id === thread.id);
            if (idx === -1) return [thread, ...prev];
            const next = [...prev];
            next[idx] = thread;
            return next;
          });
          break;
        }
        case 'thread.deleted': {
          setThreads((prev) => prev.filter((t) => t.id !== event.threadId));
          setMessagesByThread((prev) => {
            const next = { ...prev };
            delete next[event.threadId];
            return next;
          });
          if (routeRef.current.kind === 'chat' && routeRef.current.threadId === event.threadId) {
            const main = threadsRef.current.find((t) => t.kind === 'main');
            if (main) setRoute({ kind: 'chat', threadId: main.id });
          }
          break;
        }
        case 'task.updated': {
          setTasks((prev) => {
            const idx = prev.findIndex((t) => t.id === event.task.id);
            if (idx === -1) return [...prev, event.task];
            const next = [...prev];
            next[idx] = event.task;
            return next;
          });
          break;
        }
        case 'task.removed': {
          setTasks((prev) => prev.filter((t) => t.id !== event.taskId));
          break;
        }
        case 'space.updated': {
          setSpaces((prev) => {
            const idx = prev.findIndex((s) => s.id === event.space.id);
            if (idx === -1) return [...prev, event.space];
            const next = [...prev];
            next[idx] = event.space;
            return next;
          });
          setActiveSpaceRecord((prev) =>
            prev && prev.id === event.space.id ? { ...prev, ...event.space } : prev
          );
          break;
        }
        case 'space.deleted': {
          setSpaces((prev) => prev.filter((s) => s.id !== event.spaceId));
          setActiveSpaceRecord((prev) => (prev && prev.id === event.spaceId ? null : prev));
          if (routeRef.current.kind === 'space' && routeRef.current.spaceId === event.spaceId) {
            const main = threadsRef.current.find((t) => t.kind === 'main');
            setRoute(main ? { kind: 'chat', threadId: main.id } : { kind: 'spaces' });
          }
          break;
        }
        case 'space.snapshot.created': {
          setSnapshotsBySpace((prev) => {
            const list = prev[event.spaceId] ?? [];
            if (list.some((s) => s.id === event.snapshot.id)) return prev;
            return { ...prev, [event.spaceId]: [event.snapshot, ...list] };
          });
          break;
        }
        case 'space.data.changed': {
          setDataChangeEvent({
            seq: Date.now(),
            spaceId: event.spaceId,
            collection: event.collection,
            action: event.action,
            itemId: event.itemId,
          });
          break;
        }
        case 'settings.updated': {
          setSettings(event.settings);
          setThemeMode(event.settings.theme);
          break;
        }
        case 'schedule.updated': {
          setSchedules((prev) => {
            const idx = prev.findIndex((s) => s.id === event.schedule.id);
            if (idx === -1) return [event.schedule, ...prev];
            const next = [...prev];
            next[idx] = event.schedule;
            return next;
          });
          break;
        }
        case 'schedule.deleted': {
          setSchedules((prev) => prev.filter((s) => s.id !== event.scheduleId));
          break;
        }
        case 'integration.updated': {
          setIntegrations((prev) => {
            const idx = prev.findIndex((i) => i.id === event.integration.id);
            if (idx === -1) return [event.integration, ...prev];
            const next = [...prev];
            next[idx] = event.integration;
            return next;
          });
          break;
        }
        case 'integration.deleted': {
          setIntegrations((prev) => prev.filter((i) => i.id !== event.integrationId));
          break;
        }
        default:
          break;
      }
    };

    return subscribeServerEvents({
      includeDebug: false,
      onEvent: handleEvent,
    });
  }, [authStatus?.authenticated]);

  // Load full Space record whenever active space changes
  useEffect(() => {
    if (route.kind !== 'space' || !authStatus?.authenticated) return;
    let cancelled = false;
    setActiveSpaceLoading(true);
    setActiveSpaceError(null);

    api
      .getSpace(route.spaceId)
      .then((res) => {
        if (!cancelled) {
          setActiveSpaceRecord(res.space);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setActiveSpaceError(
            err instanceof ApiError ? err.message : 'スペースの取得に失敗しました'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setActiveSpaceLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [route, authStatus?.authenticated]);

  // Resolve current Main Chat & active Thread
  const mainThread = useMemo(
    () => threads.find((t) => t.kind === 'main') ?? null,
    [threads]
  );

  const activeChatThread = useMemo(() => {
    if (route.kind !== 'chat') return null;
    return threads.find((t) => t.id === route.threadId) ?? mainThread;
  }, [route, threads, mainThread]);

  // Linked side chat thread for active Space
  const activeSpaceLinkedThread = useMemo(() => {
    if (!activeSpaceRecord) return null;
    if (activeSpaceRecord.sideThreadId) {
      const found = threads.find((t) => t.id === activeSpaceRecord.sideThreadId);
      if (found) return found;
    }
    return threads.find((t) => t.kind === 'side' && t.spaceId === activeSpaceRecord.id) ?? null;
  }, [activeSpaceRecord, threads]);

  const sidePanelThread =
    spaceChatTarget === 'main' ? mainThread : activeSpaceLinkedThread ?? mainThread;

  // Ensure messages are loaded when switching threads or opening side panel
  useEffect(() => {
    if (!authStatus?.authenticated) return;
    if (route.kind === 'chat' && activeChatThread) {
      void loadThreadMessages(activeChatThread.id);
    }
  }, [route, activeChatThread?.id, authStatus?.authenticated, loadThreadMessages]);

  useEffect(() => {
    if (!authStatus?.authenticated || !spaceChatOpen || route.kind !== 'space') return;
    if (sidePanelThread) {
      void loadThreadMessages(sidePanelThread.id);
    }
  }, [spaceChatOpen, route.kind, sidePanelThread?.id, authStatus?.authenticated, loadThreadMessages]);

  // Actions
  const handleSelectMainChat = useCallback(() => {
    if (mainThread) {
      setRoute({ kind: 'chat', threadId: mainThread.id });
    } else if (threads[0]) {
      setRoute({ kind: 'chat', threadId: threads[0].id });
    }
  }, [mainThread, threads]);

  const handleCreateSideChat = useCallback(
    async (spaceId?: SpaceId, title?: string) => {
      try {
        const res = await api.createThread({
          title: title ?? '新しいチャット',
          ...(spaceId ? { spaceId } : {}),
        });
        setThreads((prev) => [res.thread, ...prev.filter((t) => t.id !== res.thread.id)]);
        loadedMessagesRef.current.add(res.thread.id);
        setMessagesByThread((prev) => ({ ...prev, [res.thread.id]: [] }));
        if (!spaceId) {
          setRoute({ kind: 'chat', threadId: res.thread.id });
        }
        return res.thread;
      } catch (err) {
        notify('error', err instanceof ApiError ? err.message : 'チャットの作成に失敗しました');
        return null;
      }
    },
    [notify]
  );

  const handleSendMessageToThread = useCallback(
    async (
      threadId: ThreadId,
      payload: { text?: string; attachmentIds?: string[]; reply?: UserReplyPayload }
    ) => {
      const clientMessageId = createClientId('opt');
      const now = new Date().toISOString();

      // Optimistic user bubble for free text
      if (payload.text) {
        const optimistic: ChatMessage = {
          id: clientMessageId,
          threadId,
          role: 'user',
          content: payload.text,
          blocks: [
            {
              id: `${clientMessageId}-md`,
              type: 'markdown',
              content: payload.text,
            },
          ],
          status: 'final',
          createdAt: now,
          updatedAt: now,
        };
        setMessagesByThread((prev) => ({
          ...prev,
          [threadId]: [...(prev[threadId] ?? []), optimistic],
        }));
      }

      try {
        const res = await api.sendMessage(threadId, {
          clientMessageId,
          ...payload,
        });

        setMessagesByThread((prev) => {
          const existing = prev[threadId] ?? [];
          const next = existing.filter((m) => m.id !== clientMessageId);
          if (!next.some((m) => m.id === res.userMessage.id)) {
            next.push(res.userMessage);
          }
          if (res.assistantMessage && !next.some((m) => m.id === res.assistantMessage!.id)) {
            next.push(res.assistantMessage);
          }
          return { ...prev, [threadId]: next };
        });

        // Optimistically reflect submitted state on rich block if this was a structured reply
        if (payload.reply) {
          const reply = payload.reply;
          setMessagesByThread((prev) => {
            const list = prev[threadId] ?? [];
            const next = list.map((m) => {
              if (m.id !== reply.messageId) return m;
              return {
                ...m,
                blocks: m.blocks.map((b) => {
                  if (b.id !== reply.blockId) return b;
                  if (b.type === 'choice' && reply.kind === 'choice') {
                    return {
                      ...b,
                      submitted: true,
                      selectedOptionIds: reply.selectedOptionIds,
                      freeText: reply.freeText,
                    };
                  }
                  if (b.type === 'confirm' && reply.kind === 'confirm') {
                    return {
                      ...b,
                      decision: reply.decision,
                      decidedAt: new Date().toISOString(),
                    };
                  }
                  if (b.type === 'form' && reply.kind === 'form') {
                    return {
                      ...b,
                      submitted: true,
                      submittedValues: reply.values,
                    };
                  }
                  return b;
                }),
              };
            });
            return { ...prev, [threadId]: next };
          });
        }
      } catch (err) {
        setMessagesByThread((prev) => ({
          ...prev,
          [threadId]: (prev[threadId] ?? []).filter((m) => m.id !== clientMessageId),
        }));
        notify('error', err instanceof ApiError ? err.message : '送信に失敗しました');
        throw err;
      }
    },
    [notify]
  );

  const handleUploadFile = useCallback(
    async (file: File): Promise<AttachmentBlock> => {
      try {
        const res = await api.uploadAttachment(file);
        return res.attachment;
      } catch (err) {
        notify('error', err instanceof ApiError ? err.message : 'アップロードに失敗しました');
        throw err;
      }
    },
    [notify]
  );

  const handleCancelTask = useCallback(
    async (taskId: TaskId) => {
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, status: 'cancelling' } : t))
      );
      try {
        await api.cancelTask(taskId);
        notify('info', '作業を中止しました');
      } catch {
        notify('error', '作業の中止に失敗しました');
      }
    },
    [notify]
  );

  const handleSelectSpace = useCallback((spaceId: SpaceId) => {
    setRoute({ kind: 'space', spaceId });
    setSpaceChatOpen(false);
  }, []);

  const handleToggleSpacePin = useCallback(
    async (space: SpaceRecord) => {
      try {
        const res = await api.updateSpace(space.id, { pinned: !space.pinned });
        setActiveSpaceRecord(res.space);
        setSpaces((prev) =>
          prev.map((s) => (s.id === res.space.id ? { ...s, pinned: res.space.pinned } : s))
        );
        notify('success', res.space.pinned ? 'ピン留めしました' : 'ピン留めを解除しました');
      } catch {
        notify('error', '更新に失敗しました');
      }
    },
    [notify]
  );

  const handleToggleSpaceArchive = useCallback(
    async (space: SpaceRecord) => {
      try {
        const res = await api.updateSpace(space.id, { archived: !space.archived });
        setActiveSpaceRecord(res.space);
        setSpaces((prev) =>
          prev.map((s) => (s.id === res.space.id ? { ...s, archived: res.space.archived } : s))
        );
        notify(
          'info',
          res.space.archived ? 'アーカイブしました' : 'アーカイブから戻しました'
        );
      } catch {
        notify('error', '更新に失敗しました');
      }
    },
    [notify]
  );

  const handleReorderSpaces = useCallback(
    async (orderedIds: SpaceId[]) => {
      setSpaces((prev) => {
        const map = new Map(prev.map((s) => [s.id, s]));
        return orderedIds
          .map((id, idx) => {
            const item = map.get(id);
            return item ? { ...item, sortOrder: idx } : null;
          })
          .filter((x): x is SpaceSummary => x !== null);
      });
      try {
        const res = await api.reorderSpaces({ orderedIds });
        setSpaces(res.spaces);
      } catch {
        notify('error', '並び替えの保存に失敗しました');
      }
    },
    [notify]
  );

  const handleOpenSnapshots = useCallback(
    async (spaceId: SpaceId) => {
      setSnapshotsLoading(true);
      try {
        const res = await api.listSpaceSnapshots(spaceId);
        setSnapshotsBySpace((prev) => ({ ...prev, [spaceId]: res.snapshots }));
      } catch {
        notify('error', '履歴の取得に失敗しました');
      } finally {
        setSnapshotsLoading(false);
      }
    },
    [notify]
  );

  const handleToggleSpaceChat = useCallback(
    async (target?: 'main' | 'side') => {
      const nextTarget = target ?? spaceChatTarget;
      if (spaceChatOpen && nextTarget === spaceChatTarget) {
        setSpaceChatOpen(false);
        return;
      }
      setSpaceChatTarget(nextTarget);
      if (nextTarget === 'side' && activeSpaceRecord && !activeSpaceLinkedThread) {
        await handleCreateSideChat(
          activeSpaceRecord.id,
          `${activeSpaceRecord.title} の相談`
        );
      }
      setSpaceChatOpen(true);
    },
    [spaceChatOpen, spaceChatTarget, activeSpaceRecord, activeSpaceLinkedThread, handleCreateSideChat]
  );

  const handleUpdateSettings = useCallback(
    async (patch: UpdateSettingsRequest): Promise<AppSettings> => {
      const res = await api.updateSettings(patch);
      setSettings(res.settings);
      if (patch.theme) setThemeMode(res.settings.theme);
      return res.settings;
    },
    []
  );

  const handleThemeChange = useCallback(
    (mode: ThemeMode) => {
      setThemeMode(mode);
      setSettings((prev) => ({ ...prev, theme: mode }));
      void api.updateSettings({ theme: mode }).catch(() => {
        notify('error', 'テーマ設定の保存に失敗しました');
      });
    },
    [notify]
  );

  const handleRefreshSchedules = useCallback(async () => {
    setSchedulesLoading(true);
    try {
      const res = await api.listSchedules();
      setSchedules(res.schedules);
    } catch (err) {
      if (err instanceof ApiError && err.status !== 401) {
        notify('error', '予定一覧の取得に失敗しました');
      }
    } finally {
      setSchedulesLoading(false);
    }
  }, [notify]);

  const handleUpsertSchedule = useCallback((schedule: ScheduleRecord) => {
    setSchedules((prev) => {
      const idx = prev.findIndex((s) => s.id === schedule.id);
      if (idx === -1) return [schedule, ...prev];
      const next = [...prev];
      next[idx] = schedule;
      return next;
    });
  }, []);

  const handleRemoveSchedule = useCallback((scheduleId: string) => {
    setSchedules((prev) => prev.filter((s) => s.id !== scheduleId));
  }, []);

  const handleRefreshIntegrations = useCallback(async () => {
    setIntegrationsLoading(true);
    try {
      const res = await api.listIntegrations();
      setIntegrations(res.integrations);
    } catch (err) {
      if (err instanceof ApiError && err.status !== 401) {
        notify('error', '外部連携一覧の取得に失敗しました');
      }
    } finally {
      setIntegrationsLoading(false);
    }
  }, [notify]);

  const handleUpsertIntegration = useCallback((integration: IntegrationRecord) => {
    setIntegrations((prev) => {
      const idx = prev.findIndex((i) => i.id === integration.id);
      if (idx === -1) return [integration, ...prev];
      const next = [...prev];
      next[idx] = integration;
      return next;
    });
  }, []);

  const handleRemoveIntegration = useCallback((integrationId: string) => {
    setIntegrations((prev) => prev.filter((i) => i.id !== integrationId));
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setAuthStatus({
        initialized: true,
        authenticated: false,
        methods: ['password'],
      });
      setThreads([]);
      setMessagesByThread({});
      setSpaces([]);
      setActiveSpaceRecord(null);
      setTasks([]);
      setSchedules([]);
      setIntegrations([]);
      loadedMessagesRef.current.clear();
    }
  }, []);

  const handleLogoutAll = useCallback(async () => {
    try {
      const res = await api.logoutAll();
      notify('info', `${res.revokedSessions}件のセッションを無効化しました`);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : '全端末ログアウトに失敗しました');
      return;
    }
    setAuthStatus({
      initialized: true,
      authenticated: false,
      methods: ['password'],
    });
    setThreads([]);
    setMessagesByThread({});
    setSpaces([]);
    setActiveSpaceRecord(null);
    setTasks([]);
    setSchedules([]);
    setIntegrations([]);
    loadedMessagesRef.current.clear();
  }, [notify]);

  const handleConfirmAction = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      if (pendingConfirm.kind === 'delete_space') {
        await api.deleteSpace(pendingConfirm.space.id);
        setSpaces((prev) => prev.filter((s) => s.id !== pendingConfirm.space.id));
        setActiveSpaceRecord(null);
        handleSelectMainChat();
        notify('info', `「${pendingConfirm.space.title}」を削除しました`);
      } else if (pendingConfirm.kind === 'rollback_space') {
        const res = await api.rollbackSpace(pendingConfirm.space.id, {
          snapshotId: pendingConfirm.snapshot.id,
        });
        setActiveSpaceRecord(res.space);
        notify('success', `v${pendingConfirm.snapshot.version} に復元しました`);
      } else if (pendingConfirm.kind === 'delete_thread') {
        await api.deleteThread(pendingConfirm.thread.id);
        setThreads((prev) => prev.filter((t) => t.id !== pendingConfirm.thread.id));
        if (route.kind === 'chat' && route.threadId === pendingConfirm.thread.id) {
          handleSelectMainChat();
        }
        notify('info', 'チャットを削除しました');
      }
      setPendingConfirm(null);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.message : '操作に失敗しました');
    } finally {
      setConfirmBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Loading / Auth Gate
  // ---------------------------------------------------------------------------

  if (authError && !authStatus) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[var(--mio-bg)] px-6 text-center">
        <MioLogo size={48} />
        <h1 className="mt-5 text-[18px] font-semibold text-[var(--mio-text)]">
          接続できませんでした
        </h1>
        <p className="mt-1.5 max-w-sm text-[14px] text-[var(--mio-text-secondary)]">
          {authError}
        </p>
        <button
          type="button"
          onClick={() => void checkAuth()}
          className="mio-press mt-5 rounded-[10px] bg-[var(--mio-ink)] px-5 py-2.5 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)]"
        >
          再接続する
        </button>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--mio-bg)] text-[var(--mio-text-muted)]">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-[var(--mio-accent)]" />
        <span className="text-[14px]">起動中…</span>
      </div>
    );
  }

  if (!authStatus.authenticated) {
    return (
      <AuthScreen
        status={authStatus}
        onAuthenticated={() => {
          void checkAuth();
        }}
      />
    );
  }

  // ---------------------------------------------------------------------------
  // Main Authenticated Shell (PC 3-pane + Mobile bottom tabs)
  // ---------------------------------------------------------------------------

  const activePinnedSpaces = spaces
    .filter((s) => s.pinned && !s.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const activeRegularSpaces = spaces
    .filter((s) => !s.pinned && !s.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--mio-bg)] text-[var(--mio-text)] lg:flex-row">
      {/* Desktop Left Sidebar */}
      <div className="hidden h-full w-[264px] shrink-0 lg:block">
        <Sidebar
          route={route}
          threads={threads}
          spaces={spaces}
          onSelectMainChat={handleSelectMainChat}
          onSelectThread={(threadId) => setRoute({ kind: 'chat', threadId })}
          onCreateSideChat={() => void handleCreateSideChat()}
          onDeleteThread={(thread) => setPendingConfirm({ kind: 'delete_thread', thread })}
          onSelectSpace={handleSelectSpace}
          onReorderSpaces={(ids) => void handleReorderSpaces(ids)}
          onOpenSettings={() => setRoute({ kind: 'settings' })}
        />
      </div>

      {/* Mobile Slide-Over Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="animate-mio-slide-left relative z-10 h-full w-[280px] max-w-[85vw] shadow-[var(--mio-shadow-lg)]">
            <Sidebar
              route={route}
              threads={threads}
              spaces={spaces}
              onSelectMainChat={handleSelectMainChat}
              onSelectThread={(threadId) => setRoute({ kind: 'chat', threadId })}
              onCreateSideChat={() => void handleCreateSideChat()}
              onDeleteThread={(thread) => setPendingConfirm({ kind: 'delete_thread', thread })}
              onSelectSpace={handleSelectSpace}
              onReorderSpaces={(ids) => void handleReorderSpaces(ids)}
              onOpenSettings={() => setRoute({ kind: 'settings' })}
              onCloseMobile={() => setMobileMenuOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Center Pane */}
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {route.kind === 'chat' && (
          <ChatView
            thread={activeChatThread}
            messages={activeChatThread ? messagesByThread[activeChatThread.id] ?? [] : []}
            loading={activeChatThread ? Boolean(loadingThreads[activeChatThread.id]) : false}
            tasks={tasks}
            onSendMessage={async (payload) => {
              if (!activeChatThread) return;
              await handleSendMessageToThread(activeChatThread.id, payload);
            }}
            onUploadFile={handleUploadFile}
            onOpenSpace={handleSelectSpace}
            onCancelTask={(id) => void handleCancelTask(id)}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />
        )}

        {route.kind === 'space' && (
          <SpaceView
            space={activeSpaceRecord}
            loading={activeSpaceLoading}
            error={activeSpaceError}
            tokens={designTokens}
            tasks={tasks}
            snapshots={
              activeSpaceRecord ? snapshotsBySpace[activeSpaceRecord.id] ?? [] : []
            }
            snapshotsLoading={snapshotsLoading}
            chatOpen={spaceChatOpen}
            dataChangeVersion={dataChangeEvent}
            onTogglePin={(space) => void handleToggleSpacePin(space)}
            onToggleArchive={(space) => void handleToggleSpaceArchive(space)}
            onRequestDelete={(space) => setPendingConfirm({ kind: 'delete_space', space })}
            onOpenSnapshots={(spaceId) => void handleOpenSnapshots(spaceId)}
            onRequestRollback={(space, snapshot) =>
              setPendingConfirm({ kind: 'rollback_space', space, snapshot })
            }
            onToggleChat={(target) => void handleToggleSpaceChat(target)}
            onCancelTask={(id) => void handleCancelTask(id)}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />
        )}

        {route.kind === 'spaces' && (
          <div className="flex h-full min-h-0 flex-col bg-[var(--mio-surface)]">
            <header className="pt-safe flex h-14 shrink-0 items-center justify-between border-b border-[var(--mio-border)] bg-[var(--mio-surface)] px-4 sm:px-6">
              <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--mio-text)]">
                スペース
              </h2>
              <button
                type="button"
                onClick={handleSelectMainChat}
                className="mio-press inline-flex items-center gap-1 rounded-[8px] bg-[var(--mio-ink)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                依頼して作成
              </button>
            </header>
            <div className="mio-scroll flex-1 overflow-y-auto p-4 pb-20 sm:p-6">
              {activePinnedSpaces.length === 0 && activeRegularSpaces.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-center">
                  <SpaceFallbackIcon className="h-7 w-7 text-[var(--mio-text-muted)]" />
                  <h3 className="mt-4 text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
                    まだスペースはありません
                  </h3>
                  <p className="mt-1.5 max-w-xs text-[15px] text-[var(--mio-text-secondary)]">
                    チャットで「家計簿を作って」と話しかけると、専用ミニアプリがここに並びます。
                  </p>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-8">
                  {activePinnedSpaces.length > 0 && (
                    <section>
                      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-[var(--mio-text-muted)]">
                        <Pin className="h-3.5 w-3.5" />
                        ピン留め
                      </div>
                      <div className="divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
                        {activePinnedSpaces.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleSelectSpace(s.id)}
                            className="mio-press flex w-full items-center gap-3.5 px-1 py-3.5 text-left hover:bg-[var(--mio-bg)]"
                          >
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] text-[20px]">
                              {isEmojiLike(s.icon) ? (
                                s.icon
                              ) : (
                                <SpaceFallbackIcon className="h-4.5 w-4.5 text-[var(--mio-accent)]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[15px] font-semibold text-[var(--mio-text)]">
                                {s.title}
                              </div>
                              <div className="mt-0.5 line-clamp-1 text-[13px] text-[var(--mio-text-secondary)]">
                                {s.description}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {activeRegularSpaces.length > 0 && (
                    <section>
                      <div className="mb-2 text-[13px] font-medium text-[var(--mio-text-muted)]">
                        すべてのスペース
                      </div>
                      <div className="divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
                        {activeRegularSpaces.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleSelectSpace(s.id)}
                            className="mio-press flex w-full items-center gap-3.5 px-1 py-3.5 text-left hover:bg-[var(--mio-bg)]"
                          >
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] text-[20px]">
                              {isEmojiLike(s.icon) ? (
                                s.icon
                              ) : (
                                <SpaceFallbackIcon className="h-4.5 w-4.5 text-[var(--mio-text-muted)]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[15px] font-semibold text-[var(--mio-text)]">
                                {s.title}
                              </div>
                              <div className="mt-0.5 line-clamp-1 text-[13px] text-[var(--mio-text-secondary)]">
                                {s.description}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {route.kind === 'settings' && (
          <SettingsView
            settings={settings}
            schedules={schedules}
            schedulesLoading={schedulesLoading}
            integrations={integrations}
            integrationsLoading={integrationsLoading}
            onRefreshSchedules={handleRefreshSchedules}
            onUpsertSchedule={handleUpsertSchedule}
            onRemoveSchedule={handleRemoveSchedule}
            onRefreshIntegrations={handleRefreshIntegrations}
            onUpsertIntegration={handleUpsertIntegration}
            onRemoveIntegration={handleRemoveIntegration}
            onUpdateSettings={handleUpdateSettings}
            onThemeChange={handleThemeChange}
            onLogout={handleLogout}
            onLogoutAll={handleLogoutAll}
            onNotify={notify}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />
        )}
      </main>

      {/* Desktop Right Collapsible Side-Chat Panel (only when viewing a Space) */}
      {route.kind === 'space' && spaceChatOpen && (
        <aside className="hidden h-full w-[380px] shrink-0 flex-col border-l border-[var(--mio-border)] bg-[var(--mio-surface)] lg:flex xl:w-[420px]">
          <ChatView
            compact
            thread={sidePanelThread}
            messages={sidePanelThread ? messagesByThread[sidePanelThread.id] ?? [] : []}
            loading={sidePanelThread ? Boolean(loadingThreads[sidePanelThread.id]) : false}
            tasks={tasks}
            onSendMessage={async (payload) => {
              if (!sidePanelThread) return;
              await handleSendMessageToThread(sidePanelThread.id, payload);
            }}
            onUploadFile={handleUploadFile}
            onOpenSpace={handleSelectSpace}
            onCancelTask={(id) => void handleCancelTask(id)}
            headerRight={
              <div className="flex items-center gap-1.5">
                <div className="mio-segmented" role="tablist" aria-label="チャット先">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={spaceChatTarget === 'side'}
                    onClick={() => void handleToggleSpaceChat('side')}
                    className="mio-segmented-item !min-h-[26px] !px-2.5 !py-0.5 !text-[12px]"
                  >
                    専用
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={spaceChatTarget === 'main'}
                    onClick={() => setSpaceChatTarget('main')}
                    className="mio-segmented-item !min-h-[26px] !px-2.5 !py-0.5 !text-[12px]"
                  >
                    Main
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSpaceChatOpen(false)}
                  className="mio-press rounded-[8px] p-1.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
                  aria-label="パネルを閉じる"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            }
          />
        </aside>
      )}

      {/* Mobile Bottom Sheet Chat Overlay when inside a Space */}
      {route.kind === 'space' && spaceChatOpen && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setSpaceChatOpen(false)}
          />
          <div className="animate-mio-slide-up pb-safe relative z-10 flex h-[78dvh] flex-col overflow-hidden rounded-t-[18px] border-t border-[var(--mio-border)] bg-[var(--mio-surface)] shadow-[var(--mio-shadow-lg)]">
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-[var(--mio-border-strong)]" />
            <div className="min-h-0 flex-1">
              <ChatView
                compact
                thread={sidePanelThread}
                messages={sidePanelThread ? messagesByThread[sidePanelThread.id] ?? [] : []}
                loading={sidePanelThread ? Boolean(loadingThreads[sidePanelThread.id]) : false}
                tasks={tasks}
                onSendMessage={async (payload) => {
                  if (!sidePanelThread) return;
                  await handleSendMessageToThread(sidePanelThread.id, payload);
                }}
                onUploadFile={handleUploadFile}
                onOpenSpace={handleSelectSpace}
                onCancelTask={(id) => void handleCancelTask(id)}
                headerRight={
                  <div className="flex items-center gap-1.5">
                    <div className="mio-segmented" role="tablist" aria-label="チャット先">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={spaceChatTarget === 'side'}
                        onClick={() => void handleToggleSpaceChat('side')}
                        className="mio-segmented-item !min-h-[26px] !px-2.5 !py-0.5 !text-[12px]"
                      >
                        専用
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={spaceChatTarget === 'main'}
                        onClick={() => setSpaceChatTarget('main')}
                        className="mio-segmented-item !min-h-[26px] !px-2.5 !py-0.5 !text-[12px]"
                      >
                        Main
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSpaceChatOpen(false)}
                      className="mio-press rounded-[8px] p-1.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)]"
                      aria-label="閉じる"
                    >
                      <X className="h-4.5 w-4.5" />
                    </button>
                  </div>
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <nav
        className="pb-safe flex shrink-0 items-center justify-around border-t border-[var(--mio-border)] bg-[var(--mio-surface)] lg:hidden"
        aria-label="メインナビゲーション"
      >
        <button
          type="button"
          onClick={handleSelectMainChat}
          className={`mio-press flex flex-1 flex-col items-center gap-1 py-2.5 text-[12px] font-medium ${
            route.kind === 'chat'
              ? 'text-[var(--mio-text)]'
              : 'text-[var(--mio-text-muted)]'
          }`}
        >
          <MessageCircle
            className={`h-5 w-5 ${route.kind === 'chat' ? 'text-[var(--mio-accent)]' : ''}`}
          />
          <span>チャット</span>
        </button>

        <button
          type="button"
          onClick={() => setRoute({ kind: 'spaces' })}
          className={`mio-press flex flex-1 flex-col items-center gap-1 py-2.5 text-[12px] font-medium ${
            route.kind === 'spaces' || route.kind === 'space'
              ? 'text-[var(--mio-text)]'
              : 'text-[var(--mio-text-muted)]'
          }`}
        >
          <LayoutGrid
            className={`h-5 w-5 ${route.kind === 'spaces' || route.kind === 'space' ? 'text-[var(--mio-accent)]' : ''}`}
          />
          <span>スペース</span>
        </button>

        <button
          type="button"
          onClick={() => setRoute({ kind: 'settings' })}
          className={`mio-press flex flex-1 flex-col items-center gap-1 py-2.5 text-[12px] font-medium ${
            route.kind === 'settings'
              ? 'text-[var(--mio-text)]'
              : 'text-[var(--mio-text-muted)]'
          }`}
        >
          <SettingsIcon
            className={`h-5 w-5 ${route.kind === 'settings' ? 'text-[var(--mio-accent)]' : ''}`}
          />
          <span>設定</span>
        </button>
      </nav>

      {/* Reusable Confirm Modal */}
      <ConfirmModal
        open={pendingConfirm !== null}
        busy={confirmBusy}
        tone={pendingConfirm?.kind === 'rollback_space' ? 'default' : 'danger'}
        title={
          pendingConfirm?.kind === 'delete_space'
            ? `「${pendingConfirm.space.title}」を削除しますか？`
            : pendingConfirm?.kind === 'rollback_space'
              ? `v${pendingConfirm.snapshot.version} に復元しますか？`
              : pendingConfirm?.kind === 'delete_thread'
                ? `「${pendingConfirm.thread.title}」を削除しますか？`
                : ''
        }
        description={
          pendingConfirm?.kind === 'delete_space'
            ? 'このスペースと保存されている専用データは完全に削除され、元に戻せません。'
            : pendingConfirm?.kind === 'rollback_space'
              ? `アプリの表示とコードを「${pendingConfirm.snapshot.label}」時点へ戻します。保存されているデータはそのまま保護されます。`
              : pendingConfirm?.kind === 'delete_thread'
                ? 'このサイドチャットの会話履歴は完全に削除されます。'
                : ''
        }
        confirmLabel={
          pendingConfirm?.kind === 'rollback_space' ? 'このバージョンに戻す' : '削除する'
        }
        onConfirm={() => void handleConfirmAction()}
        onCancel={() => {
          if (!confirmBusy) setPendingConfirm(null);
        }}
      />

      {/* Toasts */}
      <ToastContainer items={toasts} onDismiss={dismissToast} />
    </div>
  );
};
