import {
  API_ROUTES,
  type ApiErrorResponse,
  type CancelTaskResponse,
  type ClearDebugLogsResponse,
  type DeleteSpaceResponse,
  type DeleteScheduleResponse,
  type DeleteIntegrationResponse,
  type DeleteThreadResponse,
  type GetAuthStatusResponse,
  type GetBrowserStatusResponse,
  type GetPersonaFileResponse,
  type GetSettingsResponse,
  type GetSpaceResponse,
  type IntegrationId,
  type ListDebugLogsResponse,
  type ListIntegrationsResponse,
  type ListMessagesResponse,
  type ListPersonaFilesResponse,
  type ListSchedulesResponse,
  type ListSpaceSnapshotsResponse,
  type ListSpacesResponse,
  type ListTasksResponse,
  type ListThreadsResponse,
  type PatchIntegrationRequest,
  type PatchIntegrationResponse,
  type PatchScheduleRequest,
  type PatchScheduleResponse,
  type PatchSpaceRequest,
  type PatchSpaceResponse,
  type PatchThreadRequest,
  type PatchThreadResponse,
  type PersonaFileKey,
  type PostAuthLoginRequest,
  type PostAuthLoginResponse,
  type PostAuthLogoutResponse,
  type PostAuthSetupRequest,
  type PostAuthSetupResponse,
  type PostChangePasswordRequest,
  type PostChangePasswordResponse,
  type PostCreateSpaceSnapshotRequest,
  type PostCreateSpaceSnapshotResponse,
  type PostIntegrationRequest,
  type PostIntegrationResponse,
  type PostIntegrationTestRequest,
  type PostIntegrationTestResponse,
  type PostLogoutAllResponse,
  type PostMessageRequest,
  type PostMessageResponse,
  type PostProviderModelsRequest,
  type PostProviderModelsResponse,
  type PostReorderSpacesRequest,
  type PostReorderSpacesResponse,
  type PostRollbackSpaceRequest,
  type PostRollbackSpaceResponse,
  type PostScheduleRequest,
  type PostScheduleResponse,
  type PostScheduleRunResponse,
  type PostSpaceRpcRequest,
  type PostSpaceRpcResponse,
  type PostTestProviderRequest,
  type PostTestProviderResponse,
  type PostThreadRequest,
  type PostThreadResponse,
  type PutPersonaFileRequest,
  type PutPersonaFileResponse,
  type PutSettingsRequest,
  type PutSettingsResponse,
  type ScheduleId,
  type SpaceId,
  type TaskId,
  type ThreadId,
  type UploadAttachmentResponse,
} from '@mio/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

