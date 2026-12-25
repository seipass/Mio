/**
 * Settings, multi-provider AI configuration, role-based model routing,
 * approval policy, and UI theme contracts (SPEC 6.2 & 8.1).
 */

export type AIProviderId =
  // Major
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'xai'
  | 'deepseek'
  | 'mistral'
  | 'cohere'
  | 'perplexity'
  // Gateway & Fast Inference
  | 'openrouter'
  | 'groq'
  | 'together'
  | 'fireworks'
  | 'cerebras'
  // Enterprise Cloud
  | 'azure_openai'
  | 'bedrock'
  // Local & Custom
  | 'ollama'
  | 'lmstudio'
  | 'openai_compatible';

export const AI_PROVIDER_IDS: readonly AIProviderId[] = [
  'gemini',
  'anthropic',
  'openai',
  'xai',
  'deepseek',
  'mistral',
  'cohere',
  'perplexity',
  'openrouter',
  'groq',
  'together',
  'fireworks',
  'cerebras',
  'azure_openai',
  'bedrock',
  'ollama',
  'lmstudio',
  'openai_compatible',
] as const;

export type ProviderCategory = 'major' | 'gateway' | 'cloud' | 'local';

export const PROVIDER_CATEGORIES: readonly ProviderCategory[] = [
  'major',
  'gateway',
  'cloud',
  'local',
] as const;

export const PROVIDER_CATEGORY_LABELS: Record<ProviderCategory, string> = {
  major: '主要プロバイダ',
  gateway: 'ゲートウェイ / 高速推論',
  cloud: 'エンタープライズクラウド',
  local: 'ローカル / カスタム',
};

export type ProviderProtocol = 'gemini' | 'anthropic' | 'openai' | 'azure_openai';

export type ModelRole =
  | 'mainChat'
  | 'spaceBuilder'
  | 'generalTask'
  | 'spaceSdkLight';

export const MODEL_ROLES: readonly ModelRole[] = [
  'mainChat',
  'spaceBuilder',
  'generalTask',
  'spaceSdkLight',
] as const;

export interface ProviderMeta {
  id: AIProviderId;
  label: string;
  description: string;
  category: ProviderCategory;
  protocol: ProviderProtocol;
  requiresApiKey: boolean;
  requiresBaseUrl: boolean;
  supportsModelDiscovery: boolean;
  supportsJsonMode?: boolean;
  defaultBaseUrl?: string;
  baseUrlPlaceholder?: string;
  defaultModels: string[];
}

