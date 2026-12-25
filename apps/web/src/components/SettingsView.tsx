import React, { useEffect, useState } from 'react';
import {
  Cpu,
  BookUser,
  Shield,
  Palette,
  Terminal,
  Save,
  RotateCw,
  Lock,
  Loader2,
  Plus,
  Trash2,
  LogOut,
  Sun,
  Moon,
  Monitor,
  Menu,
  CalendarClock,
  Globe,
  KeyRound,
  Smartphone,
  ChevronDown,
  ChevronUp,
  LogOut as LogoutAllIcon,
} from 'lucide-react';
import {
  PERSONA_FILE_KEYS,
  type AppSettings,
  type ApprovalPolicy,
  type DebugLogEntry,
  type IntegrationRecord,
  type PersonaFile,
  type PersonaFileKey,
  type ScheduleRecord,
  type ThemeMode,
  type UpdateSettingsRequest,
} from '@mio/shared';
import { api, ApiError } from '../lib/api';
import { subscribeServerEvents } from '../lib/sse';
import { formatDateTime } from '../lib/format';
import { ModelsSection } from './settings/ModelsSection';
import { SchedulesSection } from './settings/SchedulesSection';
import { BrowserIntegrationsSection } from './settings/BrowserIntegrationsSection';
import { ConfirmModal } from './ConfirmModal';

type SettingsTab =
  | 'models'
  | 'persona'
  | 'safety'
  | 'schedules'
  | 'integrations'
  | 'appearance'
  | 'debug';

interface SettingsViewProps {
  settings: AppSettings;
  schedules: ScheduleRecord[];
  schedulesLoading: boolean;
  integrations: IntegrationRecord[];
  integrationsLoading: boolean;
  onRefreshSchedules: () => Promise<void>;
  onUpsertSchedule: (schedule: ScheduleRecord) => void;
  onRemoveSchedule: (scheduleId: string) => void;
  onRefreshIntegrations: () => Promise<void>;
  onUpsertIntegration: (integration: IntegrationRecord) => void;
  onRemoveIntegration: (integrationId: string) => void;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<AppSettings>;
  onThemeChange: (mode: ThemeMode) => void;
  onLogout: () => Promise<void>;
  onLogoutAll: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
  onOpenMobileMenu?: () => void;
}

const TABS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'models', label: 'AIモデル', icon: Cpu },
  { id: 'persona', label: '人格・記憶', icon: BookUser },
  { id: 'safety', label: '安全性・承認ルール', icon: Shield },
  { id: 'schedules', label: '予定・定期実行', icon: CalendarClock },
  { id: 'integrations', label: 'ブラウザ・外部連携', icon: Globe },
  { id: 'appearance', label: '表示・アカウント', icon: Palette },
];

