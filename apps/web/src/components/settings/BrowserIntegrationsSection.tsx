import React, { useEffect, useState } from 'react';
import {
  Globe,
  Webhook,
  Plus,
  Copy,
  Check,
  Save,
  FlaskConical,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Pencil,
  Trash2,
  Play,
  X,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import {
  DEFAULT_BROWSER_CDP_URL,
  DEFAULT_BROWSER_LAUNCH_HINTS,
  type AppSettings,
  type BrowserStatusResponse,
  type CreateIntegrationRequest,
  type IntegrationKind,
  type IntegrationRecord,
  type UpdateIntegrationRequest,
  type UpdateSettingsRequest,
} from '@mio/shared';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { ConfirmModal } from '../ConfirmModal';

type OsKey = 'linux' | 'macos' | 'windows';

interface BrowserIntegrationsSectionProps {
  settings: AppSettings;
  integrations: IntegrationRecord[];
  integrationsLoading: boolean;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<AppSettings>;
  onRefreshIntegrations: () => Promise<void>;
  onUpsertIntegration: (item: IntegrationRecord) => void;
  onRemoveIntegration: (id: string) => void;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

export const BrowserIntegrationsSection: React.FC<BrowserIntegrationsSectionProps> = ({
  settings,
  integrations,
  integrationsLoading,
  onUpdateSettings,
  onRefreshIntegrations,
  onUpsertIntegration,
  onRemoveIntegration,
  onNotify,
}) => {
  const [browserEnabled, setBrowserEnabled] = useState(settings.browser?.enabled ?? true);
  const [cdpUrl, setCdpUrl] = useState(settings.browser?.cdpUrl ?? DEFAULT_BROWSER_CDP_URL);
  const [savingBrowser, setSavingBrowser] = useState(false);
  const [testingBrowser, setTestingBrowser] = useState(false);
  const [browserStatus, setBrowserStatus] = useState<BrowserStatusResponse | null>(null);
  const [osTab, setOsTab] = useState<OsKey>('linux');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<IntegrationRecord | null>(null);
  const [secretReveal, setSecretReveal] = useState<{
    name: string;
    webhookUrl: string;
    webhookSecret: string;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<IntegrationRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  useEffect(() => {
    setBrowserEnabled(settings.browser?.enabled ?? true);
    setCdpUrl(settings.browser?.cdpUrl ?? DEFAULT_BROWSER_CDP_URL);
  }, [settings.browser]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
      onNotify('success', 'コピーしました');
    } catch {
      onNotify('error', 'コピーに失敗しました');
    }
  };

  const handleSaveBrowser = async () => {
    setSavingBrowser(true);
    try {
      await onUpdateSettings({
        browser: {
          enabled: browserEnabled,
          cdpUrl: cdpUrl.trim() || DEFAULT_BROWSER_CDP_URL,
        },
      });
      onNotify('success', 'ブラウザ連携設定を保存しました');
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '保存に失敗しました');
    } finally {
      setSavingBrowser(false);
    }
  };

  const handleTestBrowser = async () => {
    setTestingBrowser(true);
    try {
      const status = await api.getBrowserStatus();
      setBrowserStatus(status);
      if (status.connected) {
        onNotify('success', '既存ブラウザに接続できました');
      } else {
        onNotify('info', 'ブラウザがまだ見つかりません。下の起動コマンドを確認してください。');
      }
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '接続テストに失敗しました');
    } finally {
      setTestingBrowser(false);
    }
  };

  const handleToggleIntegration = async (item: IntegrationRecord) => {
    setTogglingId(item.id);
    try {
      const res = await api.updateIntegration(item.id, { enabled: !item.enabled });
      onUpsertIntegration(res.integration);
      onNotify('info', res.integration.enabled ? '連携を有効にしました' : '連携を一時停止しました');
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '更新に失敗しました');
    } finally {
      setTogglingId(null);
    }
  };

  const handleTestIntegration = async (item: IntegrationRecord) => {
    setTestingId(item.id);
    try {
      const res = await api.testIntegration(item.id, {
        event: 'manual_test',
      });
      onNotify('success', res.message || `「${item.name}」のテスト発火を開始しました`);
      await onRefreshIntegrations();
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : 'テスト発火に失敗しました');
    } finally {
      setTestingId(null);
    }
  };

  const handleRotateSecret = async (item: IntegrationRecord) => {
    try {
      const res = await api.updateIntegration(item.id, { rotateSecret: true });
      onUpsertIntegration(res.integration);
      if (res.webhookSecret) {
        setSecretReveal({
          name: res.integration.name,
          webhookUrl: `${window.location.origin}${res.integration.webhookPath}`,
          webhookSecret: res.webhookSecret,
        });
      }
      onNotify('success', 'シークレットを再発行しました');
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '再発行に失敗しました');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await api.deleteIntegration(deleteTarget.id);
      onRemoveIntegration(deleteTarget.id);
      onNotify('info', `「${deleteTarget.name}」を削除しました`);
      setDeleteTarget(null);
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '削除に失敗しました');
    } finally {
      setDeleteBusy(false);
    }
  };

  const hints = browserStatus?.launchHints ?? DEFAULT_BROWSER_LAUNCH_HINTS;

  return (
    <div className="space-y-10">
      {/* 1. Existing Browser (CDP) Section */}
      <section>
        <div>
          <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
            既存ブラウザ連携
          </h3>
          <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
            普段お使いのChromeに専用タブで接続し、調べものや手続きをお手伝いします。2段階認証・CAPTCHAは必ずあなたに引き継ぎます。
          </p>
        </div>

        <div className="mt-5 space-y-5 border-t border-[var(--mio-border)] pt-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Globe className="h-4.5 w-4.5 shrink-0 text-[var(--mio-accent)]" />
              <div>
                <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">
                  ブラウザ操作を有効にする
                </h4>
                <p className="text-[13px] text-[var(--mio-text-muted)]">
                  タスクごとに専用タブを開き、完了後に自動で閉じます。
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={browserEnabled}
              onClick={() => setBrowserEnabled((v) => !v)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ease-[var(--mio-ease-out)] ${
                browserEnabled ? 'bg-[var(--mio-accent)]' : 'bg-[var(--mio-border-strong)]'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-[var(--mio-surface)] shadow-[var(--mio-shadow-sm)] transition-transform duration-150 ease-[var(--mio-ease-out)] ${
                  browserEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          <div>
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              CDP 接続先 URL
            </label>
            <input
              type="text"
              value={cdpUrl}
              onChange={(e) => setCdpUrl(e.target.value)}
              placeholder={DEFAULT_BROWSER_CDP_URL}
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 font-mono text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>

          {browserStatus && (
            <div
              className={`rounded-[10px] px-3.5 py-2.5 text-[13px] ${
                browserStatus.connected
                  ? 'bg-[var(--mio-success-soft)] text-[var(--mio-success)]'
                  : 'bg-[var(--mio-warning-soft)] text-[var(--mio-warning)]'
              }`}
            >
              <div className="flex items-center gap-2 font-medium">
                {browserStatus.connected ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span className="mio-num">
                      接続済み
                      {browserStatus.browserVersion ? `（${browserStatus.browserVersion}）` : ''}
                      {browserStatus.openTabsCount !== undefined
                        ? `・開いているタブ ${browserStatus.openTabsCount}件`
                        : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{browserStatus.error ?? 'デバッグポートに接続できませんでした'}</span>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Launch Hints */}
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[var(--mio-text-secondary)]">
                Chromeをデバッグモードで起動するコマンド
              </span>
              <div className="mio-segmented" role="tablist" aria-label="OS">
                {(
                  [
                    { id: 'linux', label: 'Linux' },
                    { id: 'macos', label: 'macOS' },
                    { id: 'windows', label: 'Windows' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={osTab === item.id}
                    onClick={() => setOsTab(item.id)}
                    className="mio-segmented-item !min-h-[26px] !px-2.5 !py-0.5 !text-[12px]"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <code className="mio-scroll flex-1 overflow-x-auto rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 font-mono text-[12px] whitespace-nowrap text-[var(--mio-text)]">
                {hints[osTab]}
              </code>
              <button
                type="button"
                onClick={() => void copyText(`os-${osTab}`, hints[osTab])}
                className="mio-press flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] text-[var(--mio-text-secondary)] hover:text-[var(--mio-accent)]"
                aria-label="コマンドをコピー"
              >
                {copiedKey === `os-${osTab}` ? (
                  <Check className="h-4 w-4 text-[var(--mio-success)]" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={testingBrowser}
              onClick={() => void handleTestBrowser()}
              className="mio-press inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3.5 py-2 text-[13px] font-medium text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)] disabled:opacity-55"
            >
              {testingBrowser ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FlaskConical className="h-3.5 w-3.5" />
              )}
              接続テスト
            </button>
            <button
              type="button"
              disabled={savingBrowser}
              onClick={() => void handleSaveBrowser()}
              className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-55"
            >
              {savingBrowser ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              保存
            </button>
          </div>
        </div>
      </section>

      {/* 2. External Integrations (Webhook Triggers) */}
      <section className="space-y-5 border-t border-[var(--mio-border)] pt-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
              外部アプリ連携（Webhookトリガー）
            </h3>
            <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
              Gmail / Discord / Slack / IFTTT などの外部サービスからMioを起動する受け口を作成できます。
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
            className="mio-press inline-flex shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)]"
          >
            <Plus className="h-4 w-4" />
            連携を追加
          </button>
        </div>

        {/* One-time secret reveal banner */}
        {secretReveal && (
          <div className="animate-mio-fade rounded-[12px] border border-[var(--mio-warning)]/40 bg-[var(--mio-warning-soft)] p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--mio-text)]">
                <KeyRound className="h-4 w-4 text-[var(--mio-warning)]" />
                「{secretReveal.name}」の接続情報（シークレットは今だけ表示されます）
              </div>
              <button
                type="button"
                onClick={() => setSecretReveal(null)}
                className="mio-press rounded-[6px] p-1 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface)]"
                aria-label="閉じる"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 space-y-2.5">
              <div>
                <div className="mb-1 text-[12px] font-medium text-[var(--mio-text-secondary)]">
                  Webhook URL
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 font-mono text-[12px] text-[var(--mio-text)]">
                    {secretReveal.webhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText('reveal-url', secretReveal.webhookUrl)}
                    className="mio-press rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] p-1.5 text-[var(--mio-text-secondary)] hover:text-[var(--mio-accent)]"
                  >
                    {copiedKey === 'reveal-url' ? (
                      <Check className="h-4 w-4 text-[var(--mio-success)]" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
              <div>
                <div className="mb-1 text-[12px] font-medium text-[var(--mio-text-secondary)]">
                  Webhook シークレット（ヘッダー: X-Mio-Webhook-Secret）
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 font-mono text-[12px] text-[var(--mio-text)]">
                    {secretReveal.webhookSecret}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText('reveal-secret', secretReveal.webhookSecret)}
                    className="mio-press rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] p-1.5 text-[var(--mio-text-secondary)] hover:text-[var(--mio-accent)]"
                  >
                    {copiedKey === 'reveal-secret' ? (
                      <Check className="h-4 w-4 text-[var(--mio-success)]" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {integrationsLoading ? (
          <div className="flex items-center justify-center border-t border-[var(--mio-border)] py-12 text-[13px] text-[var(--mio-text-muted)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--mio-accent)]" />
            読み込み中…
          </div>
        ) : integrations.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-[var(--mio-border-strong)] px-6 py-12 text-center">
            <Webhook className="h-6 w-6 text-[var(--mio-text-muted)]" />
            <h4 className="mt-3 text-[15px] font-semibold text-[var(--mio-text)]">
              外部アプリ連携はまだ登録されていません
            </h4>
            <p className="mt-1 max-w-sm text-[13px] text-[var(--mio-text-secondary)]">
              Webhookを追加すると、外部の通知やイベントをきっかけにMioが自動で動けます。
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
            {integrations.map((item) => {
              const fullUrl = `${window.location.origin}${item.webhookPath}`;
              return (
                <div
                  key={item.id}
                  className={`py-5 transition-opacity duration-150 ease-[var(--mio-ease-out)] ${
                    item.enabled ? '' : 'opacity-65'
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">
                          {item.name}
                        </h4>
                        <span className="text-[12px] text-[var(--mio-text-muted)]">
                          {item.kind === 'skill_plugin' ? 'プラグイン' : 'Webhook'}
                        </span>
                        {item.secretPreview && (
                          <code className="rounded-[6px] bg-[var(--mio-bg)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--mio-text-muted)]">
                            {item.secretPreview}
                          </code>
                        )}
                      </div>
                      {item.description && (
                        <p className="mt-1 text-[13px] text-[var(--mio-text-secondary)]">
                          {item.description}
                        </p>
                      )}
                      <p className="mt-1 line-clamp-2 text-[13px] text-[var(--mio-text-muted)]">
                        指示: {item.defaultInstruction}
                      </p>

                      <div className="mio-num mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--mio-text-muted)]">
                        <span>発火回数: {item.triggerCount}回</span>
                        {item.lastTriggeredAt && (
                          <span>最終: {formatDateTime(item.lastTriggeredAt)}</span>
                        )}
                        <button
                          type="button"
                          onClick={() => void copyText(`url-${item.id}`, fullUrl)}
                          className="mio-press inline-flex items-center gap-1 rounded-[6px] bg-[var(--mio-bg)] px-2 py-0.5 text-[12px] font-medium text-[var(--mio-text-secondary)] hover:text-[var(--mio-accent)]"
                        >
                          {copiedKey === `url-${item.id}` ? (
                            <Check className="h-3 w-3 text-[var(--mio-success)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          URLコピー
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={item.enabled}
                      disabled={togglingId === item.id}
                      onClick={() => void handleToggleIntegration(item)}
                      className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ease-[var(--mio-ease-out)] ${
                        item.enabled ? 'bg-[var(--mio-accent)]' : 'bg-[var(--mio-border-strong)]'
                      } disabled:opacity-60`}
                    >
                      <span
                        className={`block h-5 w-5 rounded-full bg-[var(--mio-surface)] shadow-[var(--mio-shadow-sm)] transition-transform duration-150 ease-[var(--mio-ease-out)] ${
                          item.enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={testingId === item.id}
                      onClick={() => void handleTestIntegration(item)}
                      className="mio-press inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)] disabled:opacity-50"
                    >
                      {testingId === item.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      テスト発火
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRotateSecret(item)}
                      className="mio-press inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
                      title="シークレットを再発行"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      再発行
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(item);
                        setModalOpen(true);
                      }}
                      className="mio-press inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)] hover:text-[var(--mio-text)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      編集
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      className="mio-press inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text-muted)] hover:border-[var(--mio-danger)]/40 hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      削除
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {modalOpen && (
        <IntegrationModal
          initial={editing}
          onClose={() => {
            setModalOpen(false);
            setEditing(null);
          }}
          onCreated={(item, webhookSecret) => {
            onUpsertIntegration(item);
            setModalOpen(false);
            setEditing(null);
            setSecretReveal({
              name: item.name,
              webhookUrl: `${window.location.origin}${item.webhookPath}`,
              webhookSecret,
            });
            onNotify('success', `「${item.name}」を追加しました`);
          }}
          onUpdated={(item) => {
            onUpsertIntegration(item);
            setModalOpen(false);
            setEditing(null);
            onNotify('success', `「${item.name}」を更新しました`);
          }}
          onError={(msg) => onNotify('error', msg)}
        />
      )}

      <ConfirmModal
        open={deleteTarget !== null}
        busy={deleteBusy}
        tone="danger"
        title={`「${deleteTarget?.name ?? ''}」を削除しますか？`}
        description="このWebhook連携を削除すると、外部サービスからの呼び出しは無効になります。"
        confirmLabel="削除する"
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
      />
    </div>
  );
};

// ---------------------------------------------------------------------------
// Create / Edit Integration Modal
// ---------------------------------------------------------------------------

const IntegrationModal: React.FC<{
  initial: IntegrationRecord | null;
  onClose: () => void;
  onCreated: (item: IntegrationRecord, webhookSecret: string) => void;
  onUpdated: (item: IntegrationRecord) => void;
  onError: (msg: string) => void;
}> = ({ initial, onClose, onCreated, onUpdated, onError }) => {
  const [name, setName] = useState(initial?.name ?? '');
  const [kind, setKind] = useState<IntegrationKind>(initial?.kind ?? 'webhook');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [defaultInstruction, setDefaultInstruction] = useState(
    initial?.defaultInstruction ?? ''
  );
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !defaultInstruction.trim()) {
      onError('連携名とデフォルト指示を入力してください');
      return;
    }

    setSaving(true);
    try {
      if (initial) {
        const patch: UpdateIntegrationRequest = {
          name: name.trim(),
          description: description.trim(),
          defaultInstruction: defaultInstruction.trim(),
          enabled,
        };
        const res = await api.updateIntegration(initial.id, patch);
        onUpdated(res.integration);
      } else {
        const body: CreateIntegrationRequest = {
          name: name.trim(),
          kind,
          description: description.trim() || undefined,
          defaultInstruction: defaultInstruction.trim(),
          enabled,
        };
        const res = await api.createIntegration(body);
        onCreated(res.integration, res.webhookSecret);
      }
    } catch (err) {
      onError(err instanceof ApiError ? err.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="animate-mio-slide-up pb-safe mio-scroll flex max-h-[92dvh] w-full max-w-lg flex-col overflow-y-auto rounded-t-[18px] border border-[var(--mio-border)] bg-[var(--mio-surface-elevated)] p-5 shadow-[var(--mio-shadow-lg)] sm:animate-mio-scale sm:rounded-[14px] sm:p-6"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
            {initial ? '連携を編集' : '新しい外部連携を追加'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="mio-press rounded-[8px] p-1.5 text-[var(--mio-text-muted)] hover:bg-[var(--mio-surface-muted)]"
            aria-label="閉じる"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              連携名
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例: GitHub PR通知 / 重要メール受信"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>

          {!initial && (
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
                種別
              </label>
              <div className="mio-segmented w-full" role="radiogroup" aria-label="種別">
                {(
                  [
                    { id: 'webhook', label: 'Webhook' },
                    { id: 'skill_plugin', label: 'プラグイン / Skill' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={kind === opt.id}
                    data-active={kind === opt.id}
                    onClick={() => setKind(opt.id)}
                    className="mio-segmented-item flex-1"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              メモ（任意）
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="例: SlackやIFTTTから呼び出す用"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>

          <div>
            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
              受信時にMioへ渡す指示
            </label>
            <textarea
              rows={3}
              required
              value={defaultInstruction}
              onChange={(e) => setDefaultInstruction(e.target.value)}
              placeholder="例: 受け取った内容を要約して、確認が必要な点があればMain Chatで教えて。"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[15px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 pt-1">
            <span className="text-[13px] font-medium text-[var(--mio-text)]">有効にする</span>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              onClick={() => setEnabled((v) => !v)}
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-150 ease-[var(--mio-ease-out)] ${
                enabled ? 'bg-[var(--mio-accent)]' : 'bg-[var(--mio-border-strong)]'
              }`}
            >
              <span
                className={`block h-5 w-5 rounded-full bg-[var(--mio-surface)] shadow-[var(--mio-shadow-sm)] transition-transform duration-150 ease-[var(--mio-ease-out)] ${
                  enabled ? 'translate-x-5.5' : 'translate-x-0.5'
                }`}
              />
            </button>
          </label>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="mio-press rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-4 py-2 text-[13px] font-medium text-[var(--mio-text-secondary)] hover:bg-[var(--mio-surface-muted)]"
          >
            キャンセル
          </button>
          <button
            type="submit"
            disabled={saving}
            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-5 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-55"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {initial ? '更新する' : '追加する'}
          </button>
        </div>
      </form>
    </div>
  );
};