export const PROVIDER_META: Record<AIProviderId, ProviderMeta> = {
  // Major
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    description: '高速・マルチモーダル対応。Main Chatや軽量処理にも最適。',
    category: 'major',
    protocol: 'gemini',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    baseUrlPlaceholder: 'https://generativelanguage.googleapis.com',
    defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    description: '自然な対話と高品質なコーディング・スペース設計に強み。',
    category: 'major',
    protocol: 'anthropic',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: false,
    defaultBaseUrl: 'https://api.anthropic.com',
    baseUrlPlaceholder: 'https://api.anthropic.com',
    defaultModels: ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'],
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    description: '汎用性の高い推論・ツール実行・マルチモーダル対応。',
    category: 'major',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.openai.com/v1',
    baseUrlPlaceholder: 'https://api.openai.com/v1',
    defaultModels: ['gpt-5', 'gpt-4.1', 'gpt-4.1-mini', 'o4-mini'],
  },
  xai: {
    id: 'xai',
    label: 'xAI Grok',
    description: 'Grokシリーズ。推論・コーディング・リアルタイム知識に強み。',
    category: 'major',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.x.ai/v1',
    baseUrlPlaceholder: 'https://api.x.ai/v1',
    defaultModels: ['grok-4', 'grok-3', 'grok-3-mini'],
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    description: '高コストパフォーマンスな汎用モデルと推論モデル（R1系）。',
    category: 'major',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    baseUrlPlaceholder: 'https://api.deepseek.com/v1',
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral AI',
    description: 'Mistral Large・Codestral・Magistralなど欧州発の高性能モデル。',
    category: 'major',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    baseUrlPlaceholder: 'https://api.mistral.ai/v1',
    defaultModels: [
      'mistral-large-latest',
      'codestral-latest',
      'magistral-medium-latest',
      'mistral-small-latest',
    ],
  },
  cohere: {
    id: 'cohere',
    label: 'Cohere',
    description: 'エンタープライズ向けのCommand A / Command Rシリーズ。',
    category: 'major',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.cohere.ai/compatibility/v1',
    baseUrlPlaceholder: 'https://api.cohere.ai/compatibility/v1',
    defaultModels: ['command-a-03-2025', 'command-r-plus-08-2024', 'command-r-08-2024'],
  },
  perplexity: {
    id: 'perplexity',
    label: 'Perplexity',
    description: 'Web検索グラウンディング付きのSonarシリーズ。',
    category: 'major',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: false,
    supportsJsonMode: false,
    defaultBaseUrl: 'https://api.perplexity.ai',
    baseUrlPlaceholder: 'https://api.perplexity.ai',
    defaultModels: ['sonar-pro', 'sonar', 'sonar-reasoning-pro'],
  },

  // Gateway & Fast Inference
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    description: '1つのAPIキーで多数のプロバイダ・モデルを横断利用可能。',
    category: 'gateway',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    baseUrlPlaceholder: 'https://openrouter.ai/api/v1',
    defaultModels: [
      'anthropic/claude-sonnet-4.5',
      'google/gemini-2.5-pro',
      'openai/gpt-5',
      'deepseek/deepseek-r1',
    ],
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    description: '超低レイテンシLPU推論。軽量処理や高速応答に最適。',
    category: 'gateway',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    baseUrlPlaceholder: 'https://api.groq.com/openai/v1',
    defaultModels: ['llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'openai/gpt-oss-120b'],
  },
  together: {
    id: 'together',
    label: 'Together AI',
    description: 'Llama・Qwen・DeepSeek等のオープンモデルを高速提供。',
    category: 'gateway',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.together.xyz/v1',
    baseUrlPlaceholder: 'https://api.together.xyz/v1',
    defaultModels: [
      'meta-llama/Llama-3.3-70B-Instruct-Turbo',
      'Qwen/Qwen2.5-72B-Instruct-Turbo',
      'deepseek-ai/DeepSeek-V3',
    ],
  },
  fireworks: {
    id: 'fireworks',
    label: 'Fireworks AI',
    description: '高速・低コストなオープンモデル推論プラットフォーム。',
    category: 'gateway',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.fireworks.ai/inference/v1',
    baseUrlPlaceholder: 'https://api.fireworks.ai/inference/v1',
    defaultModels: [
      'accounts/fireworks/models/deepseek-v3',
      'accounts/fireworks/models/llama-v3p3-70b-instruct',
    ],
  },
  cerebras: {
    id: 'cerebras',
    label: 'Cerebras',
    description: 'ウェハスケールエンジンによる超高速推論。',
    category: 'gateway',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: false,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://api.cerebras.ai/v1',
    baseUrlPlaceholder: 'https://api.cerebras.ai/v1',
    defaultModels: ['llama-3.3-70b', 'qwen-3-32b'],
  },

  // Enterprise Cloud
  azure_openai: {
    id: 'azure_openai',
    label: 'Azure OpenAI',
    description: 'Azure上のOpenAIデプロイメント（URLにリソース名とapi-versionを指定）。',
    category: 'cloud',
    protocol: 'azure_openai',
    requiresApiKey: true,
    requiresBaseUrl: true,
    supportsModelDiscovery: false,
    supportsJsonMode: true,
    defaultBaseUrl:
      'https://<resource>.openai.azure.com/openai/deployments/<deployment>/chat/completions?api-version=2024-10-21',
    baseUrlPlaceholder:
      'https://<resource>.openai.azure.com/openai/deployments/<deployment>/chat/completions?api-version=2024-10-21',
    defaultModels: ['gpt-4.1', 'gpt-4o'],
  },
  bedrock: {
    id: 'bedrock',
    label: 'Amazon Bedrock',
    description: 'AWS BedrockのOpenAI互換エンドポイント（リージョン別URLを指定）。',
    category: 'cloud',
    protocol: 'openai',
    requiresApiKey: true,
    requiresBaseUrl: true,
    supportsModelDiscovery: false,
    supportsJsonMode: true,
    defaultBaseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1',
    baseUrlPlaceholder: 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1',
    defaultModels: ['us.anthropic.claude-sonnet-4-5-v1:0', 'amazon.nova-pro-v1:0'],
  },

  // Local & Custom
  ollama: {
    id: 'ollama',
    label: 'Ollama',
    description: 'ローカル実行のOllamaサーバー（APIキー不要）。',
    category: 'local',
    protocol: 'openai',
    requiresApiKey: false,
    requiresBaseUrl: true,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'http://localhost:11434/v1',
    baseUrlPlaceholder: 'http://localhost:11434/v1',
    defaultModels: ['qwen3:8b', 'llama3.3', 'gemma3:12b'],
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio',
    description: 'ローカル実行のLM Studioサーバー（APIキー不要）。',
    category: 'local',
    protocol: 'openai',
    requiresApiKey: false,
    requiresBaseUrl: true,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'http://localhost:1234/v1',
    baseUrlPlaceholder: 'http://localhost:1234/v1',
    defaultModels: ['local-model'],
  },
  openai_compatible: {
    id: 'openai_compatible',
    label: 'その他 OpenAI互換API',
    description: 'vLLM / LiteLLM / 独自ゲートウェイ等のOpenAI互換エンドポイント。',
    category: 'local',
    protocol: 'openai',
    requiresApiKey: false,
    requiresBaseUrl: true,
    supportsModelDiscovery: true,
    supportsJsonMode: true,
    defaultBaseUrl: 'http://localhost:8000/v1',
    baseUrlPlaceholder: 'http://localhost:8000/v1',
    defaultModels: [],
  },
};

