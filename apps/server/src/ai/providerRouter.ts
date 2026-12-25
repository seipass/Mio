import {
  AI_PROVIDER_IDS,
  PROVIDER_META,
  isAIProviderId,
  type AIProviderId,
  type ModelRole,
  type ProviderModelsRequest,
  type ProviderModelsResponse,
  type ProviderTestRequest,
  type ProviderTestResponse,
} from '@mio/shared';
import type { MainDatabase, StoredProviderSecret } from '../db/mainDb.js';
import { AppError } from '../errors.js';

export interface LLMImagePart {
  mimeType: string;
  base64Data: string;
}

export interface LLMMessage {
  role: 'user' | 'assistant';
  content: string;
  images?: LLMImagePart[];
}

export interface LLMRequest {
  role: ModelRole;
  systemPrompt?: string;
  messages: LLMMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
}

export interface LLMResult {
  text: string;
  provider: AIProviderId;
  model: string;
}

export interface ResolvedProvider {
  provider: AIProviderId;
  model: string;
  apiKey: string;
  baseUrl?: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export class NoProviderConfiguredError extends AppError {
  constructor() {
    super(
      'PROVIDER_ERROR',
      'まだAIプロバイダが設定されていません。設定画面の「AIモデル」から Gemini / Claude / OpenAI / OpenRouter / Groq のAPIキー、または Ollama などのローカルプロバイダを設定してください。',
      400,
    );
    this.name = 'NoProviderConfiguredError';
  }
}

export function parseDataUrl(dataUrl: string): LLMImagePart | null {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl.trim());
  if (!match || !match[1] || !match[2]) return null;
  return { mimeType: match[1], base64Data: match[2] };
}

function defaultModelFor(provider: AIProviderId, secret: StoredProviderSecret): string {
  const meta = PROVIDER_META[provider];
  if (secret.customModels.length > 0 && secret.customModels[0]) return secret.customModels[0];
  return meta.defaultModels[0] ?? 'gpt-4o-mini';
}

function isProviderUsable(provider: AIProviderId, secret: StoredProviderSecret | undefined): boolean {
  if (!secret || !secret.enabled) return false;
  const meta = PROVIDER_META[provider];
  if (meta.requiresApiKey && (!secret.apiKey || secret.apiKey.trim().length === 0)) {
    return false;
  }
  if (meta.requiresBaseUrl) {
    const trimmed = secret.baseUrl?.trim() ?? '';
    if (trimmed.length === 0 || trimmed.includes('<')) {
      return false;
    }
  }
  return true;
}

function finalizeModelIds(raw: unknown[]): string[] {
  const seen = new Set<string>();
  const models: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    models.push(trimmed);
  }
  return models.sort((a, b) => a.localeCompare(b));
}

