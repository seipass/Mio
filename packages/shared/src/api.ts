/**
 * Canonical REST API route constants and request/response types for Mio Phase 1.
 */

import type {
  AuthLoginRequest,
  AuthLogoutResponse,
  AuthSessionResponse,
  AuthSetupRequest,
  AuthStatus,
  ChangePasswordRequest,
  LogoutAllResponse,
} from './auth.js';
import type {
  ActiveTaskStatus,
  AttachmentBlock,
  ChatMessage,
  CreateThreadRequest,
  SendMessageRequest,
  Thread,
  UpdateThreadRequest,
} from './chat.js';
import type {
  AttachmentId,
  OkResponse,
  PaginatedResponse,
  PersonaKeyParam,
  SnapshotId,
  SpaceId,
  TaskId,
  ThreadId,
} from './api_params.js';
import type { DebugLogEntry } from './events.js';
import type {
  CreateIntegrationRequest,
  CreateIntegrationResponse,
  IntegrationId,
  IntegrationRecord,
  TriggerIntegrationRequest,
  TriggerIntegrationResponse,
  UpdateIntegrationRequest,
} from './integrations.js';
import type {
  PersonaFile,
  PersonaFileKey,
  UpdatePersonaFileRequest,
} from './persona.js';
import type {
  CreateScheduleRequest,
  ScheduleId,
  ScheduleRecord,
  ScheduleRunResponse,
  UpdateScheduleRequest,
} from './schedules.js';
import type {
  AppSettings,
  BrowserStatusResponse,
  ProviderModelsRequest,
  ProviderModelsResponse,
  ProviderTestRequest,
  ProviderTestResponse,
  UpdateSettingsRequest,
} from './settings.js';
import type {
  ReorderSpacesRequest,
  RollbackSpaceRequest,
  SpaceDataAggregateRequest,
  SpaceDataAggregateResult,
  SpaceDataItem,
  SpaceDataMutation,
  SpaceDataQuery,
  SpaceRecord,
  SpaceRpcHttpRequest,
  SpaceRpcHttpResponse,
  SpaceSnapshot,
  SpaceSummary,
  SpaceTriggerRecord,
  SpaceTriggerRegistration,
  UpdateSpaceMetaRequest,
} from './spaces.js';

export const API_BASE = '/api';
export const WS_PATH = '/api/ws';
export const SSE_PATH = '/api/events';