export interface RoleMeta {
  role: ModelRole;
  label: string;
  description: string;
}

export const ROLE_META: Record<ModelRole, RoleMeta> = {
  mainChat: {
    role: 'mainChat',
    label: 'Main Chat / サイドチャット',
    description: '対話品質・記憶活用・自然な受け答え重視',
  },
  spaceBuilder: {
    role: 'spaceBuilder',
    label: 'スペース作成・改修',
    description: 'コーディング・UI設計品質重視',
  },
  generalTask: {
    role: 'generalTask',
    label: '一般作業・ブラウザ操作',
    description: 'ツール実行・マルチモーダル認識重視',
  },
  spaceSdkLight: {
    role: 'spaceSdkLight',
    label: 'スペース内AI（軽量処理）',
    description: '高速・低コスト重視',
  },
};

/** Public provider configuration returned to the client (API key is always masked). */
export interface AIProviderConfig {
  id: AIProviderId;
  enabled: boolean;
  /** Whether a real API key is currently stored on the server. */
  hasApiKey: boolean;
  /** Masked preview such as "sk-••••abcd" (never the raw secret). */
  apiKeyMasked: string | null;
  /** Custom base URL (required for openai_compatible, optional override otherwise). */
  baseUrl?: string;
  /** User-added custom model IDs in addition to defaults. */
  customModels?: string[];
}

/** Provider update payload sent from client (omit apiKey to keep existing value, pass "" to clear). */
export interface AIProviderUpdate {
  enabled?: boolean;
  apiKey?: string;
  baseUrl?: string;
  customModels?: string[];
}