function buildOpenAIMessages(opts: Omit<LLMRequest, 'role'>): Record<string, unknown>[] {
  const messages: Record<string, unknown>[] = [];
  if (opts.systemPrompt) {
    messages.push({ role: 'system', content: opts.systemPrompt });
  }
  for (const m of opts.messages) {
    if (!m.images || m.images.length === 0) {
      messages.push({ role: m.role, content: m.content });
    } else {
      const parts: Record<string, unknown>[] = [{ type: 'text', text: m.content }];
      for (const img of m.images) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` },
        });
      }
      messages.push({ role: m.role, content: parts });
    }
  }
  return messages;
}

function extractOpenAIText(
  data: { choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }> },
  label: string,
): string {
  const content = data.choices?.[0]?.message?.content;
  const text =
    typeof content === 'string'
      ? content.trim()
      : Array.isArray(content)
        ? content.map((c) => c.text ?? '').join('').trim()
        : '';
  if (!text) {
    throw new AppError('PROVIDER_ERROR', `${label} API returned an empty response.`, 502);
  }
  return text;
}

function buildAzureChatCompletionsUrl(rawBaseUrl: string, model: string): string {
  const trimmed = rawBaseUrl.trim();
  if (trimmed.includes('/chat/completions')) {
    if (/[?&]api-version=/.test(trimmed)) return trimmed;
    return `${trimmed}${trimmed.includes('?') ? '&' : '?'}api-version=2024-10-21`;
  }
  const [withoutQuery, queryPart] = trimmed.split('?', 2);
  const cleanBase = (withoutQuery ?? trimmed).replace(/\/+$/, '');
  const query = queryPart && queryPart.includes('api-version=')
    ? queryPart
    : queryPart
      ? `${queryPart}&api-version=2024-10-21`
      : 'api-version=2024-10-21';

  if (cleanBase.includes('/openai/deployments/')) {
    return `${cleanBase}/chat/completions?${query}`;
  }
  const resourceBase = cleanBase.endsWith('/openai')
    ? cleanBase.slice(0, -'/openai'.length)
    : cleanBase;
  return `${resourceBase}/openai/deployments/${encodeURIComponent(model)}/chat/completions?${query}`;
}

function formatDiscoveryError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      return 'モデル一覧の取得がタイムアウトしました。';
    }
    const cause = (err as { cause?: { code?: string } }).cause;
    if (
      cause?.code === 'ECONNREFUSED' ||
      cause?.code === 'ENOTFOUND' ||
      cause?.code === 'EHOSTUNREACH' ||
      err.message.includes('fetch failed')
    ) {
      return 'エンドポイントに接続できませんでした。URLや起動状態を確認してください。';
    }
    return err.message;
  }
  return String(err);
}

function formatHttpDiscoveryError(status: number, label: string, body: string): string {
  if (status === 401 || status === 403) {
    return `${label}: 認証に失敗しました（${status}）。APIキーを確認してください。`;
  }
  const detail = body.trim().slice(0, 180);
  return detail
    ? `${label}: モデル一覧の取得に失敗しました（${status}）: ${detail}`
    : `${label}: モデル一覧の取得に失敗しました（${status}）。`;
}

function extractOriginForOllama(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
  }
}

export class AIProviderRouter {
  private readonly db: MainDatabase;

  constructor(db: MainDatabase) {
    this.db = db;
  }

  hasAnyConfiguredProvider(): boolean {
    const settings = this.db.getStoredSettings();
    return AI_PROVIDER_IDS.some((id) => isProviderUsable(id, settings.providers[id]));
  }

  resolve(role: ModelRole): ResolvedProvider | null {
    const settings = this.db.getStoredSettings();
    const route = settings.modelRoutes[role];
    const primarySecret = isAIProviderId(route.provider)
      ? settings.providers[route.provider]
      : undefined;

    if (isAIProviderId(route.provider) && isProviderUsable(route.provider, primarySecret)) {
      const secret = primarySecret!;
      return {
        provider: route.provider,
        model: route.model || defaultModelFor(route.provider, secret),
        apiKey: secret.apiKey ?? '',
        baseUrl: secret.baseUrl ?? PROVIDER_META[route.provider].defaultBaseUrl,
        temperature: route.temperature,
        maxOutputTokens: route.maxOutputTokens,
      };
    }

    // Fallback to any enabled & configured provider
    for (const id of AI_PROVIDER_IDS) {
      const secret = settings.providers[id];
      if (isProviderUsable(id, secret)) {
        return {
          provider: id,
          model: defaultModelFor(id, secret),
          apiKey: secret.apiKey ?? '',
          baseUrl: secret.baseUrl ?? PROVIDER_META[id].defaultBaseUrl,
          temperature: route.temperature,
          maxOutputTokens: route.maxOutputTokens,
        };
      }
    }

    return null;
  }

  async generate(req: LLMRequest): Promise<LLMResult> {
    const resolved = this.resolve(req.role);
    if (!resolved) {
      throw new NoProviderConfiguredError();
    }

    const text = await this.callProvider(resolved, {
      systemPrompt: req.systemPrompt,
      messages: req.messages,
      temperature: req.temperature ?? resolved.temperature,
      maxOutputTokens: req.maxOutputTokens ?? resolved.maxOutputTokens,
      jsonMode: req.jsonMode,
      signal: req.signal,
    });

    return {
      text,
      provider: resolved.provider,
      model: resolved.model,
    };
  }

  async testProvider(req: ProviderTestRequest): Promise<ProviderTestResponse> {
    if (!isAIProviderId(req.provider)) {
      return {
        ok: false,
        provider: req.provider,
        message: '未対応のプロバイダです。',
      };
    }
    const meta = PROVIDER_META[req.provider];
    const settings = this.db.getStoredSettings();
    const stored = settings.providers[req.provider];
    const apiKey =
      (req.apiKey !== undefined && req.apiKey.trim().length > 0 ? req.apiKey.trim() : stored.apiKey) ?? '';
    const baseUrl =
      (req.baseUrl !== undefined && req.baseUrl.trim().length > 0 ? req.baseUrl.trim() : stored.baseUrl) ??
      meta.defaultBaseUrl;
    const model = req.model?.trim() || defaultModelFor(req.provider, stored);

    if (meta.requiresApiKey && !apiKey) {
      return {
        ok: false,
        provider: req.provider,
        model,
        message: 'APIキーが入力されていません。',
      };
    }
    if (meta.requiresBaseUrl && (!baseUrl || baseUrl.includes('<'))) {
      return {
        ok: false,
        provider: req.provider,
        model,
        message: '有効なエンドポイントURLが入力されていません。',
      };
    }

    const started = Date.now();
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20_000);
      try {
        await this.callProvider(
          { provider: req.provider, model, apiKey, baseUrl },
          {
            messages: [{ role: 'user', content: 'Reply with "OK".' }],
            maxOutputTokens: 16,
            temperature: 0,
            signal: controller.signal,
          },
        );
      } finally {
        clearTimeout(timeout);
      }
      return {
        ok: true,
        provider: req.provider,
        model,
        latencyMs: Date.now() - started,
        message: `接続に成功しました（${model}）`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        provider: req.provider,
        model,
        latencyMs: Date.now() - started,
        message: `接続に失敗しました: ${msg}`,
      };
    }
  }

  async listProviderModels(req: ProviderModelsRequest): Promise<ProviderModelsResponse> {
    if (!isAIProviderId(req.provider)) {
      return {
        ok: false,
        provider: req.provider,
        models: [],
        message: '未対応のプロバイダです。',
      };
    }
    const meta = PROVIDER_META[req.provider];
    if (!meta.supportsModelDiscovery) {
      return {
        ok: true,
        provider: req.provider,
        models: [...meta.defaultModels],
        message: '推奨モデル一覧を表示しています。カスタムモデルIDも直接指定できます。',
      };
    }

    const settings = this.db.getStoredSettings();
    const stored = settings.providers[req.provider];
    const apiKey =
      (req.apiKey !== undefined && req.apiKey.trim().length > 0 ? req.apiKey.trim() : stored.apiKey) ?? '';
    const baseUrl =
      (req.baseUrl !== undefined && req.baseUrl.trim().length > 0 ? req.baseUrl.trim() : stored.baseUrl) ??
      meta.defaultBaseUrl ??
      '';

    if (meta.requiresApiKey && !apiKey) {
      return {
        ok: false,
        provider: req.provider,
        models: [],
        message: 'APIキーが入力されていません。',
      };
    }
    if (meta.requiresBaseUrl && (!baseUrl.trim() || baseUrl.includes('<'))) {
      return {
        ok: false,
        provider: req.provider,
        models: [],
        message: '有効なエンドポイントURLが入力されていません。',
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const models = await this.fetchModelsForProvider(
        req.provider,
        baseUrl.trim(),
        apiKey,
        controller.signal,
      );
      return {
        ok: true,
        provider: req.provider,
        models,
        message:
          models.length > 0
            ? `${models.length}件のモデルを取得しました。`
            : 'モデルが見つかりませんでした。カスタムモデルIDを直接入力することもできます。',
      };
    } catch (err) {
      return {
        ok: false,
        provider: req.provider,
        models: [],
        message: formatDiscoveryError(err),
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchModelsForProvider(
    provider: AIProviderId,
    rawBaseUrl: string,
    apiKey: string,
    signal: AbortSignal,
  ): Promise<string[]> {
    const meta = PROVIDER_META[provider];
    const cleanBase = rawBaseUrl.replace(/\/+$/, '');

    if (meta.protocol === 'gemini') {
      const url = `${cleanBase}/v1beta/models?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { method: 'GET', signal });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(formatHttpDiscoveryError(res.status, meta.label, body));
      }
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const ids = (data.models ?? [])
        .filter((m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent'),
        )
        .map((m) => (typeof m.name === 'string' ? m.name.replace(/^models\//, '') : ''));
      return finalizeModelIds(ids);
    }

    if (meta.protocol === 'anthropic') {
      const url = `${cleanBase}/v1/models`;
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(formatHttpDiscoveryError(res.status, meta.label, body));
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      return finalizeModelIds((data.data ?? []).map((m) => m.id));
    }

    if (provider === 'ollama') {
      const origin = extractOriginForOllama(cleanBase);
      try {
        const tagsRes = await fetch(`${origin}/api/tags`, { method: 'GET', signal });
        if (tagsRes.ok) {
          const data = (await tagsRes.json()) as { models?: Array<{ name?: string }> };
          const ids = finalizeModelIds((data.models ?? []).map((m) => m.name));
          if (ids.length > 0) return ids;
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        // Fall through to OpenAI-compatible /models endpoint
      }
    }

    const modelsBase = cleanBase.replace(/\/chat\/completions$/i, '');
    const url = `${modelsBase}/models`;
    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    if (provider === 'openrouter') {
      headers['HTTP-Referer'] = 'https://mio.local';
      headers['X-Title'] = 'Mio';
    }
    const res = await fetch(url, { method: 'GET', headers, signal });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(formatHttpDiscoveryError(res.status, meta.label, body));
    }
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    return finalizeModelIds((data.data ?? []).map((m) => m.id));
  }

  private async callProvider(
    resolved: ResolvedProvider,
    opts: Omit<LLMRequest, 'role'>,
  ): Promise<string> {
    const protocol = PROVIDER_META[resolved.provider].protocol;
    switch (protocol) {
      case 'gemini':
        return this.callGemini(resolved, opts);
      case 'anthropic':
        return this.callAnthropic(resolved, opts);
      case 'azure_openai':
        return this.callAzureOpenAI(resolved, opts);
      case 'openai':
        return this.callOpenAICompatible(resolved, opts);
    }
  }

  private async callGemini(
    resolved: ResolvedProvider,
    opts: Omit<LLMRequest, 'role'>,
  ): Promise<string> {
    const base = (resolved.baseUrl?.trim() || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    const model = encodeURIComponent(resolved.model);
    const url = `${base}/v1beta/models/${model}:generateContent?key=${encodeURIComponent(resolved.apiKey)}`;

    const contents = opts.messages.map((m) => {
      const parts: Record<string, unknown>[] = [{ text: m.content }];
      if (m.images) {
        for (const img of m.images) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType,
              data: img.base64Data,
            },
          });
        }
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });

    const generationConfig: Record<string, unknown> = {};
    if (opts.temperature !== undefined) generationConfig.temperature = opts.temperature;
    if (opts.maxOutputTokens !== undefined) generationConfig.maxOutputTokens = opts.maxOutputTokens;
    if (opts.jsonMode) generationConfig.responseMimeType = 'application/json';

    const payload: Record<string, unknown> = { contents };
    if (opts.systemPrompt) {
      payload.systemInstruction = { parts: [{ text: opts.systemPrompt }] };
    }
    if (Object.keys(generationConfig).length > 0) {
      payload.generationConfig = generationConfig;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: opts.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new AppError('PROVIDER_ERROR', `Gemini API error (${res.status}): ${errBody.slice(0, 300)}`, 502);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const text = parts.map((p) => p.text ?? '').join('').trim();
    if (!text) {
      throw new AppError('PROVIDER_ERROR', 'Gemini API returned an empty response.', 502);
    }
    return text;
  }

  private async callAnthropic(
    resolved: ResolvedProvider,
    opts: Omit<LLMRequest, 'role'>,
  ): Promise<string> {
    const base = (resolved.baseUrl?.trim() || 'https://api.anthropic.com').replace(/\/+$/, '');
    const url = `${base}/v1/messages`;

    const messages = opts.messages.map((m) => {
      if (!m.images || m.images.length === 0) {
        return { role: m.role, content: m.content };
      }
      const contentBlocks: Record<string, unknown>[] = m.images.map((img) => ({
        type: 'image',
        source: {
          type: 'base64',
          media_type: img.mimeType,
          data: img.base64Data,
        },
      }));
      contentBlocks.push({ type: 'text', text: m.content });
      return { role: m.role, content: contentBlocks };
    });

    const payload: Record<string, unknown> = {
      model: resolved.model,
      max_tokens: opts.maxOutputTokens ?? 4096,
      messages,
    };
    if (opts.systemPrompt) payload.system = opts.systemPrompt;
    if (opts.temperature !== undefined) payload.temperature = opts.temperature;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': resolved.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(payload),
      signal: opts.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new AppError('PROVIDER_ERROR', `Anthropic API error (${res.status}): ${errBody.slice(0, 300)}`, 502);
    }

    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = (data.content ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text ?? '')
      .join('')
      .trim();
    if (!text) {
      throw new AppError('PROVIDER_ERROR', 'Anthropic API returned an empty response.', 502);
    }
    return text;
  }

  private async callOpenAICompatible(
    resolved: ResolvedProvider,
    opts: Omit<LLMRequest, 'role'>,
  ): Promise<string> {
    const meta = PROVIDER_META[resolved.provider];
    const defaultBase = meta.defaultBaseUrl ?? 'https://api.openai.com/v1';
    const base = (resolved.baseUrl?.trim() || defaultBase).replace(/\/+$/, '');
    const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

    const payload: Record<string, unknown> = {
      model: resolved.model,
      messages: buildOpenAIMessages(opts),
    };
    if (opts.temperature !== undefined) payload.temperature = opts.temperature;
    if (opts.maxOutputTokens !== undefined) payload.max_tokens = opts.maxOutputTokens;
    if (opts.jsonMode && meta.supportsJsonMode !== false) {
      payload.response_format = { type: 'json_object' };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (resolved.apiKey) {
      headers.Authorization = `Bearer ${resolved.apiKey}`;
    }
    if (resolved.provider === 'openrouter') {
      headers['HTTP-Referer'] = 'https://mio.local';
      headers['X-Title'] = 'Mio';
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: opts.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new AppError('PROVIDER_ERROR', `${meta.label} API error (${res.status}): ${errBody.slice(0, 300)}`, 502);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    };
    return extractOpenAIText(data, meta.label);
  }

  private async callAzureOpenAI(
    resolved: ResolvedProvider,
    opts: Omit<LLMRequest, 'role'>,
  ): Promise<string> {
    const meta = PROVIDER_META[resolved.provider];
    const rawBase = resolved.baseUrl?.trim() ?? '';
    if (!rawBase || rawBase.includes('<')) {
      throw new AppError('PROVIDER_ERROR', 'Azure OpenAIのエンドポイントURLが正しく設定されていません。', 400);
    }
    const url = buildAzureChatCompletionsUrl(rawBase, resolved.model);

    const payload: Record<string, unknown> = {
      messages: buildOpenAIMessages(opts),
    };
    if (opts.temperature !== undefined) payload.temperature = opts.temperature;
    if (opts.maxOutputTokens !== undefined) payload.max_tokens = opts.maxOutputTokens;
    if (opts.jsonMode && meta.supportsJsonMode !== false) {
      payload.response_format = { type: 'json_object' };
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'api-key': resolved.apiKey,
    };

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: opts.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new AppError('PROVIDER_ERROR', `${meta.label} API error (${res.status}): ${errBody.slice(0, 300)}`, 502);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    };
    return extractOpenAIText(data, meta.label);
  }
}