const APPROVAL_OPTIONS: {
  id: ApprovalPolicy;
  label: string;
  title: string;
  description: string;
}[] = [
  {
    id: 'balanced',
    label: '段階的',
    title: '段階的承認（標準）',
    description:
      '調査・読み取り・安全な新規ファイル作成は自動で進め、ファイル削除・設定変更・外部送信などの操作だけ事前に確認します。',
  },
  {
    id: 'cautious',
    label: '慎重',
    title: '慎重モード',
    description:
      'ファイル変更・コマンド実行・フォーム送信など、状態を変える操作は原則すべて実行前に確認します。',
  },
  {
    id: 'autonomous',
    label: '自律',
    title: '自律寄り',
    description:
      '確認を最小限にしてスムーズに進めます。取り返しのつかない重大な削除や決済などだけ確認します。',
  },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  schedules,
  schedulesLoading,
  integrations,
  integrationsLoading,
  onRefreshSchedules,
  onUpsertSchedule,
  onRemoveSchedule,
  onRefreshIntegrations,
  onUpsertIntegration,
  onRemoveIntegration,
  onUpdateSettings,
  onThemeChange,
  onLogout,
  onLogoutAll,
  onNotify,
  onOpenMobileMenu,
}) => {
  const [tab, setTab] = useState<SettingsTab>('models');

  useEffect(() => {
    if (tab === 'schedules') {
      void onRefreshSchedules();
    } else if (tab === 'integrations') {
      void onRefreshIntegrations();
    }
  }, [tab]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-[var(--mio-surface)]">
      {/* Header */}
      <header className="pt-safe flex h-14 shrink-0 items-center gap-2.5 border-b border-[var(--mio-border)] bg-[var(--mio-surface)] px-4 sm:px-6">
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
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--mio-text)]">
          設定
        </h2>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Settings Sub-navigation */}
        <nav className="mio-scroll-hidden flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--mio-border)] bg-[var(--mio-bg)]/60 p-2 lg:w-58 lg:flex-col lg:border-r lg:border-b-0 lg:p-3">
          {TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`mio-press flex shrink-0 items-center gap-2.5 rounded-[10px] border px-3 py-2 text-[13px] whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-[var(--mio-accent)] focus-visible:outline-offset-1 lg:w-full ${
                  active
                    ? 'border-[var(--mio-border)] bg-[var(--mio-surface)] font-semibold text-[var(--mio-text)] shadow-[var(--mio-shadow-sm)]'
                    : 'border-transparent font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? 'text-[var(--mio-accent)]' : 'text-[var(--mio-text-muted)]'}`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}

          <div className="hidden lg:my-3 lg:block lg:border-t lg:border-[var(--mio-border)]" />

          {/* Isolated Developer Debug Tab */}
          <button
            type="button"
            onClick={() => setTab('debug')}
            className={`mio-press flex shrink-0 items-center gap-2.5 rounded-[10px] border px-3 py-2 text-[13px] whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-[var(--mio-accent)] focus-visible:outline-offset-1 lg:mt-auto lg:w-full ${
              tab === 'debug'
                ? 'border-[var(--mio-border)] bg-[var(--mio-surface)] font-semibold text-[var(--mio-text)] shadow-[var(--mio-shadow-sm)]'
                : 'border-transparent font-medium text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text-secondary)]'
            }`}
          >
            <Terminal className="h-4 w-4 shrink-0" />
            <span>システム詳細・ログ</span>
          </button>
        </nav>

        {/* Settings Content */}
        <div className="mio-scroll min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
          <div className="mx-auto w-full max-w-2xl pb-16 lg:pb-8">
            {tab === 'models' && (
              <ModelsSection
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                onNotify={onNotify}
              />
            )}
            {tab === 'persona' && <PersonaSection onNotify={onNotify} />}
            {tab === 'safety' && (
              <SafetySection
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                onNotify={onNotify}
              />
            )}
            {tab === 'schedules' && (
              <SchedulesSection
                schedules={schedules}
                loading={schedulesLoading}
                onRefresh={onRefreshSchedules}
                onUpsert={onUpsertSchedule}
                onRemove={onRemoveSchedule}
                onNotify={onNotify}
              />
            )}
            {tab === 'integrations' && (
              <BrowserIntegrationsSection
                settings={settings}
                integrations={integrations}
                integrationsLoading={integrationsLoading}
                onUpdateSettings={onUpdateSettings}
                onRefreshIntegrations={onRefreshIntegrations}
                onUpsertIntegration={onUpsertIntegration}
                onRemoveIntegration={onRemoveIntegration}
                onNotify={onNotify}
              />
            )}
            {tab === 'appearance' && (
              <AppearanceSection
                settings={settings}
                onThemeChange={onThemeChange}
                onLogout={onLogout}
                onLogoutAll={onLogoutAll}
                onNotify={onNotify}
              />
            )}
            {tab === 'debug' && <DebugLogsSection onNotify={onNotify} />}
          </div>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Persona & Memory (SOUL.md / MEMORY.md / IDENTITY.md)
// ---------------------------------------------------------------------------