export interface ModelRouteConfig {
  provider: AIProviderId;
  model: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export type ApprovalPolicy = 'balanced' | 'cautious' | 'autonomous';

export const APPROVAL_POLICIES: readonly ApprovalPolicy[] = [
  'balanced',
  'cautious',
  'autonomous',
] as const;

export interface ApprovalConfig {
  /**
   * - balanced:   標準（段階的承認）— 読み取り・安全な作成は自律、破壊的・外部影響のみ確認
   * - cautious:   慎重モード — 状態変更操作は原則すべて事前確認
   * - autonomous: 自律寄りモード — 重大な削除・決済など最小限のみ確認
   */
  policy: ApprovalPolicy;
  /** Optional directory allow-list restricting PC task operations. Empty means unrestricted. */
  allowedDirs: string[];
}

export type ThemeMode = 'light' | 'dark' | 'system';

export const THEME_MODES: readonly ThemeMode[] = [
  'light',
  'dark',
  'system',
] as const;

export interface BrowserConfig {
  /** Enables disposable browser subagent control via CDP. */
  enabled: boolean;
  /** Chrome DevTools Protocol HTTP endpoint (e.g. "http://127.0.0.1:9222"). */
  cdpUrl: string;
}

export interface BrowserLaunchHints {
  linux: string;
  macos: string;
  windows: string;
}

export interface BrowserStatusResponse {
  connected: boolean;
  browserVersion?: string;
  webSocketUrl?: string;
  openTabsCount?: number;
  error?: string;
  launchHints: BrowserLaunchHints;
}

export const DEFAULT_BROWSER_CDP_URL = 'http://127.0.0.1:9222';

export const DEFAULT_BROWSER_LAUNCH_HINTS: BrowserLaunchHints = {
  linux: 'google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.config/google-chrome-mio"',
  macos: '"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9222 --user-data-dir="$HOME/Library/Application Support/Google/Chrome-Mio"',
  windows: '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --remote-debugging-port=9222 --user-data-dir="%LOCALAPPDATA%\\Google\\Chrome-Mio"',
};

export interface AppSettings {
  theme: ThemeMode;
  locale: 'ja';
  providers: Record<AIProviderId, AIProviderConfig>;
  modelRoutes: Record<ModelRole, ModelRouteConfig>;
  approval: ApprovalConfig;
  /** Browser automation (CDP) connection configuration. */
  browser?: BrowserConfig;
  /** Whether to show subtle developer/debug logs option inside Settings. */
  debugLogsEnabled: boolean;
}

export interface UpdateSettingsRequest {
  theme?: ThemeMode;
  providers?: Partial<Record<AIProviderId, AIProviderUpdate>>;
  modelRoutes?: Partial<Record<ModelRole, ModelRouteConfig>>;
  approval?: Partial<ApprovalConfig>;
  browser?: Partial<BrowserConfig>;
  debugLogsEnabled?: boolean;
}

export interface ProviderTestRequest {
  provider: AIProviderId;
  model?: string;
  /** Optional unsaved key/baseUrl to test before saving. */
  apiKey?: string;
  baseUrl?: string;
}

export interface ProviderTestResponse {
  ok: boolean;
  provider: AIProviderId;
  model?: string;
  latencyMs?: number;
  message: string;
}

export interface ProviderModelsRequest {
  provider: AIProviderId;
  /** Optional unsaved key/baseUrl to discover models before saving. */
  apiKey?: string;
  baseUrl?: string;
}

export interface ProviderModelsResponse {
  ok: boolean;
  provider: AIProviderId;
  models: string[];
  message: string;
}

function createDefaultProviders(): Record<AIProviderId, AIProviderConfig> {
  const providers = {} as Record<AIProviderId, AIProviderConfig>;
  for (const id of AI_PROVIDER_IDS) {
    const meta = PROVIDER_META[id];
    const hasConcreteDefaultUrl =
      meta.requiresBaseUrl &&
      meta.defaultBaseUrl !== undefined &&
      !meta.defaultBaseUrl.includes('<');
    providers[id] = {
      id,
      enabled: false,
      hasApiKey: false,
      apiKeyMasked: null,
      ...(hasConcreteDefaultUrl ? { baseUrl: meta.defaultBaseUrl } : {}),
      customModels: [],
    };
  }
  return providers;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'system',
  locale: 'ja',
  providers: createDefaultProviders(),
  modelRoutes: {
    mainChat: { provider: 'gemini', model: 'gemini-2.5-flash' },
    spaceBuilder: { provider: 'gemini', model: 'gemini-2.5-pro' },
    generalTask: { provider: 'gemini', model: 'gemini-2.5-flash' },
    spaceSdkLight: { provider: 'gemini', model: 'gemini-2.5-flash' },
  },
  approval: {
    policy: 'balanced',
    allowedDirs: [],
  },
  browser: {
    enabled: true,
    cdpUrl: DEFAULT_BROWSER_CDP_URL,
  },
  debugLogsEnabled: false,
};
