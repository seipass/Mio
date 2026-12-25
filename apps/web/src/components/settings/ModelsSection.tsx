import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_PROVIDER_IDS,
  MODEL_ROLES,
  PROVIDER_CATEGORIES,
  PROVIDER_CATEGORY_LABELS,
  PROVIDER_META,
  ROLE_META,
  type AIProviderConfig,
  type AIProviderId,
  type AppSettings,
  type ModelRole,
  type ProviderCategory,
  type ProviderTestResponse,
  type UpdateSettingsRequest,
} from '@mio/shared';
import { api, ApiError } from '../../lib/api';

type CatalogFilter = 'all' | ProviderCategory;

const SHORT_CATEGORY_LABELS: Record<ProviderCategory, string> = {
  major: '主要',
  gateway: 'ゲートウェイ',
  cloud: 'クラウド',
  local: 'ローカル',
};

const MAX_VISIBLE_DISCOVERED = 60;

function isProviderConfigured(cfg: AIProviderConfig): boolean {
  return Boolean(cfg.enabled || cfg.hasApiKey);
}

function createEmptyRecord<T>(factory: (id: AIProviderId) => T): Record<AIProviderId, T> {
  const out = {} as Record<AIProviderId, T>;
  for (const id of AI_PROVIDER_IDS) {
    out[id] = factory(id);
  }
  return out;
}

function getInitialBaseUrl(cfg: AIProviderConfig, id: AIProviderId): string {
  if (cfg.baseUrl !== undefined && cfg.baseUrl !== '') return cfg.baseUrl;
  const meta = PROVIDER_META[id];
  if (meta.requiresBaseUrl && meta.defaultBaseUrl && !meta.defaultBaseUrl.includes('<')) {
    return meta.defaultBaseUrl;
  }
  return '';
}

function dedupeModels(lists: Array<readonly string[] | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const raw of list) {
      const m = raw.trim();
      if (!m || seen.has(m)) continue;
      seen.add(m);
      result.push(m);
    }
  }
  return result;
}

function getProviderModelOptions(
  id: AIProviderId,
  cfg: AIProviderConfig,
  discovered: string[] | undefined,
  customDraft: string[] | undefined
): string[] {
  return dedupeModels([
    discovered,
    customDraft ?? cfg.customModels,
    PROVIDER_META[id].defaultModels,
  ]);
}

interface ModelsSectionProps {
  settings: AppSettings;
  onUpdateSettings: (patch: UpdateSettingsRequest) => Promise<AppSettings>;
  onNotify: (tone: 'success' | 'error' | 'info', message: string) => void;
}