const PersonaSection: React.FC<{
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}> = ({ onNotify }) => {
  const [files, setFiles] = useState<Partial<Record<PersonaFileKey, PersonaFile>>>({});
  const [activeKey, setActiveKey] = useState<PersonaFileKey>('SOUL.md');
  const [drafts, setDrafts] = useState<Partial<Record<PersonaFileKey, string>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadFiles = async () => {
    setLoading(true);
    try {
      const res = await api.listPersonaFiles();
      const nextFiles: Partial<Record<PersonaFileKey, PersonaFile>> = {};
      const nextDrafts: Partial<Record<PersonaFileKey, string>> = {};
      for (const f of res.files) {
        nextFiles[f.key] = f;
        nextDrafts[f.key] = f.content;
      }
      setFiles(nextFiles);
      setDrafts(nextDrafts);
    } catch (err) {
      onNotify(
        'error',
        err instanceof ApiError ? err.message : '人格・記憶ファイルの取得に失敗しました'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadFiles();
  }, []);

  const currentFile = files[activeKey];
  const currentDraft = drafts[activeKey] ?? '';
  const isDirty = currentFile ? currentDraft !== currentFile.content : false;

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.updatePersonaFile(activeKey, { content: currentDraft });
      setFiles((prev) => ({ ...prev, [activeKey]: res.file }));
      setDrafts((prev) => ({ ...prev, [activeKey]: res.file.content }));
      onNotify('success', `${activeKey} を保存しました`);
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
          人格・記憶ファイル
        </h3>
        <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
          Mioの性格・口調・長期記憶をMarkdownで直接編集できます。
        </p>
      </div>

      {/* Connected Segmented File Selector */}
      <div className="mio-segmented" role="tablist" aria-label="人格・記憶ファイル">
        {PERSONA_FILE_KEYS.map((key) => {
          const f = files[key];
          const dirty = f ? (drafts[key] ?? '') !== f.content : false;
          const active = activeKey === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveKey(key)}
              className="mio-segmented-item font-mono"
            >
              <span>{key}</span>
              {dirty && <span className="h-1.5 w-1.5 rounded-full bg-[var(--mio-warning)]" />}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex items-center justify-center border-t border-[var(--mio-border)] py-16 text-[var(--mio-text-muted)]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--mio-accent)]" />
          <span className="text-[15px]">読み込み中…</span>
        </div>
      ) : (
        <div className="border-t border-[var(--mio-border)] pt-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">
                  {currentFile?.title ?? activeKey}
                </h4>
                {activeKey === 'SOUL.md' ? (
                  <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--mio-warning)]">
                    <Lock className="h-3 w-3" />
                    AIからの変更不可
                  </span>
                ) : (
                  <span className="text-[12px] text-[var(--mio-text-muted)]">
                    AI自動更新・手動編集可
                  </span>
                )}
                {isDirty && (
                  <span className="text-[12px] font-medium text-[var(--mio-warning)]">
                    未保存
                  </span>
                )}
              </div>
              <p className="mt-1 text-[13px] text-[var(--mio-text-secondary)]">
                {currentFile?.description}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadFiles()}
                className="mio-press inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
              >
                <RotateCw className="h-3.5 w-3.5" />
                再読込
              </button>
              <button
                type="button"
                disabled={saving || !isDirty}
                onClick={() => void handleSave()}
                className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-3.5 py-1.5 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-45"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                保存
              </button>
            </div>
          </div>

          <textarea
            value={currentDraft}
            onChange={(e) =>
              setDrafts((prev) => ({ ...prev, [activeKey]: e.target.value }))
            }
            spellCheck={false}
            rows={18}
            className="mio-scroll mt-4 w-full resize-y rounded-[12px] border border-[var(--mio-border)] bg-[var(--mio-bg)] p-4 font-mono text-[13px] leading-relaxed text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
          />

          {currentFile?.updatedAt && (
            <p className="mio-num mt-2 text-right text-[13px] text-[var(--mio-text-muted)]">
              最終更新: {formatDateTime(currentFile.updatedAt)}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. Safety & Approval Rules
// ---------------------------------------------------------------------------

const SafetySection: React.FC<{
  settings: AppSettings;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<AppSettings>;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}> = ({ settings, onUpdateSettings, onNotify }) => {
  const [policy, setPolicy] = useState<ApprovalPolicy>(settings.approval.policy);
  const [dirs, setDirs] = useState<string[]>(settings.approval.allowedDirs);
  const [newDir, setNewDir] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPolicy(settings.approval.policy);
    setDirs(settings.approval.allowedDirs);
  }, [settings.approval]);

  const activeOption = APPROVAL_OPTIONS.find((o) => o.id === policy) ?? APPROVAL_OPTIONS[0]!;

  const handleAddDir = () => {
    const trimmed = newDir.trim();
    if (!trimmed || dirs.includes(trimmed)) return;
    setDirs((prev) => [...prev, trimmed]);
    setNewDir('');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onUpdateSettings({
        approval: { policy, allowedDirs: dirs },
      });
      onNotify('success', '安全性・承認ルールを保存しました');
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
          安全性・承認ルール
        </h3>
        <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
          PC操作や外部連携などの作業をどの程度確認するか選べます。
        </p>
      </div>

      {/* Connected Segmented Control for Approval Policy */}
      <div className="border-t border-[var(--mio-border)] pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">承認ポリシー</h4>
            <p className="mt-0.5 text-[13px] text-[var(--mio-text-muted)]">
              {activeOption.title}
            </p>
          </div>
          <div className="mio-segmented" role="radiogroup" aria-label="承認ポリシー">
            {APPROVAL_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={policy === opt.id}
                data-active={policy === opt.id}
                onClick={() => setPolicy(opt.id)}
                className="mio-segmented-item"
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-3 text-[13px] leading-relaxed text-[var(--mio-text-secondary)]">
          {activeOption.description}
        </p>
      </div>

      {/* Allowed directories */}
      <div className="border-t border-[var(--mio-border)] pt-6">
        <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">
          許可ディレクトリ（任意）
        </h4>
        <p className="mt-1 text-[13px] text-[var(--mio-text-secondary)]">
          指定すると、PC作業の操作範囲をこのフォルダ配下に制限します。空の場合は制限なしです。
        </p>

        <div className="mt-4 flex gap-2">
          <input
            type="text"
            value={newDir}
            onChange={(e) => setNewDir(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddDir();
              }
            }}
            placeholder="例: /home/user/Documents"
            className="flex-1 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 font-mono text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
          />
          <button
            type="button"
            onClick={handleAddDir}
            className="mio-press inline-flex shrink-0 items-center gap-1 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3.5 py-2 text-[13px] font-medium text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)]"
          >
            <Plus className="h-4 w-4" />
            追加
          </button>
        </div>

        {dirs.length > 0 && (
          <div className="mt-3 divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
            {dirs.map((dir) => (
              <div
                key={dir}
                className="flex items-center justify-between gap-2 py-2.5 font-mono text-[13px] text-[var(--mio-text)]"
              >
                <span className="truncate">{dir}</span>
                <button
                  type="button"
                  onClick={() => setDirs((prev) => prev.filter((d) => d !== dir))}
                  className="mio-press shrink-0 rounded-[6px] p-1 text-[var(--mio-text-muted)] hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex justify-end border-t border-[var(--mio-border)] pt-5">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-5 py-2.5 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-55"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          設定を保存
        </button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. Appearance & Account
// ---------------------------------------------------------------------------

const AppearanceSection: React.FC<{
  settings: AppSettings;
  onThemeChange: (mode: ThemeMode) => void;
  onLogout: () => Promise<void>;
  onLogoutAll: () => Promise<void>;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}> = ({ settings, onThemeChange, onLogout, onLogoutAll, onNotify }) => {
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutAllOpen, setLogoutAllOpen] = useState(false);
  const [logoutAllBusy, setLogoutAllBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);

    if (!currentPassword) {
      setPasswordError('現在のパスワードを入力してください。');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('新しいパスワードは8文字以上で入力してください。');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('確認用パスワードが一致しません。');
      return;
    }

    setChangingPassword(true);
    try {
      await api.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      onNotify('success', 'パスワードを変更しました');
    } catch (err) {
      setPasswordError(
        err instanceof ApiError ? err.message : 'パスワードの変更に失敗しました。'
      );
    } finally {
      setChangingPassword(false);
    }
  };

  const themeOptions: {
    id: ThemeMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'light', label: 'ライト', icon: Sun },
    { id: 'dark', label: 'ダーク', icon: Moon },
    { id: 'system', label: 'システム', icon: Monitor },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
          表示・アカウント
        </h3>
        <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
          テーマ設定は開いているすべてのスペースにも自動で反映されます。
        </p>
      </div>

      {/* Theme — connected segmented control */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--mio-border)] pt-6">
        <div>
          <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">外観テーマ</h4>
          <p className="mt-0.5 text-[13px] text-[var(--mio-text-muted)]">
            システム設定に追従するか、常にライト／ダーク固定を選べます。
          </p>
        </div>
        <div className="mio-segmented" role="radiogroup" aria-label="外観テーマ">
          {themeOptions.map((opt) => {
            const Icon = opt.icon;
            const active = settings.theme === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-active={active}
                onClick={() => onThemeChange(opt.id)}
                className="mio-segmented-item"
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Password change */}
      <form
        onSubmit={(e) => void handleChangePassword(e)}
        className="border-t border-[var(--mio-border)] pt-6"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-[var(--mio-accent)]" />
          <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">パスワード変更</h4>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              現在のパスワード
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="現在のパスワード"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              新しいパスワード（8文字以上）
            </label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="8文字以上"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              新しいパスワード（確認）
            </label>
            <input
              type="password"
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="もう一度入力"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>
        </div>

        {passwordError && (
          <div className="mt-3 rounded-[10px] border border-[var(--mio-danger)]/25 bg-[var(--mio-danger-soft)] px-3 py-2 text-[13px] text-[var(--mio-danger)]">
            {passwordError}
          </div>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={changingPassword}
            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-55"
          >
            {changingPassword ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            パスワードを更新
          </button>
        </div>
      </form>

      {/* Collapsible Mobile Remote Access Guide */}
      <div className="border-t border-[var(--mio-border)] pt-4">
        <button
          type="button"
          onClick={() => setGuideOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-3 py-2 text-left transition-colors duration-150 ease-[var(--mio-ease-out)] hover:text-[var(--mio-accent)]"
        >
          <div className="flex items-center gap-2.5">
            <Smartphone className="h-4 w-4 shrink-0 text-[var(--mio-accent)]" />
            <div>
              <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">
                外出先スマホからのアクセスガイド（Tailscale / PWA）
              </h4>
              <p className="text-[13px] text-[var(--mio-text-muted)]">
                安全に自宅PCのMioへ接続し、ホーム画面にアプリとして追加する手順
              </p>
            </div>
          </div>
          {guideOpen ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-[var(--mio-text-muted)]" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--mio-text-muted)]" />
          )}
        </button>

        {guideOpen && (
          <div className="mt-3 space-y-3 rounded-[10px] bg-[var(--mio-bg)] p-4 text-[13px] leading-relaxed text-[var(--mio-text-secondary)]">
            <div>
              <div className="font-semibold text-[var(--mio-text)]">1. Tailscale Serve（おすすめ）</div>
              <p className="mt-1">
                PCとスマホの両方に Tailscale を入れ、PC上で次のコマンドを実行すると、HTTPS経由で自分の端末だけから安全にMioへアクセスできます。
              </p>
              <code className="mt-1.5 block overflow-x-auto rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-2 font-mono text-[12px] text-[var(--mio-text)]">
                tailscale serve --bg 3100
              </code>
            </div>
            <div>
              <div className="font-semibold text-[var(--mio-text)]">2. Cloudflare Tunnel（別案）</div>
              <p className="mt-1">
                独自ドメインをお持ちの場合は、<code>cloudflared tunnel</code> でポート <code>3100</code> を公開できます。Mio側のログイン認証＋HTTPSを必ず併用してください。
              </p>
            </div>
            <div>
              <div className="font-semibold text-[var(--mio-text)]">3. スマホのホーム画面に追加（PWA）</div>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                <li><strong>iPhone (Safari)</strong>: 共有ボタン →「ホーム画面に追加」</li>
                <li><strong>Android (Chrome)</strong>: 右上メニュー →「アプリをインストール」または「ホーム画面に追加」</li>
              </ul>
            </div>
          </div>
        )}
      </div>

      {/* Sessions / Logout */}
      <div className="divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
        <div className="flex flex-wrap items-center justify-between gap-4 py-5">
          <div>
            <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">この端末からログアウト</h4>
            <p className="mt-0.5 text-[13px] text-[var(--mio-text-secondary)]">
              現在のブラウザセッションを終了し、Mioをロックします。
            </p>
          </div>
          <button
            type="button"
            disabled={loggingOut}
            onClick={async () => {
              setLoggingOut(true);
              try {
                await onLogout();
              } finally {
                setLoggingOut(false);
              }
            }}
            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-danger)]/35 bg-[var(--mio-danger-soft)] px-4 py-2 text-[13px] font-medium text-[var(--mio-danger)] hover:opacity-90 disabled:opacity-55"
          >
            <LogOut className="h-4 w-4" />
            ログアウト
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 py-5">
          <div>
            <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">
              すべての端末からログアウト
            </h4>
            <p className="mt-0.5 text-[13px] text-[var(--mio-text-secondary)]">
              スマホや別のPCなど、ログイン済みの全セッションを即時無効化します。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLogoutAllOpen(true)}
            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-4 py-2 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:border-[var(--mio-danger)]/40 hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)]"
          >
            <LogoutAllIcon className="h-4 w-4" />
            全端末からログアウト
          </button>
        </div>
      </div>

      <ConfirmModal
        open={logoutAllOpen}
        busy={logoutAllBusy}
        tone="danger"
        title="すべての端末からログアウトしますか？"
        description="この端末を含むすべてのログインセッションが無効化され、再ログインが必要になります。"
        confirmLabel="全端末からログアウト"
        onConfirm={async () => {
          setLogoutAllBusy(true);
          try {
            await onLogoutAll();
            setLogoutAllOpen(false);
          } finally {
            setLogoutAllBusy(false);
          }
        }}
        onCancel={() => {
          if (!logoutAllBusy) setLogoutAllOpen(false);
        }}
      />
    </div>
  );
};

// ---------------------------------------------------------------------------
// 5. Isolated Developer Debug Logs (only subscribes when opened!)
// ---------------------------------------------------------------------------

const DebugLogsSection: React.FC<{
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}> = ({ onNotify }) => {
  const [logs, setLogs] = useState<DebugLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listDebugLogs(200)
      .then((res) => {
        if (active) setLogs(res.logs);
      })
      .catch(() => {
        if (active) onNotify('error', 'ログの取得に失敗しました');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const unsubscribe = subscribeServerEvents({
      includeDebug: true,
      onEvent: (event) => {
        if (event.type === 'debug.log') {
          setLogs((prev) => [event.entry, ...prev].slice(0, 300));
        }
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const handleClear = async () => {
    try {
      await api.clearDebugLogs();
      setLogs([]);
      onNotify('info', 'ログをクリアしました');
    } catch {
      onNotify('error', 'ログのクリアに失敗しました');
    }
  };

  const levelColor = (level: DebugLogEntry['level']) => {
    switch (level) {
      case 'error':
        return 'text-[var(--mio-danger)]';
      case 'warn':
        return 'text-[var(--mio-warning)]';
      case 'info':
        return 'text-[var(--mio-accent)]';
      default:
        return 'text-[var(--mio-text-muted)]';
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
            システム詳細・ログ（開発者用）
          </h3>
          <p className="mt-1 text-[13px] text-[var(--mio-text-secondary)]">
            通常のチャット画面では非表示になっている内部診断ログです。このタブを開いている間のみ購読します。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleClear()}
          className="mio-press inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
        >
          <Trash2 className="h-3.5 w-3.5" />
          クリア
        </button>
      </div>

      <div className="mio-scroll border-t border-b border-[var(--mio-border)]">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-[13px] text-[var(--mio-text-muted)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--mio-accent)]" />
            読み込み中…
          </div>
        ) : logs.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-[var(--mio-text-muted)]">
            記録されているログはありません。
          </div>
        ) : (
          <div className="divide-y divide-[var(--mio-border)] font-mono text-[12px]">
            {logs.map((entry) => (
              <div key={entry.id} className="py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mio-num text-[12px] text-[var(--mio-text-muted)]">
                    {formatDateTime(entry.timestamp)}
                  </span>
                  <span className={`font-semibold uppercase ${levelColor(entry.level)}`}>
                    {entry.level}
                  </span>
                  <span className="rounded-[6px] bg-[var(--mio-surface-muted)] px-1.5 py-0.5 text-[12px] text-[var(--mio-text-secondary)]">
                    {entry.source}
                  </span>
                </div>
                <p className="mt-1 break-words text-[var(--mio-text)]">{entry.message}</p>
                {entry.meta && Object.keys(entry.meta).length > 0 && (
                  <pre className="mt-1.5 overflow-x-auto rounded-[8px] bg-[var(--mio-bg)] p-2.5 text-[12px] text-[var(--mio-text-secondary)]">
                    {JSON.stringify(entry.meta, null, 2)}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