export const API_ROUTES = {
  // Health
  health: `${API_BASE}/health`,

  // Auth
  authStatus: `${API_BASE}/auth/status`,
  authSetup: `${API_BASE}/auth/setup`,
  authLogin: `${API_BASE}/auth/login`,
  authLogout: `${API_BASE}/auth/logout`,
  authChangePassword: `${API_BASE}/auth/change-password`,
  authLogoutAll: `${API_BASE}/auth/logout-all`,

  // Browser automation status (Phase 2)
  browserStatus: `${API_BASE}/browser/status`,

  // Schedules & recurring tasks (Phase 3)
  schedules: `${API_BASE}/schedules`,
  schedule: (scheduleId: ScheduleId) =>
    `${API_BASE}/schedules/${encodeURIComponent(scheduleId)}`,
  scheduleRun: (scheduleId: ScheduleId) =>
    `${API_BASE}/schedules/${encodeURIComponent(scheduleId)}/run`,

  // External integrations & incoming webhooks (Phase 3)
  integrations: `${API_BASE}/integrations`,
  integration: (integrationId: IntegrationId) =>
    `${API_BASE}/integrations/${encodeURIComponent(integrationId)}`,
  integrationTest: (integrationId: IntegrationId) =>
    `${API_BASE}/integrations/${encodeURIComponent(integrationId)}/test`,
  integrationWebhook: (integrationId: IntegrationId) =>
    `${API_BASE}/integrations/${encodeURIComponent(integrationId)}/webhook`,

  // Threads & Chat
  threads: `${API_BASE}/threads`,
  thread: (threadId: ThreadId) => `${API_BASE}/threads/${encodeURIComponent(threadId)}`,
  threadMessages: (threadId: ThreadId) =>
    `${API_BASE}/threads/${encodeURIComponent(threadId)}/messages`,

  // Attachments
  attachments: `${API_BASE}/attachments`,
  attachment: (attachmentId: AttachmentId) =>
    `${API_BASE}/attachments/${encodeURIComponent(attachmentId)}`,

  // Active Background Tasks
  tasks: `${API_BASE}/tasks`,
  taskCancel: (taskId: TaskId) =>
    `${API_BASE}/tasks/${encodeURIComponent(taskId)}/cancel`,

  // Persona & Memory
  persona: `${API_BASE}/persona`,
  personaFile: (key: PersonaKeyParam) =>
    `${API_BASE}/persona/${encodeURIComponent(key)}`,

  // Settings & AI Providers
  settings: `${API_BASE}/settings`,
  settingsTestProvider: `${API_BASE}/settings/providers/test`,
  settingsProviderModels: `${API_BASE}/settings/providers/models`,

  // Spaces & Sandbox Host
  spaces: `${API_BASE}/spaces`,
  spacesReorder: `${API_BASE}/spaces/reorder`,
  space: (spaceId: SpaceId) => `${API_BASE}/spaces/${encodeURIComponent(spaceId)}`,
  spaceSnapshots: (spaceId: SpaceId) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/snapshots`,
  spaceRollback: (spaceId: SpaceId) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/rollback`,
  spaceSnapshotDelete: (spaceId: SpaceId, snapshotId: SnapshotId) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/snapshots/${encodeURIComponent(snapshotId)}`,
  spaceDataQuery: (spaceId: SpaceId) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/data/query`,
  spaceDataAggregate: (spaceId: SpaceId) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/data/aggregate`,
  spaceDataMutate: (spaceId: SpaceId) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/data/mutate`,
  spaceTriggers: (spaceId: SpaceId) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/triggers`,
  spaceTrigger: (spaceId: SpaceId, triggerId: string) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/triggers/${encodeURIComponent(triggerId)}`,
  spaceRpc: (spaceId: SpaceId) =>
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/rpc`,
  spaceSandboxBase: (spaceId: SpaceId) =>
    `/spaces-sandbox/${encodeURIComponent(spaceId)}/`,

  // Isolated Debug Logs (Settings -> Developer)
  debugLogs: `${API_BASE}/debug/logs`,
} as const;

// ---------------------------------------------------------------------------
// Endpoint Request / Response Aliases
// ---------------------------------------------------------------------------

export interface HealthResponse {
  ok: true;
  version: string;
  uptimeSeconds: number;
}

// Auth
export type GetAuthStatusResponse = AuthStatus;
export type PostAuthSetupRequest = AuthSetupRequest;
export type PostAuthSetupResponse = AuthSessionResponse;
export type PostAuthLoginRequest = AuthLoginRequest;
export type PostAuthLoginResponse = AuthSessionResponse;
export type PostAuthLogoutResponse = AuthLogoutResponse;
export type PostChangePasswordRequest = ChangePasswordRequest;
export type PostChangePasswordResponse = OkResponse;
export type PostLogoutAllResponse = LogoutAllResponse;

// Browser (Phase 2)
export type GetBrowserStatusResponse = BrowserStatusResponse;

// Schedules (Phase 3)
export interface ListSchedulesResponse {
  schedules: ScheduleRecord[];
}
export type PostScheduleRequest = CreateScheduleRequest;
export interface PostScheduleResponse {
  schedule: ScheduleRecord;
}
export type GetScheduleResponse = {
  schedule: ScheduleRecord;
};
export type PatchScheduleRequest = UpdateScheduleRequest;
export interface PatchScheduleResponse {
  schedule: ScheduleRecord;
}
export type DeleteScheduleResponse = OkResponse;
export type PostScheduleRunResponse = ScheduleRunResponse;

// Integrations (Phase 3)
export interface ListIntegrationsResponse {
  integrations: IntegrationRecord[];
}
export type PostIntegrationRequest = CreateIntegrationRequest;
export type PostIntegrationResponse = CreateIntegrationResponse;
export interface GetIntegrationResponse {
  integration: IntegrationRecord;
}
export type PatchIntegrationRequest = UpdateIntegrationRequest;
export interface PatchIntegrationResponse {
  integration: IntegrationRecord;
  /** Included only when rotateSecret: true is requested. */
  webhookSecret?: string;
}
export type DeleteIntegrationResponse = OkResponse;
export type PostIntegrationTestRequest = TriggerIntegrationRequest;
export type PostIntegrationTestResponse = TriggerIntegrationResponse;
export type PostIntegrationWebhookRequest = TriggerIntegrationRequest;
export type PostIntegrationWebhookResponse = TriggerIntegrationResponse;

// Threads & Messages
export interface ListThreadsResponse {
  threads: Thread[];
}
export type PostThreadRequest = CreateThreadRequest;
export interface PostThreadResponse {
  thread: Thread;
}
export interface GetThreadResponse {
  thread: Thread;
}
export type PatchThreadRequest = UpdateThreadRequest;
export interface PatchThreadResponse {
  thread: Thread;
}
export type DeleteThreadResponse = OkResponse;

export type ListMessagesResponse = PaginatedResponse<ChatMessage>;
export type PostMessageRequest = SendMessageRequest;
export interface PostMessageResponse {
  userMessage: ChatMessage;
  /** Initial assistant placeholder message (when streaming begins immediately). */
  assistantMessage?: ChatMessage;
}

// Attachments
export interface UploadAttachmentResponse {
  attachment: AttachmentBlock;
}

// Tasks
export interface ListTasksResponse {
  tasks: ActiveTaskStatus[];
}
export interface CancelTaskResponse {
  ok: true;
  task: ActiveTaskStatus;
}

// Persona
export interface ListPersonaFilesResponse {
  files: PersonaFile[];
}
export interface GetPersonaFileResponse {
  file: PersonaFile;
}
export type PutPersonaFileRequest = UpdatePersonaFileRequest;
export interface PutPersonaFileResponse {
  file: PersonaFile;
}

// Settings
export interface GetSettingsResponse {
  settings: AppSettings;
}
export type PutSettingsRequest = UpdateSettingsRequest;
export interface PutSettingsResponse {
  settings: AppSettings;
}
export type PostTestProviderRequest = ProviderTestRequest;
export type PostTestProviderResponse = ProviderTestResponse;
export type PostProviderModelsRequest = ProviderModelsRequest;
export type PostProviderModelsResponse = ProviderModelsResponse;

// Spaces
export interface ListSpacesResponse {
  spaces: SpaceSummary[];
}
export interface GetSpaceResponse {
  space: SpaceRecord;
}
export type PatchSpaceRequest = UpdateSpaceMetaRequest;
export interface PatchSpaceResponse {
  space: SpaceRecord;
}
export type DeleteSpaceResponse = OkResponse;
export type PostReorderSpacesRequest = ReorderSpacesRequest;
export interface PostReorderSpacesResponse {
  spaces: SpaceSummary[];
}

export interface ListSpaceSnapshotsResponse {
  snapshots: SpaceSnapshot[];
}
export interface PostCreateSpaceSnapshotRequest {
  label?: string;
}
export interface PostCreateSpaceSnapshotResponse {
  snapshot: SpaceSnapshot;
}
export type PostRollbackSpaceRequest = RollbackSpaceRequest;
export interface PostRollbackSpaceResponse {
  space: SpaceRecord;
  restoredSnapshot: SpaceSnapshot;
}

export type PostSpaceDataQueryRequest = SpaceDataQuery;
export interface PostSpaceDataQueryResponse {
  items: SpaceDataItem[];
}
export type PostSpaceDataAggregateRequest = SpaceDataAggregateRequest;
export type PostSpaceDataAggregateResponse = SpaceDataAggregateResult;
export type PostSpaceDataMutateRequest = SpaceDataMutation;
export interface PostSpaceDataMutateResponse {
  result: SpaceDataItem | { deleted: true; id: string };
}

export interface ListSpaceTriggersResponse {
  triggers: SpaceTriggerRecord[];
}
export type PostSpaceTriggerRequest = SpaceTriggerRegistration;
export interface PostSpaceTriggerResponse {
  trigger: SpaceTriggerRecord;
}
export type DeleteSpaceTriggerResponse = OkResponse;

export type PostSpaceRpcRequest = SpaceRpcHttpRequest;
export type PostSpaceRpcResponse = SpaceRpcHttpResponse;

// Debug Logs
export interface ListDebugLogsResponse {
  logs: DebugLogEntry[];
}
export type ClearDebugLogsResponse = OkResponse;

// Re-export PersonaFileKey so callers importing api.ts have it handy
export type { PersonaFileKey };