export const ModelsSection: React.FC<ModelsSectionProps> = ({
  settings,
  onUpdateSettings,
  onNotify,
}) => {
  const [keyDrafts, setKeyDrafts] = useState<Record<AIProviderId, string>>(() =>
    createEmptyRecord(() => '')
  );
  const [baseUrlDrafts, setBaseUrlDrafts] = useState<Record<AIProviderId, string>>(() =>
    createEmptyRecord((id) => getInitialBaseUrl(settings.providers[id], id))
  );
  const [customModelsDrafts, setCustomModelsDrafts] = useState<Record<AIProviderId, string[]>>(() =>
    createEmptyRecord((id) => [...(settings.providers[id].customModels ?? [])])
  );
  const [newCustomModelInputs, setNewCustomModelInputs] = useState<Record<AIProviderId, string>>(
    () => createEmptyRecord(() => '')
  );
  const [showBaseUrlOverride, setShowBaseUrlOverride] = useState<
    Partial<Record<AIProviderId, boolean>>
  >({});

  // Providers explicitly opened from the catalog (may not yet be saved)
  const [addedIds, setAddedIds] = useState<AIProviderId[]>([]);
  const [expandedIds, setExpandedIds] = useState<Partial<Record<AIProviderId, boolean>>>({});

  // Live model discovery state
  const [discoveredModels, setDiscoveredModels] = useState<Partial<Record<AIProviderId, string[]>>>(
    {}
  );
  const [discoveryMessages, setDiscoveryMessages] = useState<
    Partial<Record<AIProviderId, { ok: boolean; text: string }>>
  >({});
  const [discoveringProvider, setDiscoveringProvider] = useState<AIProviderId | null>(null);
  const [discoveryFilters, setDiscoveryFilters] = useState<Partial<Record<AIProviderId, string>>>(
    {}
  );

  // Save & connection test state
  const [savingProvider, setSavingProvider] = useState<AIProviderId | null>(null);
  const [testingProvider, setTestingProvider] = useState<AIProviderId | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<AIProviderId, ProviderTestResponse>>
  >({});

  // Catalog filter & search
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('all');
  const [catalogQuery, setCatalogQuery] = useState('');

  // Role routing state
  const [routes, setRoutes] = useState(settings.modelRoutes);
  const [savingRoutes, setSavingRoutes] = useState(false);

  const rowRefs = useRef<Partial<Record<AIProviderId, HTMLDivElement | null>>>({});
  const primaryInputRefs = useRef<Partial<Record<AIProviderId, HTMLInputElement | null>>>({});
  const pendingFocusRef = useRef<AIProviderId | null>(null);

  useEffect(() => {
    setRoutes(settings.modelRoutes);
    setBaseUrlDrafts(createEmptyRecord((id) => getInitialBaseUrl(settings.providers[id], id)));
    setCustomModelsDrafts(
      createEmptyRecord((id) => [...(settings.providers[id].customModels ?? [])])
    );
  }, [settings]);

  // Providers visible in Section 1: configured OR explicitly opened from the catalog
  const configuredIds = useMemo(
    () => AI_PROVIDER_IDS.filter((id) => isProviderConfigured(settings.providers[id])),
    [settings.providers]
  );

  const activeProviderIds = useMemo(() => {
    const set = new Set<AIProviderId>([...configuredIds, ...addedIds]);
    return AI_PROVIDER_IDS.filter((id) => set.has(id));
  }, [configuredIds, addedIds]);

  // Scroll & focus newly added/opened provider row once mounted
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    requestAnimationFrame(() => {
      const row = rowRefs.current[target];
      if (row) {
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      const input = primaryInputRefs.current[target];
      if (input) {
        window.setTimeout(() => input.focus(), 180);
      }
    });
  }, [activeProviderIds, expandedIds]);

  const filteredCatalogIds = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return AI_PROVIDER_IDS.filter((id) => {
      const meta = PROVIDER_META[id];
      if (catalogFilter !== 'all' && meta.category !== catalogFilter) return false;
      if (!q) return true;
      return (
        meta.label.toLowerCase().includes(q) ||
        meta.description.toLowerCase().includes(q) ||
        id.toLowerCase().includes(q) ||
        PROVIDER_CATEGORY_LABELS[meta.category].toLowerCase().includes(q)
      );
    });
  }, [catalogFilter, catalogQuery]);

  const toggleExpand = (id: AIProviderId) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openProviderEditor = (id: AIProviderId) => {
    if (!isProviderConfigured(settings.providers[id])) {
      setAddedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
    setExpandedIds((prev) => ({ ...prev, [id]: true }));
    pendingFocusRef.current = id;
  };

  const handleSaveProvider = async (id: AIProviderId) => {
    setSavingProvider(id);
    try {
      const apiKey = keyDrafts[id].trim();
      const baseUrl = baseUrlDrafts[id].trim();
      const customModels = dedupeModels([customModelsDrafts[id]]);
      await onUpdateSettings({
        providers: {
          [id]: {
            enabled: true,
            ...(apiKey ? { apiKey } : {}),
            ...(baseUrl ? { baseUrl } : {}),
            customModels,
          },
        },
      });
      setKeyDrafts((prev) => ({ ...prev, [id]: '' }));
      setAddedIds((prev) => prev.filter((item) => item !== id));
      onNotify('success', `${PROVIDER_META[id].label}の設定を保存しました`);
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '保存に失敗しました');
    } finally {
      setSavingProvider(null);
    }
  };

  const handleRemoveProvider = async (id: AIProviderId) => {
    const cfg = settings.providers[id];
    if (!isProviderConfigured(cfg)) {
      setAddedIds((prev) => prev.filter((item) => item !== id));
      setExpandedIds((prev) => ({ ...prev, [id]: false }));
      setKeyDrafts((prev) => ({ ...prev, [id]: '' }));
      return;
    }

    setSavingProvider(id);
    try {
      await onUpdateSettings({
        providers: {
          [id]: {
            enabled: false,
            ...(cfg.hasApiKey ? { apiKey: '' } : {}),
          },
        },
      });
      setAddedIds((prev) => prev.filter((item) => item !== id));
      setExpandedIds((prev) => ({ ...prev, [id]: false }));
      setKeyDrafts((prev) => ({ ...prev, [id]: '' }));
      onNotify(
        'info',
        cfg.hasApiKey
          ? `${PROVIDER_META[id].label}を無効化し、APIキーを削除しました`
          : `${PROVIDER_META[id].label}を無効化しました`
      );
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '削除に失敗しました');
    } finally {
      setSavingProvider(null);
    }
  };

  const handleTestProvider = async (id: AIProviderId) => {
    setTestingProvider(id);
    try {
      const apiKey = keyDrafts[id].trim();
      const baseUrl = baseUrlDrafts[id].trim();
      const availableModels = getProviderModelOptions(
        id,
        settings.providers[id],
        discoveredModels[id],
        customModelsDrafts[id]
      );
      const res = await api.testProvider({
        provider: id,
        ...(apiKey ? { apiKey } : {}),
        ...(baseUrl ? { baseUrl } : {}),
        ...(availableModels[0] ? { model: availableModels[0] } : {}),
      });
      setTestResults((prev) => ({ ...prev, [id]: res }));
      if (res.ok) {
        onNotify('success', `${PROVIDER_META[id].label}: 接続OK`);
      } else {
        onNotify('error', `${PROVIDER_META[id].label}: ${res.message}`);
      }
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          provider: id,
          message: err instanceof ApiError ? err.message : '接続テストに失敗しました',
        },
      }));
    } finally {
      setTestingProvider(null);
    }
  };

  const handleDiscoverModels = async (id: AIProviderId) => {
    setDiscoveringProvider(id);
    try {
      const apiKey = keyDrafts[id].trim();
      const baseUrl = baseUrlDrafts[id].trim();
      const res = await api.listProviderModels({
        provider: id,
        ...(apiKey ? { apiKey } : {}),
        ...(baseUrl ? { baseUrl } : {}),
      });
      if (res.ok) {
        setDiscoveredModels((prev) => ({ ...prev, [id]: res.models }));
        setDiscoveryMessages((prev) => ({
          ...prev,
          [id]: { ok: true, text: res.message || `${res.models.length}件のモデルを取得しました` },
        }));
        onNotify('success', `${PROVIDER_META[id].label}: ${res.models.length}件のモデルを取得しました`);
      } else {
        setDiscoveryMessages((prev) => ({
          ...prev,
          [id]: { ok: false, text: res.message || 'モデル一覧を取得できませんでした' },
        }));
        onNotify('error', `${PROVIDER_META[id].label}: ${res.message}`);
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'モデル一覧の取得に失敗しました';
      setDiscoveryMessages((prev) => ({
        ...prev,
        [id]: { ok: false, text: message },
      }));
      onNotify('error', `${PROVIDER_META[id].label}: ${message}`);
    } finally {
      setDiscoveringProvider(null);
    }
  };

  const handleAddCustomModel = (id: AIProviderId, modelId?: string) => {
    const raw = (modelId ?? newCustomModelInputs[id]).trim();
    if (!raw) return;
    setCustomModelsDrafts((prev) => {
      if (prev[id].includes(raw)) return prev;
      return { ...prev, [id]: [...prev[id], raw] };
    });
    if (!modelId) {
      setNewCustomModelInputs((prev) => ({ ...prev, [id]: '' }));
    }
  };

  const handleToggleCustomModel = (id: AIProviderId, modelId: string) => {
    setCustomModelsDrafts((prev) => {
      const list = prev[id];
      const next = list.includes(modelId)
        ? list.filter((m) => m !== modelId)
        : [...list, modelId];
      return { ...prev, [id]: next };
    });
  };

  const handleRemoveCustomModel = (id: AIProviderId, modelId: string) => {
    setCustomModelsDrafts((prev) => ({
      ...prev,
      [id]: prev[id].filter((m) => m !== modelId),
    }));
  };

  const handleSaveRoutes = async () => {
    setSavingRoutes(true);
    try {
      await onUpdateSettings({ modelRoutes: routes });
      onNotify('success', '役割ごとのモデル設定を保存しました');
    } catch (err) {
      onNotify('error', err instanceof ApiError ? err.message : '保存に失敗しました');
    } finally {
      setSavingRoutes(false);
    }
  };

  const updateRoute = (
    role: ModelRole,
    patch: Partial<{ provider: AIProviderId; model: string }>
  ) => {
    setRoutes((prev) => {
      const current = prev[role];
      const nextProvider = patch.provider ?? current.provider;
      let nextModel = patch.model ?? current.model;
      if (patch.provider && patch.provider !== current.provider) {
        const options = getProviderModelOptions(
          patch.provider,
          settings.providers[patch.provider],
          discoveredModels[patch.provider],
          customModelsDrafts[patch.provider]
        );
        nextModel = options[0] ?? '';
      }
      return {
        ...prev,
        [role]: { ...current, provider: nextProvider, model: nextModel },
      };
    });
  };

  const unconfiguredByCategory = useMemo(() => {
    const configuredSet = new Set(configuredIds);
    return PROVIDER_CATEGORIES.map((category) => ({
      category,
      label: PROVIDER_CATEGORY_LABELS[category],
      ids: AI_PROVIDER_IDS.filter(
        (id) => PROVIDER_META[id].category === category && !configuredSet.has(id)
      ),
    })).filter((group) => group.ids.length > 0);
  }, [configuredIds]);

  return (
    <div className="space-y-10">
      {/* ------------------------------------------------------------------ */}
      {/* Section 1: Configured & active-editor providers                    */}
      {/* ------------------------------------------------------------------ */}
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
              設定済みプロバイダー
            </h3>
            <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
              APIキーはマスク処理されてPC内にのみ保存されます。ローカル実行プロバイダーはキー不要で利用できます。
            </p>
          </div>
          <span className="mio-num text-[13px] text-[var(--mio-text-muted)]">
            {configuredIds.length} / {AI_PROVIDER_IDS.length} 有効
          </span>
        </div>

        {activeProviderIds.length === 0 ? (
          <div className="mt-5 border-t border-b border-[var(--mio-border)] py-8 text-center">
            <p className="text-[15px] text-[var(--mio-text-secondary)]">
              まだ設定済みのプロバイダーはありません。
            </p>
            <p className="mt-1 text-[13px] text-[var(--mio-text-muted)]">
              下の「プロバイダーを追加」から利用したいAIサービスを選んでください。
            </p>
          </div>
        ) : (
          <div className="mt-5 divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
            {activeProviderIds.map((id) => {
              const meta = PROVIDER_META[id];
              const cfg = settings.providers[id];
              const configured = isProviderConfigured(cfg);
              const expanded = Boolean(expandedIds[id]);
              const testResult = testResults[id];
              const discovered = discoveredModels[id];
              const discoveryMsg = discoveryMessages[id];
              const discoveryFilter = discoveryFilters[id] ?? '';
              const customList = customModelsDrafts[id] ?? [];
              const baseUrlVisible = meta.requiresBaseUrl || Boolean(showBaseUrlOverride[id]);
              const saveDisabled =
                savingProvider === id ||
                (meta.requiresApiKey && !cfg.hasApiKey && !keyDrafts[id].trim());

              const filteredDiscovered = discovered
                ? discovered.filter((m) =>
                    discoveryFilter.trim()
                      ? m.toLowerCase().includes(discoveryFilter.trim().toLowerCase())
                      : true
                  )
                : [];
              const visibleDiscovered = filteredDiscovered.slice(0, MAX_VISIBLE_DISCOVERED);
              const hiddenDiscoveredCount =
                filteredDiscovered.length - visibleDiscovered.length;

              return (
                <div
                  key={id}
                  ref={(el) => {
                    rowRefs.current[id] = el;
                  }}
                  className="py-4"
                >
                  {/* Expandable Row Header */}
                  <button
                    type="button"
                    onClick={() => toggleExpand(id)}
                    aria-expanded={expanded}
                    className="flex w-full items-start justify-between gap-3 text-left outline-none focus-visible:outline-2 focus-visible:outline-[var(--mio-accent)] focus-visible:outline-offset-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <h4 className="text-[15px] font-semibold text-[var(--mio-text)]">
                          {meta.label}
                        </h4>
                        {cfg.enabled ? (
                          <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--mio-success)]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            有効
                          </span>
                        ) : cfg.hasApiKey ? (
                          <span className="text-[12px] font-medium text-[var(--mio-warning)]">
                            無効（キー保存済）
                          </span>
                        ) : (
                          <span className="text-[12px] text-[var(--mio-text-muted)]">未設定</span>
                        )}
                        <span className="text-[12px] text-[var(--mio-text-muted)]">
                          {SHORT_CATEGORY_LABELS[meta.category]}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[13px] text-[var(--mio-text-secondary)]">
                        {meta.description}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 pt-0.5">
                      {cfg.hasApiKey && cfg.apiKeyMasked && (
                        <code className="hidden rounded-[6px] bg-[var(--mio-surface-muted)] px-2 py-0.5 font-mono text-[12px] text-[var(--mio-text-secondary)] sm:inline">
                          {cfg.apiKeyMasked}
                        </code>
                      )}
                      {expanded ? (
                        <ChevronUp className="h-4 w-4 text-[var(--mio-text-muted)]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[var(--mio-text-muted)]" />
                      )}
                    </div>
                  </button>

                  {/* Expanded Editor */}
                  {expanded && (
                    <div className="animate-mio-fade mt-4 space-y-4">
                      {/* Credentials & Endpoint */}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <label className="text-[13px] font-medium text-[var(--mio-text-secondary)]">
                              APIキー
                              {!meta.requiresApiKey && (
                                <span className="ml-1.5 text-[12px] font-normal text-[var(--mio-text-muted)]">
                                  （任意）
                                </span>
                              )}
                              {meta.requiresApiKey && cfg.hasApiKey && (
                                <span className="ml-1.5 text-[12px] font-normal text-[var(--mio-text-muted)]">
                                  （変更する場合のみ入力）
                                </span>
                              )}
                            </label>
                            {cfg.hasApiKey && cfg.apiKeyMasked && (
                              <code className="rounded-[6px] bg-[var(--mio-surface-muted)] px-2 py-0.5 font-mono text-[12px] text-[var(--mio-text-secondary)] sm:hidden">
                                {cfg.apiKeyMasked}
                              </code>
                            )}
                          </div>
                          <input
                            ref={(el) => {
                              primaryInputRefs.current[id] = el;
                            }}
                            type="password"
                            value={keyDrafts[id]}
                            onChange={(e) =>
                              setKeyDrafts((prev) => ({ ...prev, [id]: e.target.value }))
                            }
                            placeholder={
                              cfg.hasApiKey
                                ? '••••••••••••'
                                : meta.requiresApiKey
                                  ? 'APIキーを入力'
                                  : '必要な場合のみ入力'
                            }
                            autoComplete="off"
                            className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
                          />
                        </div>

                        {baseUrlVisible ? (
                          <div className="sm:col-span-2">
                            <label className="mb-1 block text-[13px] font-medium text-[var(--mio-text-secondary)]">
                              エンドポイントURL（Base URL）
                              {!meta.requiresBaseUrl && (
                                <span className="ml-1.5 text-[12px] font-normal text-[var(--mio-text-muted)]">
                                  （任意の上書き）
                                </span>
                              )}
                            </label>
                            <input
                              type="text"
                              value={baseUrlDrafts[id]}
                              onChange={(e) =>
                                setBaseUrlDrafts((prev) => ({ ...prev, [id]: e.target.value }))
                              }
                              placeholder={meta.baseUrlPlaceholder ?? meta.defaultBaseUrl ?? ''}
                              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 font-mono text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
                            />
                          </div>
                        ) : (
                          <div className="sm:col-span-2">
                            <button
                              type="button"
                              onClick={() =>
                                setShowBaseUrlOverride((prev) => ({ ...prev, [id]: true }))
                              }
                              className="text-[13px] font-medium text-[var(--mio-text-muted)] underline decoration-[var(--mio-border-strong)] underline-offset-2 transition-colors duration-150 ease-[var(--mio-ease-out)] hover:text-[var(--mio-text)]"
                            >
                              エンドポイントURLを変更
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Custom models & Live Model Discovery */}
                      <div className="space-y-3 border-t border-[var(--mio-border)] pt-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-medium text-[var(--mio-text-secondary)]">
                              モデル管理・カスタムモデル
                            </div>
                            <div className="text-[12px] text-[var(--mio-text-muted)]">
                              割り当て候補に追加するモデルIDを登録できます
                            </div>
                          </div>
                          {meta.supportsModelDiscovery && (
                            <button
                              type="button"
                              disabled={discoveringProvider === id}
                              onClick={() => void handleDiscoverModels(id)}
                              className="mio-press inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)] disabled:opacity-55"
                            >
                              {discoveringProvider === id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3.5 w-3.5" />
                              )}
                              モデル一覧を取得
                            </button>
                          )}
                        </div>

                        {/* Add custom model input */}
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={newCustomModelInputs[id]}
                            onChange={(e) =>
                              setNewCustomModelInputs((prev) => ({
                                ...prev,
                                [id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddCustomModel(id);
                              }
                            }}
                            placeholder="例: my-model-id"
                            className="flex-1 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-1.5 font-mono text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddCustomModel(id)}
                            disabled={!newCustomModelInputs[id].trim()}
                            className="mio-press inline-flex shrink-0 items-center gap-1 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3 py-1.5 text-[13px] font-medium text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)] disabled:opacity-45"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            追加
                          </button>
                        </div>

                        {/* Saved / Draft custom model chips */}
                        {customList.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {customList.map((m) => (
                              <span
                                key={m}
                                className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--mio-surface-muted)] px-2 py-1 font-mono text-[12px] text-[var(--mio-text)]"
                              >
                                <span className="max-w-[260px] truncate">{m}</span>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveCustomModel(id, m)}
                                  aria-label={`${m}を削除`}
                                  className="rounded-[4px] p-0.5 text-[var(--mio-text-muted)] transition-colors duration-150 hover:text-[var(--mio-danger)]"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Discovery feedback & list */}
                        {discoveryMsg && (
                          <div
                            className={`flex items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] ${
                              discoveryMsg.ok
                                ? 'bg-[var(--mio-success-soft)] text-[var(--mio-success)]'
                                : 'bg-[var(--mio-danger-soft)] text-[var(--mio-danger)]'
                            }`}
                          >
                            {discoveryMsg.ok ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0" />
                            ) : (
                              <AlertCircle className="h-4 w-4 shrink-0" />
                            )}
                            <span className="flex-1">{discoveryMsg.text}</span>
                            {discovered && discoveryMsg.ok && (
                              <span className="mio-num font-mono text-[12px]">
                                {discovered.length}件
                              </span>
                            )}
                          </div>
                        )}

                        {discovered && discovered.length > 0 && (
                          <div className="space-y-2 pt-1">
                            {discovered.length > 8 && (
                              <div className="relative">
                                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--mio-text-muted)]" />
                                <input
                                  type="text"
                                  value={discoveryFilter}
                                  onChange={(e) =>
                                    setDiscoveryFilters((prev) => ({
                                      ...prev,
                                      [id]: e.target.value,
                                    }))
                                  }
                                  placeholder={`取得した${discovered.length}件のモデルを絞り込み…`}
                                  className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] py-1.5 pr-3 pl-8 font-mono text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
                                />
                              </div>
                            )}

                            <div className="mio-scroll flex max-h-44 flex-wrap gap-1.5 overflow-y-auto py-0.5">
                              {visibleDiscovered.map((modelId) => {
                                const pinned = customList.includes(modelId);
                                return (
                                  <button
                                    key={modelId}
                                    type="button"
                                    onClick={() => handleToggleCustomModel(id, modelId)}
                                    title={
                                      pinned
                                        ? 'カスタムモデルから外す'
                                        : 'カスタムモデルに追加'
                                    }
                                    className={`mio-press inline-flex max-w-full items-center gap-1 rounded-[6px] border px-2 py-1 font-mono text-[12px] ${
                                      pinned
                                        ? 'border-[var(--mio-accent)] bg-[var(--mio-accent-soft)] text-[var(--mio-accent)]'
                                        : 'border-[var(--mio-border)] bg-[var(--mio-bg)] text-[var(--mio-text-secondary)] hover:border-[var(--mio-border-strong)] hover:text-[var(--mio-text)]'
                                    }`}
                                  >
                                    {pinned ? (
                                      <Check className="h-3 w-3 shrink-0" />
                                    ) : (
                                      <Plus className="h-3 w-3 shrink-0" />
                                    )}
                                    <span className="truncate">{modelId}</span>
                                  </button>
                                );
                              })}
                            </div>

                            {hiddenDiscoveredCount > 0 && (
                              <p className="mio-num text-[12px] text-[var(--mio-text-muted)]">
                                他 {hiddenDiscoveredCount} 件 — 絞り込みで表示できます（すべて下の役割割り当て候補に反映済み）
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Connection Test Result */}
                      {testResult && (
                        <div
                          className={`flex items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] ${
                            testResult.ok
                              ? 'bg-[var(--mio-success-soft)] text-[var(--mio-success)]'
                              : 'bg-[var(--mio-danger-soft)] text-[var(--mio-danger)]'
                          }`}
                        >
                          {testResult.ok ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                          ) : (
                            <AlertCircle className="h-4 w-4 shrink-0" />
                          )}
                          <span className="flex-1">{testResult.message}</span>
                          {testResult.latencyMs !== undefined && (
                            <span className="mio-num font-mono text-[12px] opacity-85">
                              {testResult.latencyMs}ms
                            </span>
                          )}
                        </div>
                      )}

                      {/* Footer Actions */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          disabled={savingProvider === id}
                          onClick={() => void handleRemoveProvider(id)}
                          className="mio-press inline-flex items-center gap-1.5 rounded-[10px] px-2.5 py-2 text-[13px] font-medium text-[var(--mio-text-muted)] hover:bg-[var(--mio-danger-soft)] hover:text-[var(--mio-danger)] disabled:opacity-45"
                        >
                          {configured ? (
                            <>
                              <Trash2 className="h-3.5 w-3.5" />
                              {cfg.hasApiKey ? '無効化・キー削除' : '無効化'}
                            </>
                          ) : (
                            <>
                              <X className="h-3.5 w-3.5" />
                              閉じる
                            </>
                          )}
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={testingProvider === id}
                            onClick={() => void handleTestProvider(id)}
                            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-3.5 py-2 text-[13px] font-medium text-[var(--mio-text)] hover:bg-[var(--mio-surface-muted)] disabled:opacity-55"
                          >
                            {testingProvider === id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FlaskConical className="h-3.5 w-3.5" />
                            )}
                            接続テスト
                          </button>
                          <button
                            type="button"
                            disabled={saveDisabled}
                            onClick={() => void handleSaveProvider(id)}
                            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-45"
                          >
                            {savingProvider === id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Save className="h-3.5 w-3.5" />
                            )}
                            保存
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Section 2: Add Provider Catalog (all 18 providers)                 */}
      {/* ------------------------------------------------------------------ */}
      <section>
        <div>
          <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
            プロバイダーを追加
          </h3>
          <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
            主要クラウド・高速推論ゲートウェイ・ローカルサーバーまで全{AI_PROVIDER_IDS.length}種に対応しています。
          </p>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="mio-scroll-hidden overflow-x-auto">
            <div className="mio-segmented" role="tablist" aria-label="プロバイダー分類">
              <button
                type="button"
                role="tab"
                aria-selected={catalogFilter === 'all'}
                onClick={() => setCatalogFilter('all')}
                className="mio-segmented-item"
              >
                すべて
              </button>
              {PROVIDER_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  title={PROVIDER_CATEGORY_LABELS[cat]}
                  aria-selected={catalogFilter === cat}
                  onClick={() => setCatalogFilter(cat)}
                  className="mio-segmented-item"
                >
                  {SHORT_CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          <div className="relative sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--mio-text-muted)]" />
            <input
              type="text"
              value={catalogQuery}
              onChange={(e) => setCatalogQuery(e.target.value)}
              placeholder="プロバイダーを検索"
              className="w-full rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] py-1.5 pr-3 pl-8 text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
            />
          </div>
        </div>

        <div className="mt-4 divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
          {filteredCatalogIds.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--mio-text-muted)]">
              条件に一致するプロバイダーが見つかりません。
            </div>
          ) : (
            filteredCatalogIds.map((id) => {
              const meta = PROVIDER_META[id];
              const configured = isProviderConfigured(settings.providers[id]);

              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => openProviderEditor(id)}
                  className="mio-press flex w-full items-center justify-between gap-4 py-3 text-left outline-none hover:bg-[var(--mio-bg)]/70 focus-visible:outline-2 focus-visible:outline-[var(--mio-accent)] focus-visible:outline-offset-[-2px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-medium text-[var(--mio-text)]">
                        {meta.label}
                      </span>
                      <span className="shrink-0 text-[12px] text-[var(--mio-text-muted)]">
                        {SHORT_CATEGORY_LABELS[meta.category]}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[13px] text-[var(--mio-text-secondary)]">
                      {meta.description}
                    </p>
                  </div>

                  {configured ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-[var(--mio-success)]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      設定済み
                    </span>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-[var(--mio-border)] bg-[var(--mio-surface)] px-2.5 py-1 text-[13px] font-medium text-[var(--mio-text)]">
                      <Plus className="h-3.5 w-3.5" />
                      追加
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Section 3: Role-based model routing                                */}
      {/* ------------------------------------------------------------------ */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[var(--mio-text)]">
              役割ごとのモデル割り当て
            </h3>
            <p className="mt-1 text-[15px] text-[var(--mio-text-secondary)]">
              会話の質やコストに合わせて、用途別にAIモデルを使い分けられます。
            </p>
          </div>
          <button
            type="button"
            disabled={savingRoutes}
            onClick={() => void handleSaveRoutes()}
            className="mio-press inline-flex items-center gap-1.5 rounded-[10px] bg-[var(--mio-ink)] px-4 py-2 text-[13px] font-medium text-[var(--mio-ink-foreground)] hover:bg-[var(--mio-ink-hover)] disabled:opacity-55"
          >
            {savingRoutes ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            役割設定を保存
          </button>
        </div>

        <div className="mt-5 divide-y divide-[var(--mio-border)] border-t border-b border-[var(--mio-border)]">
          {MODEL_ROLES.map((role) => {
            const meta = ROLE_META[role];
            const route = routes[role];
            const datalistId = `mio-models-${role}`;
            const options = getProviderModelOptions(
              route.provider,
              settings.providers[route.provider],
              discoveredModels[route.provider],
              customModelsDrafts[route.provider]
            );
            const liveCount = discoveredModels[route.provider]?.length ?? 0;

            return (
              <div
                key={role}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 sm:max-w-[240px]">
                  <div className="text-[15px] font-medium text-[var(--mio-text)]">
                    {meta.label}
                  </div>
                  <div className="mt-0.5 text-[13px] text-[var(--mio-text-muted)]">
                    {meta.description}
                  </div>
                </div>

                <div className="flex flex-1 flex-col gap-1.5 sm:max-w-md">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <select
                      value={route.provider}
                      onChange={(e) =>
                        updateRoute(role, { provider: e.target.value as AIProviderId })
                      }
                      aria-label={`${meta.label}のプロバイダー`}
                      className="rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)] sm:w-44"
                    >
                      {configuredIds.length > 0 && (
                        <optgroup label="設定済み">
                          {configuredIds.map((pid) => (
                            <option key={pid} value={pid}>
                              {PROVIDER_META[pid].label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {unconfiguredByCategory.map((group) => (
                        <optgroup key={group.category} label={group.label}>
                          {group.ids.map((pid) => (
                            <option key={pid} value={pid}>
                              {PROVIDER_META[pid].label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>

                    <input
                      type="text"
                      list={datalistId}
                      value={route.model}
                      onChange={(e) => updateRoute(role, { model: e.target.value })}
                      placeholder="モデルIDを選択または入力"
                      aria-label={`${meta.label}のモデル`}
                      className="flex-1 rounded-[10px] border border-[var(--mio-border)] bg-[var(--mio-bg)] px-3 py-2 font-mono text-[13px] text-[var(--mio-text)] outline-none transition-[border-color,background-color] duration-150 ease-[var(--mio-ease-out)] placeholder:text-[var(--mio-text-muted)] focus:border-[var(--mio-accent)] focus:bg-[var(--mio-surface)]"
                    />
                    <datalist id={datalistId}>
                      {options.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </div>

                  {liveCount > 0 && (
                    <div className="mio-num text-right text-[12px] text-[var(--mio-text-muted)]">
                      取得済みモデル候補: {liveCount}件（自由入力も可）
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