async function request<T>(
  url: string,
  init: RequestInit = {},
  options: { skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers,
  });

  if (res.status === 401 && !options.skipAuthRedirect) {
    onUnauthorized?.();
  }

  if (!res.ok) {
    let code = 'HTTP_ERROR';
    let message = `通信エラーが発生しました (${res.status})`;
    try {
      const data = (await res.json()) as Partial<ApiErrorResponse>;
      if (data?.error?.message) {
        message = data.error.message;
        code = data.error.code ?? code;
      }
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(res.status, code, message);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export const api = {
  // Auth
  getAuthStatus(): Promise<GetAuthStatusResponse> {
    return request(API_ROUTES.authStatus, {}, { skipAuthRedirect: true });
  },
  setupAuth(body: PostAuthSetupRequest): Promise<PostAuthSetupResponse> {
    return request(
      API_ROUTES.authSetup,
      { method: 'POST', body: JSON.stringify(body) },
      { skipAuthRedirect: true }
    );
  },
  login(body: PostAuthLoginRequest): Promise<PostAuthLoginResponse> {
    return request(
      API_ROUTES.authLogin,
      { method: 'POST', body: JSON.stringify(body) },
      { skipAuthRedirect: true }
    );
  },
  logout(): Promise<PostAuthLogoutResponse> {
    return request(API_ROUTES.authLogout, { method: 'POST' }, { skipAuthRedirect: true });
  },
  changePassword(body: PostChangePasswordRequest): Promise<PostChangePasswordResponse> {
    return request(API_ROUTES.authChangePassword, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  logoutAll(): Promise<PostLogoutAllResponse> {
    return request(API_ROUTES.authLogoutAll, { method: 'POST' }, { skipAuthRedirect: true });
  },

  // Browser Automation (Phase 2)
  getBrowserStatus(): Promise<GetBrowserStatusResponse> {
    return request(API_ROUTES.browserStatus);
  },

  // Schedules & Recurring Tasks (Phase 3)
  listSchedules(): Promise<ListSchedulesResponse> {
    return request(API_ROUTES.schedules);
  },
  createSchedule(body: PostScheduleRequest): Promise<PostScheduleResponse> {
    return request(API_ROUTES.schedules, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  updateSchedule(
    scheduleId: ScheduleId,
    body: PatchScheduleRequest
  ): Promise<PatchScheduleResponse> {
    return request(API_ROUTES.schedule(scheduleId), {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
  deleteSchedule(scheduleId: ScheduleId): Promise<DeleteScheduleResponse> {
    return request(API_ROUTES.schedule(scheduleId), { method: 'DELETE' });
  },
  runSchedule(scheduleId: ScheduleId): Promise<PostScheduleRunResponse> {
    return request(API_ROUTES.scheduleRun(scheduleId), { method: 'POST' });
  },

  // External Integrations / Webhooks (Phase 3)
  listIntegrations(): Promise<ListIntegrationsResponse> {
    return request(API_ROUTES.integrations);
  },
  createIntegration(body: PostIntegrationRequest): Promise<PostIntegrationResponse> {
    return request(API_ROUTES.integrations, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  updateIntegration(
    integrationId: IntegrationId,
    body: PatchIntegrationRequest
  ): Promise<PatchIntegrationResponse> {
    return request(API_ROUTES.integration(integrationId), {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
  deleteIntegration(integrationId: IntegrationId): Promise<DeleteIntegrationResponse> {
    return request(API_ROUTES.integration(integrationId), { method: 'DELETE' });
  },
  testIntegration(
    integrationId: IntegrationId,
    body: PostIntegrationTestRequest = {}
  ): Promise<PostIntegrationTestResponse> {
    return request(API_ROUTES.integrationTest(integrationId), {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  // Threads & Messages
  listThreads(): Promise<ListThreadsResponse> {
    return request(API_ROUTES.threads);
  },
  createThread(body: PostThreadRequest): Promise<PostThreadResponse> {
    return request(API_ROUTES.threads, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  updateThread(threadId: ThreadId, body: PatchThreadRequest): Promise<PatchThreadResponse> {
    return request(API_ROUTES.thread(threadId), {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
  deleteThread(threadId: ThreadId): Promise<DeleteThreadResponse> {
    return request(API_ROUTES.thread(threadId), { method: 'DELETE' });
  },
  listMessages(threadId: ThreadId, limit = 100, cursor?: string): Promise<ListMessagesResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor) params.set('cursor', cursor);
    return request(`${API_ROUTES.threadMessages(threadId)}?${params.toString()}`);
  },
  sendMessage(threadId: ThreadId, body: PostMessageRequest): Promise<PostMessageResponse> {
    return request(API_ROUTES.threadMessages(threadId), {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  // Attachments
  async uploadAttachment(file: File): Promise<UploadAttachmentResponse> {
    const form = new FormData();
    form.append('file', file);
    return request(API_ROUTES.attachments, {
      method: 'POST',
      body: form,
    });
  },

  // Active Tasks
  listTasks(): Promise<ListTasksResponse> {
    return request(API_ROUTES.tasks);
  },
  cancelTask(taskId: TaskId): Promise<CancelTaskResponse> {
    return request(API_ROUTES.taskCancel(taskId), { method: 'POST' });
  },

  // Persona & Memory
  listPersonaFiles(): Promise<ListPersonaFilesResponse> {
    return request(API_ROUTES.persona);
  },
  getPersonaFile(key: PersonaFileKey): Promise<GetPersonaFileResponse> {
    return request(API_ROUTES.personaFile(key));
  },
  updatePersonaFile(
    key: PersonaFileKey,
    body: PutPersonaFileRequest
  ): Promise<PutPersonaFileResponse> {
    return request(API_ROUTES.personaFile(key), {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  // Settings & Providers
  getSettings(): Promise<GetSettingsResponse> {
    return request(API_ROUTES.settings);
  },
  updateSettings(body: PutSettingsRequest): Promise<PutSettingsResponse> {
    return request(API_ROUTES.settings, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },
  testProvider(body: PostTestProviderRequest): Promise<PostTestProviderResponse> {
    return request(API_ROUTES.settingsTestProvider, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  listProviderModels(body: PostProviderModelsRequest): Promise<PostProviderModelsResponse> {
    return request(API_ROUTES.settingsProviderModels, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  // Spaces
  listSpaces(includeArchived = true): Promise<ListSpacesResponse> {
    const qs = includeArchived ? '?includeArchived=true' : '';
    return request(`${API_ROUTES.spaces}${qs}`);
  },
  getSpace(spaceId: SpaceId): Promise<GetSpaceResponse> {
    return request(API_ROUTES.space(spaceId));
  },
  updateSpace(spaceId: SpaceId, body: PatchSpaceRequest): Promise<PatchSpaceResponse> {
    return request(API_ROUTES.space(spaceId), {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
  deleteSpace(spaceId: SpaceId): Promise<DeleteSpaceResponse> {
    return request(API_ROUTES.space(spaceId), { method: 'DELETE' });
  },
  reorderSpaces(body: PostReorderSpacesRequest): Promise<PostReorderSpacesResponse> {
    return request(API_ROUTES.spacesReorder, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  listSpaceSnapshots(spaceId: SpaceId): Promise<ListSpaceSnapshotsResponse> {
    return request(API_ROUTES.spaceSnapshots(spaceId));
  },
  createSpaceSnapshot(
    spaceId: SpaceId,
    body: PostCreateSpaceSnapshotRequest = {}
  ): Promise<PostCreateSpaceSnapshotResponse> {
    return request(API_ROUTES.spaceSnapshots(spaceId), {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  rollbackSpace(
    spaceId: SpaceId,
    body: PostRollbackSpaceRequest
  ): Promise<PostRollbackSpaceResponse> {
    return request(API_ROUTES.spaceRollback(spaceId), {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  spaceRpc(spaceId: SpaceId, body: PostSpaceRpcRequest): Promise<PostSpaceRpcResponse> {
    return request(API_ROUTES.spaceRpc(spaceId), {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  // Debug Logs (Isolated Developer Tab only)
  listDebugLogs(limit = 200): Promise<ListDebugLogsResponse> {
    return request(`${API_ROUTES.debugLogs}?limit=${limit}`);
  },
  clearDebugLogs(): Promise<ClearDebugLogsResponse> {
    return request(API_ROUTES.debugLogs, { method: 'DELETE' });
  },
};
