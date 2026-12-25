import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import {
  API_ROUTES,
  isAIProviderId,
  isChangePasswordRequest,
  isCreateIntegrationRequest,
  isCreateScheduleRequest,
  isPersonaFileKey,
  isSendMessageRequest,
  isSpaceRpcMethod,
  isTriggerIntegrationRequest,
  isUpdateIntegrationRequest,
  isUpdateScheduleRequest,
  type AuthLoginRequest,
  type AuthSetupRequest,
  type ChangePasswordRequest,
  type CreateIntegrationRequest,
  type CreateScheduleRequest,
  type CreateThreadRequest,
  type HealthResponse,
  type JsonObject,
  type ProviderModelsRequest,
  type ProviderTestRequest,
  type ReorderSpacesRequest,
  type RollbackSpaceRequest,
  type SpaceDataAggregateRequest,
  type SpaceDataMutation,
  type SpaceDataQuery,
  type SpaceRpcHttpRequest,
  type SpaceTriggerRegistration,
  type TriggerIntegrationRequest,
  type UpdateIntegrationRequest,
  type UpdatePersonaFileRequest,
  type UpdateScheduleRequest,
  type UpdateSettingsRequest,
  type UpdateSpaceMetaRequest,
  type UpdateThreadRequest,
  SSE_PATH,
} from '@mio/shared';
import { loadConfig, type ServerConfig } from './config.js';
import { MAIN_THREAD_ID, MainDatabase } from './db/mainDb.js';
import { SpaceDbManager } from './db/spaceDb.js';
import { PersonaManager } from './persona/personaManager.js';
import { AuthService } from './auth/authService.js';
import { AIProviderRouter } from './ai/providerRouter.js';
import { EventBus } from './harness/eventBus.js';
import { PromptLoader } from './harness/promptLoader.js';
import { MainAgent } from './harness/mainAgent.js';
import { SpaceBuilderAgent } from './harness/spaceAgent.js';
import { PcWorkerAgent } from './harness/pcAgent.js';
import { BrowserWorkerAgent } from './harness/browserAgent.js';
import { TriggerWorkerAgent } from './harness/triggerAgent.js';
import { MioHarness } from './harness/harness.js';
import { ApprovalPolicyEvaluator } from './tools/approvalPolicy.js';
import { getBrowserStatus } from './tools/browserCdp.js';
import { SchedulerService } from './scheduler/schedulerService.js';
import { IntegrationService } from './integrations/integrationService.js';
import { SpaceService } from './spaces/spaceService.js';
import { isHtmlSubPath, resolveRequestOrigin, serveSdkAsset, serveSpaceRuntime } from './spaces/spaceRuntime.js';
import { executeSpaceRpc } from './spaces/spaceRpc.js';
import { AppError } from './errors.js';
import { newId } from './utils/ids.js';
import {
  guessMimeType,
  parseMultipartSingleFile,
  readJsonBody,
  readRawBody,
  resolveSafeChildPath,
  sanitizeHeaderFilename,
  sendError,
  sendJson,
} from './utils/http.js';

export interface MioServerInstance {
  server: Server;
  config: ServerConfig;
  db: MainDatabase;
  spaceDbs: SpaceDbManager;
  persona: PersonaManager;
  auth: AuthService;
  ai: AIProviderRouter;
  events: EventBus;
  spaces: SpaceService;
  scheduler: SchedulerService;
  integrations: IntegrationService;
  harness: MioHarness;
  start(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

function decodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

export function createMioServer(overrides: Partial<ServerConfig> = {}): MioServerInstance {
  const config = loadConfig(overrides);
  const db = new MainDatabase(config.mainDbPath);
  const spaceDbs = new SpaceDbManager(config.spacesDir);
  const persona = new PersonaManager(config.personaDir, config.defaultsDir);
  const auth = new AuthService(db, config);
  const ai = new AIProviderRouter(db);
  const events = new EventBus();
  const prompts = new PromptLoader(config.defaultsDir);
  const spaces = new SpaceService(db, spaceDbs, config.spacesDir);
  const policy = new ApprovalPolicyEvaluator(db);
  const scheduler = new SchedulerService(db, events);
  const integrations = new IntegrationService(db, config.skillsDir, config.integrationsDir);
  const mainAgent = new MainAgent(ai, persona, prompts);
  const spaceAgent = new SpaceBuilderAgent(ai, db, prompts);
  const pcAgent = new PcWorkerAgent(ai, prompts, policy);
  const browserAgent = new BrowserWorkerAgent(ai, prompts, policy);
  const triggerAgent = new TriggerWorkerAgent(ai, prompts);
  const harness = new MioHarness({
    db,
    spaceDbs,
    persona,
    ai,
    spaces,
    events,
    mainAgent,
    spaceAgent,
    pcAgent,
    browserAgent,
    triggerAgent,
    scheduler,
    integrations,
    uploadsDir: config.uploadsDir,
  });

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = (req.method ?? 'GET').toUpperCase();
    const rawUrl = req.url ?? '/';
    const url = new URL(rawUrl, 'http://localhost');
    const pathname = url.pathname;

    // Baseline security headers (omit X-Frame-Options: DENY on Space sandbox routes so Mio's own iframe works)
    const isSpaceFrameRoute =
      pathname.startsWith('/spaces-sandbox/') || /^\/spaces\/[^/]+\/runtime(\/|$)/.test(pathname);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!isSpaceFrameRoute) {
      res.setHeader('X-Frame-Options', 'DENY');
    }

    // -----------------------------------------------------------------------
    // 1. Public SDK static assets (no cookies inside sandboxed iframe)
    // -----------------------------------------------------------------------
    if (method === 'GET' && pathname.startsWith('/sdk/')) {
      const fileName = decodeSegment(pathname.slice('/sdk/'.length));
      await serveSdkAsset(config.sdkDistDir, fileName, res);
      return;
    }

    // -----------------------------------------------------------------------
    // 2. Space Sandbox Runtime (supports BOTH /spaces-sandbox/:id/* and /spaces/:id/runtime/*)
    // -----------------------------------------------------------------------
    const sandboxMatch = /^\/spaces-sandbox\/([^/]+)(?:\/(.*))?$/.exec(pathname);
    const runtimeMatch = /^\/spaces\/([^/]+)\/runtime(?:\/(.*))?$/.exec(pathname);
    if (method === 'GET' && (sandboxMatch || runtimeMatch)) {
      const match = sandboxMatch ?? runtimeMatch!;
      const spaceId = decodeSegment(match[1] ?? '');
      const subPath = decodeSegment(match[2] ?? '');
      const origin = resolveRequestOrigin(req);

      if (isHtmlSubPath(subPath)) {
        // HTML entrypoints ALWAYS require authenticated owner session cookie
        auth.requireAuth(req);
        const assetToken = auth.issueSpaceAssetToken(spaceId);
        await serveSpaceRuntime(spaceId, subPath, spaces, db, res, { origin, assetToken });
      } else {
        // Static subresources (JS/CSS/images) accept either owner session cookie
        // OR a valid short-lived capability token scoped strictly to this spaceId
        const capToken = url.searchParams.get('mio_cap');
        const hasValidCap = auth.verifySpaceAssetToken(spaceId, capToken);
        if (!hasValidCap) {
          auth.requireAuth(req);
        }
        await serveSpaceRuntime(spaceId, subPath, spaces, db, res, { origin });
      }
      return;
    }

    // -----------------------------------------------------------------------
    // 3. API Routes
    // -----------------------------------------------------------------------
    if (pathname.startsWith('/api/')) {
      // Public API routes
      if (method === 'GET' && pathname === '/api/health') {
        const body: HealthResponse = {
          ok: true,
          version: config.version,
          uptimeSeconds: Math.floor(process.uptime()),
        };
        sendJson(res, 200, body);
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/status') {
        sendJson(res, 200, auth.getStatus(req));
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/setup') {
        const body = await readJsonBody<AuthSetupRequest>(req, config.maxJsonBodyBytes);
        const session = auth.setup(req, res, body);
        events.emitDebugLog(
          db.appendDebugLog({ level: 'info', source: 'auth', message: 'Owner account initialized.' }),
        );
        sendJson(res, 201, session);
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody<AuthLoginRequest>(req, config.maxJsonBodyBytes);
        const session = auth.login(req, res, body);
        events.emitDebugLog(
          db.appendDebugLog({ level: 'info', source: 'auth', message: 'Owner logged in.' }),
        );
        sendJson(res, 200, session);
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const body = auth.logout(req, res);
        sendJson(res, 200, body);
        return;
      }

      // Public incoming Webhook trigger endpoint (authenticated via X-Mio-Secret or Authorization: Bearer, NOT owner cookie)
      const webhookMatch = /^\/api\/integrations\/([^/]+)\/webhook$/.exec(pathname);
      if (method === 'POST' && webhookMatch) {
        const integrationId = decodeSegment(webhookMatch[1] ?? '');
        const rawSecretHeader = req.headers['x-mio-secret'];
        const rawAuthHeader = req.headers.authorization;
        const secretFromHeader = Array.isArray(rawSecretHeader) ? rawSecretHeader[0] : rawSecretHeader;
        const authStr = Array.isArray(rawAuthHeader) ? rawAuthHeader[0] : rawAuthHeader;
        const bearerSecret =
          typeof authStr === 'string' && authStr.toLowerCase().startsWith('bearer ')
            ? authStr.slice(7).trim()
            : undefined;
        const rec = integrations.verifyWebhookSecret(integrationId, secretFromHeader ?? bearerSecret);
        const body = await readJsonBody<unknown>(req, config.maxJsonBodyBytes);
        const payloadObj = isTriggerIntegrationRequest(body) ? (body as TriggerIntegrationRequest) : {};
        const updated = integrations.markTriggered(integrationId);
        if (updated) {
          events.emit({ type: 'integration.updated', integration: updated });
        }
        const instruction = payloadObj.instruction?.trim() || rec.defaultInstruction;
        const outcome = await harness.executeIntegrationTrigger({
          integrationId: rec.id,
          name: rec.name,
          instruction,
          eventName: payloadObj.event,
          payload: payloadObj.payload,
        });
        sendJson(res, 202, {
          ok: true,
          integrationId: rec.id,
          ...(outcome.taskId ? { taskId: outcome.taskId } : {}),
          message: outcome.silent ? '受信しました（変化なし）' : '受信して処理を実行しました。',
        });
        return;
      }

      // ---- All routes below require authentication ----
      auth.requireAuth(req);

      if (method === 'POST' && pathname === '/api/auth/change-password') {
        const body = await readJsonBody<unknown>(req, config.maxJsonBodyBytes);
        if (!isChangePasswordRequest(body)) {
          throw new AppError('VALIDATION_ERROR', 'currentPassword and newPassword are required.');
        }
        const out = auth.changePassword(req, res, body as ChangePasswordRequest);
        events.emitDebugLog(
          db.appendDebugLog({ level: 'info', source: 'auth', message: 'Owner password changed.' }),
        );
        sendJson(res, 200, out);
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/logout-all') {
        const out = auth.logoutAll(req, res);
        events.emitDebugLog(
          db.appendDebugLog({
            level: 'info',
            source: 'auth',
            message: `Logged out all sessions (${out.revokedSessions}).`,
          }),
        );
        sendJson(res, 200, out);
        return;
      }

      // Browser CDP status (Phase 2)
      if (method === 'GET' && pathname === '/api/browser/status') {
        const settings = db.getStoredSettings();
        const status = await getBrowserStatus(settings.browser.cdpUrl);
        sendJson(res, 200, status);
        return;
      }

      // Schedules & recurring tasks (Phase 3)
      if (pathname === '/api/schedules') {
        if (method === 'GET') {
          sendJson(res, 200, { schedules: scheduler.list() });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody<unknown>(req, config.maxJsonBodyBytes);
          if (!isCreateScheduleRequest(body)) {
            throw new AppError('VALIDATION_ERROR', 'Invalid schedule payload.');
          }
          const schedule = scheduler.create(body as CreateScheduleRequest);
          sendJson(res, 201, { schedule });
          return;
        }
      }

      const scheduleRunMatch = /^\/api\/schedules\/([^/]+)\/run$/.exec(pathname);
      if (method === 'POST' && scheduleRunMatch) {
        const scheduleId = decodeSegment(scheduleRunMatch[1] ?? '');
        const schedule = await scheduler.runNow(scheduleId);
        sendJson(res, 200, {
          ok: true,
          schedule,
          message: schedule.lastSummary ?? '実行しました。',
        });
        return;
      }

      const scheduleMatch = /^\/api\/schedules\/([^/]+)$/.exec(pathname);
      if (scheduleMatch) {
        const scheduleId = decodeSegment(scheduleMatch[1] ?? '');
        if (method === 'GET') {
          sendJson(res, 200, { schedule: scheduler.get(scheduleId) });
          return;
        }
        if (method === 'PATCH') {
          const body = await readJsonBody<unknown>(req, config.maxJsonBodyBytes);
          if (!isUpdateScheduleRequest(body)) {
            throw new AppError('VALIDATION_ERROR', 'Invalid schedule update payload.');
          }
          const schedule = scheduler.update(scheduleId, body as UpdateScheduleRequest);
          sendJson(res, 200, { schedule });
          return;
        }
        if (method === 'DELETE') {
          scheduler.delete(scheduleId);
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      // External Integrations & Webhook Connectors (Phase 3)
      if (pathname === '/api/integrations') {
        if (method === 'GET') {
          sendJson(res, 200, { integrations: integrations.list() });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody<unknown>(req, config.maxJsonBodyBytes);
          if (!isCreateIntegrationRequest(body)) {
            throw new AppError('VALIDATION_ERROR', 'Invalid integration payload.');
          }
          const created = integrations.create(body as CreateIntegrationRequest);
          events.emit({ type: 'integration.updated', integration: created.integration });
          sendJson(res, 201, created);
          return;
        }
      }

      const integrationTestMatch = /^\/api\/integrations\/([^/]+)\/test$/.exec(pathname);
      if (method === 'POST' && integrationTestMatch) {
        const integrationId = decodeSegment(integrationTestMatch[1] ?? '');
        const rec = integrations.get(integrationId);
        const body = await readJsonBody<unknown>(req, config.maxJsonBodyBytes);
        const payloadObj = isTriggerIntegrationRequest(body) ? (body as TriggerIntegrationRequest) : {};
        const updated = integrations.markTriggered(integrationId);
        if (updated) {
          events.emit({ type: 'integration.updated', integration: updated });
        }
        const outcome = await harness.executeIntegrationTrigger({
          integrationId: rec.id,
          name: rec.name,
          instruction: payloadObj.instruction?.trim() || rec.defaultInstruction,
          eventName: payloadObj.event ?? 'test',
          payload: payloadObj.payload,
        });
        sendJson(res, 200, {
          ok: true,
          integrationId: rec.id,
          ...(outcome.taskId ? { taskId: outcome.taskId } : {}),
          message: outcome.summary || 'テスト実行しました。',
        });
        return;
      }

      const integrationMatch = /^\/api\/integrations\/([^/]+)$/.exec(pathname);
      if (integrationMatch) {
        const integrationId = decodeSegment(integrationMatch[1] ?? '');
        if (method === 'GET') {
          sendJson(res, 200, { integration: integrations.get(integrationId) });
          return;
        }
        if (method === 'PATCH') {
          const body = await readJsonBody<unknown>(req, config.maxJsonBodyBytes);
          if (!isUpdateIntegrationRequest(body)) {
            throw new AppError('VALIDATION_ERROR', 'Invalid integration update payload.');
          }
          const resUpd = integrations.update(integrationId, body as UpdateIntegrationRequest);
          events.emit({ type: 'integration.updated', integration: resUpd.integration });
          sendJson(res, 200, resUpd);
          return;
        }
        if (method === 'DELETE') {
          integrations.delete(integrationId);
          events.emit({ type: 'integration.deleted', integrationId });
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      // SSE Real-time Event Stream
      if (method === 'GET' && pathname === SSE_PATH) {
        const includeDebug = url.searchParams.get('debug') === '1';
        events.addSseClient(res, { includeDebug });
        return;
      }

      // Threads
      if (pathname === '/api/threads') {
        if (method === 'GET') {
          sendJson(res, 200, { threads: db.listThreads() });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody<CreateThreadRequest>(req, config.maxJsonBodyBytes);
          const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '新しいチャット';
          const thread = db.createThread({
            kind: 'side',
            title,
            ...(typeof body.spaceId === 'string' && body.spaceId.trim() ? { spaceId: body.spaceId.trim() } : {}),
          });
          events.emit({ type: 'thread.created', thread });
          sendJson(res, 201, { thread });
          return;
        }
      }

      const threadMatch = /^\/api\/threads\/([^/]+)$/.exec(pathname);
      if (threadMatch) {
        const threadId = decodeSegment(threadMatch[1] ?? '');
        if (method === 'GET') {
          const thread = db.getThread(threadId);
          if (!thread) throw new AppError('NOT_FOUND', `Thread '${threadId}' not found.`);
          sendJson(res, 200, { thread });
          return;
        }
        if (method === 'PATCH') {
          const body = await readJsonBody<UpdateThreadRequest>(req, config.maxJsonBodyBytes);
          const updated = db.updateThread(threadId, {
            ...(typeof body.title === 'string' ? { title: body.title.trim() } : {}),
            ...(typeof body.archived === 'boolean' ? { archived: body.archived } : {}),
          });
          if (!updated) throw new AppError('NOT_FOUND', `Thread '${threadId}' not found.`);
          events.emit({ type: 'thread.updated', thread: updated });
          sendJson(res, 200, { thread: updated });
          return;
        }
        if (method === 'DELETE') {
          if (threadId === MAIN_THREAD_ID) {
            throw new AppError('BAD_REQUEST', 'Main Chatは削除できません。');
          }
          const ok = db.deleteThread(threadId);
          if (!ok) throw new AppError('NOT_FOUND', `Thread '${threadId}' not found.`);
          events.emit({ type: 'thread.deleted', threadId });
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      const threadMessagesMatch = /^\/api\/threads\/([^/]+)\/messages$/.exec(pathname);
      if (threadMessagesMatch) {
        const threadId = decodeSegment(threadMessagesMatch[1] ?? '');
        if (method === 'GET') {
          const thread = db.getThread(threadId);
          if (!thread) throw new AppError('NOT_FOUND', `Thread '${threadId}' not found.`);
          const limitRaw = url.searchParams.get('limit');
          const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 100;
          const cursor = url.searchParams.get('cursor') ?? undefined;
          const page = db.listMessages(threadId, {
            limit: Number.isFinite(limit) ? limit : 100,
            cursor,
          });
          sendJson(res, 200, page);
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody<unknown>(req, config.maxJsonBodyBytes);
          if (!isSendMessageRequest(body)) {
            throw new AppError('VALIDATION_ERROR', 'Invalid message payload.');
          }
          const result = harness.handleUserMessage(threadId, body);
          sendJson(res, 201, result);
          return;
        }
      }

      // Attachments
      if (method === 'POST' && pathname === '/api/attachments') {
        await mkdir(config.uploadsDir, { recursive: true });
        const rawContentType = req.headers['content-type'];
        const contentType = Array.isArray(rawContentType) ? (rawContentType[0] ?? '') : (rawContentType ?? '');
        let fileName = 'upload.bin';
        let mimeType = 'application/octet-stream';
        let fileData: Buffer;

        if (contentType.toLowerCase().includes('multipart/form-data')) {
          const raw = await readRawBody(req, config.maxUploadBytes);
          const parsed = parseMultipartSingleFile(raw, contentType);
          fileName = parsed.fileName;
          mimeType = parsed.mimeType;
          fileData = parsed.data;
        } else if (contentType.toLowerCase().includes('application/json')) {
          const json = await readJsonBody<{ name?: string; mimeType?: string; dataBase64?: string }>(
            req,
            config.maxUploadBytes * 2,
          );
          if (!json.dataBase64 || typeof json.dataBase64 !== 'string') {
            throw new AppError('VALIDATION_ERROR', 'dataBase64 is required.');
          }
          fileName = path.basename(json.name || 'upload.bin');
          mimeType = json.mimeType || 'application/octet-stream';
          const base64Clean = json.dataBase64.replace(/^data:[^;]+;base64,/, '');
          fileData = Buffer.from(base64Clean, 'base64');
        } else {
          fileData = await readRawBody(req, config.maxUploadBytes);
          mimeType = contentType.split(';')[0]?.trim() || 'application/octet-stream';
          const headerName = req.headers['x-file-name'];
          if (typeof headerName === 'string' && headerName.trim()) {
            fileName = path.basename(decodeSegment(headerName.trim()));
          }
        }

        if (fileData.length === 0) {
          throw new AppError('VALIDATION_ERROR', 'Uploaded file is empty.');
        }

        const id = newId('att');
        const ext = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
        const storedName = `${id}${ext}`;
        const storagePath = path.join(config.uploadsDir, storedName);
        await writeFile(storagePath, fileData);

        const kind: 'image' | 'file' = mimeType.toLowerCase().startsWith('image/') ? 'image' : 'file';
        const record = db.createAttachment({
          id,
          kind,
          name: fileName,
          mimeType,
          sizeBytes: fileData.length,
          storagePath,
        });
        sendJson(res, 201, { attachment: db.toAttachmentBlock(record) });
        return;
      }

      const attachmentMatch = /^\/api\/attachments\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && attachmentMatch) {
        const attId = decodeSegment(attachmentMatch[1] ?? '');
        const rec = db.getAttachment(attId);
        if (!rec || !existsSync(rec.storagePath)) {
          throw new AppError('NOT_FOUND', `Attachment '${attId}' not found.`);
        }
        const data = await readFile(rec.storagePath);
        res.writeHead(200, {
          'Content-Type': rec.mimeType,
          'Content-Length': data.length,
          'Content-Disposition': `inline; filename="${sanitizeHeaderFilename(rec.name)}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, max-age=3600',
        });
        res.end(data);
        return;
      }

      // Tasks
      if (method === 'GET' && pathname === '/api/tasks') {
        sendJson(res, 200, { tasks: db.listActiveTasks() });
        return;
      }

      const taskCancelMatch = /^\/api\/tasks\/([^/]+)\/cancel$/.exec(pathname);
      if (method === 'POST' && taskCancelMatch) {
        const taskId = decodeSegment(taskCancelMatch[1] ?? '');
        const task = harness.cancelTask(taskId);
        sendJson(res, 200, { ok: true, task });
        return;
      }

      // Persona & Memory
      if (method === 'GET' && pathname === '/api/persona') {
        const files = await persona.readAll();
        sendJson(res, 200, { files });
        return;
      }

      const personaFileMatch = /^\/api\/persona\/([^/]+)$/.exec(pathname);
      if (personaFileMatch) {
        const rawKey = decodeSegment(personaFileMatch[1] ?? '');
        if (!isPersonaFileKey(rawKey)) {
          throw new AppError('NOT_FOUND', `Unknown persona file '${rawKey}'.`);
        }
        if (method === 'GET') {
          const file = await persona.read(rawKey);
          sendJson(res, 200, { file });
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody<UpdatePersonaFileRequest>(req, config.maxJsonBodyBytes);
          if (typeof body.content !== 'string') {
            throw new AppError('VALIDATION_ERROR', 'content must be a string.');
          }
          const file = await persona.write(rawKey, body.content, 'user');
          events.emit({ type: 'persona.updated', key: rawKey, updatedAt: file.updatedAt });
          sendJson(res, 200, { file });
          return;
        }
      }

      // Settings & Providers
      if (pathname === '/api/settings') {
        if (method === 'GET') {
          sendJson(res, 200, { settings: db.getPublicSettings() });
          return;
        }
        if (method === 'PUT') {
          const body = await readJsonBody<UpdateSettingsRequest>(req, config.maxJsonBodyBytes);
          const settings = db.updateSettings(body);
          events.emit({ type: 'settings.updated', settings });
          sendJson(res, 200, { settings });
          return;
        }
      }

      if (
        method === 'POST' &&
        (pathname === '/api/settings/providers/test' || pathname === '/api/settings/test-provider')
      ) {
        const body = await readJsonBody<ProviderTestRequest>(req, config.maxJsonBodyBytes);
        if (!isAIProviderId(body?.provider)) {
          throw new AppError('VALIDATION_ERROR', 'Invalid provider ID.');
        }
        const result = await ai.testProvider(body);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === API_ROUTES.settingsProviderModels) {
        const body = await readJsonBody<ProviderModelsRequest>(req, config.maxJsonBodyBytes);
        if (!isAIProviderId(body?.provider)) {
          throw new AppError('VALIDATION_ERROR', 'Invalid provider ID.');
        }
        const result = await ai.listProviderModels(body);
        sendJson(res, 200, result);
        return;
      }

      // Spaces CRUD & Operations
      if (method === 'GET' && pathname === '/api/spaces') {
        sendJson(res, 200, { spaces: spaces.list() });
        return;
      }

      if (method === 'POST' && pathname === '/api/spaces/reorder') {
        const body = await readJsonBody<ReorderSpacesRequest>(req, config.maxJsonBodyBytes);
        if (!Array.isArray(body.orderedIds)) {
          throw new AppError('VALIDATION_ERROR', 'orderedIds must be an array.');
        }
        const ordered = spaces.reorder(body.orderedIds);
        for (const s of ordered) {
          events.emit({ type: 'space.updated', space: s });
        }
        sendJson(res, 200, { spaces: ordered });
        return;
      }

      const spaceSnapshotDeleteMatch = /^\/api\/spaces\/([^/]+)\/snapshots\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && spaceSnapshotDeleteMatch) {
        const spaceId = decodeSegment(spaceSnapshotDeleteMatch[1] ?? '');
        const snapshotId = decodeSegment(spaceSnapshotDeleteMatch[2] ?? '');
        await spaces.deleteSnapshot(spaceId, snapshotId);
        sendJson(res, 200, { ok: true });
        return;
      }

      const spaceSnapshotsMatch = /^\/api\/spaces\/([^/]+)\/snapshots$/.exec(pathname);
      if (spaceSnapshotsMatch) {
        const spaceId = decodeSegment(spaceSnapshotsMatch[1] ?? '');
        if (method === 'GET') {
          sendJson(res, 200, { snapshots: spaces.listSnapshots(spaceId) });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody<{ label?: string }>(req, config.maxJsonBodyBytes);
          const snapshot = await spaces.createSnapshot(spaceId, body.label, 'manual');
          events.emit({
            type: 'space.snapshot.created',
            spaceId,
            snapshot,
            snapshotId: snapshot.id,
          });
          sendJson(res, 201, { snapshot });
          return;
        }
      }

      const spaceRollbackMatch = /^\/api\/spaces\/([^/]+)\/rollback$/.exec(pathname);
      if (method === 'POST' && spaceRollbackMatch) {
        const spaceId = decodeSegment(spaceRollbackMatch[1] ?? '');
        const body = await readJsonBody<RollbackSpaceRequest>(req, config.maxJsonBodyBytes);
        if (!body.snapshotId || typeof body.snapshotId !== 'string') {
          throw new AppError('VALIDATION_ERROR', 'snapshotId is required.');
        }
        const result = await spaces.rollback(spaceId, body.snapshotId);
        events.emit({ type: 'space.updated', space: db.toSpaceSummary(result.space) });
        sendJson(res, 200, result);
        return;
      }

      const spaceDataQueryMatch = /^\/api\/spaces\/([^/]+)\/data\/query$/.exec(pathname);
      if (method === 'POST' && spaceDataQueryMatch) {
        const spaceId = decodeSegment(spaceDataQueryMatch[1] ?? '');
        spaces.get(spaceId);
        const body = await readJsonBody<SpaceDataQuery>(req, config.maxJsonBodyBytes);
        const items = spaceDbs.open(spaceId).query(body);
        sendJson(res, 200, { items });
        return;
      }

      const spaceDataAggMatch = /^\/api\/spaces\/([^/]+)\/data\/aggregate$/.exec(pathname);
      if (method === 'POST' && spaceDataAggMatch) {
        const spaceId = decodeSegment(spaceDataAggMatch[1] ?? '');
        spaces.get(spaceId);
        const body = await readJsonBody<SpaceDataAggregateRequest>(req, config.maxJsonBodyBytes);
        const result = spaceDbs.open(spaceId).aggregate(body);
        sendJson(res, 200, result);
        return;
      }

      const spaceDataMutateMatch = /^\/api\/spaces\/([^/]+)\/data\/mutate$/.exec(pathname);
      if (method === 'POST' && spaceDataMutateMatch) {
        const spaceId = decodeSegment(spaceDataMutateMatch[1] ?? '');
        spaces.get(spaceId);
        const body = await readJsonBody<SpaceDataMutation>(req, config.maxJsonBodyBytes);
        const result = spaceDbs.open(spaceId).mutate(body);
        events.emit({
          type: 'space.data.changed',
          spaceId,
          collection: body.collection,
          action: body.type,
          itemId: 'id' in result ? result.id : undefined,
        });
        sendJson(res, 200, { result });
        return;
      }

      const spaceTriggerFireMatch = /^\/api\/spaces\/([^/]+)\/triggers\/([^/]+)\/fire$/.exec(pathname);
      if (method === 'POST' && spaceTriggerFireMatch) {
        const spaceId = decodeSegment(spaceTriggerFireMatch[1] ?? '');
        const triggerId = decodeSegment(spaceTriggerFireMatch[2] ?? '');
        const body = await readJsonBody<{ payload?: JsonObject }>(req, config.maxJsonBodyBytes);
        await harness.fireSpaceTrigger(spaceId, triggerId, body.payload);
        sendJson(res, 200, { ok: true });
        return;
      }

      const spaceTriggerItemMatch = /^\/api\/spaces\/([^/]+)\/triggers\/([^/]+)$/.exec(pathname);
      if (method === 'DELETE' && spaceTriggerItemMatch) {
        const spaceId = decodeSegment(spaceTriggerItemMatch[1] ?? '');
        const triggerId = decodeSegment(spaceTriggerItemMatch[2] ?? '');
        spaces.get(spaceId);
        db.deleteSpaceTrigger(spaceId, triggerId);
        scheduler.removeForSpaceTrigger(triggerId);
        sendJson(res, 200, { ok: true });
        return;
      }

      const spaceTriggersMatch = /^\/api\/spaces\/([^/]+)\/triggers$/.exec(pathname);
      if (spaceTriggersMatch) {
        const spaceId = decodeSegment(spaceTriggersMatch[1] ?? '');
        spaces.get(spaceId);
        if (method === 'GET') {
          sendJson(res, 200, { triggers: db.listSpaceTriggers(spaceId) });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody<SpaceTriggerRegistration>(req, config.maxJsonBodyBytes);
          const trigger = db.upsertSpaceTrigger({
            id: body.id,
            spaceId,
            kind: body.kind,
            name: body.name,
            instruction: body.instruction,
            schedule: body.schedule,
            condition: body.condition,
            enabled: body.enabled,
          });
          if (trigger.kind === 'schedule' && trigger.schedule) {
            scheduler.syncFromSpaceTrigger({
              spaceId,
              triggerId: trigger.id,
              name: trigger.name,
              instruction: trigger.instruction,
              schedule: trigger.schedule,
              enabled: trigger.enabled,
            });
          }
          sendJson(res, 201, { trigger });
          return;
        }
      }

      const spaceRpcMatch = /^\/api\/spaces\/([^/]+)\/rpc$/.exec(pathname);
      if (method === 'POST' && spaceRpcMatch) {
        const spaceId = decodeSegment(spaceRpcMatch[1] ?? '');
        const body = await readJsonBody<SpaceRpcHttpRequest>(req, config.maxJsonBodyBytes);
        if (!body || !isSpaceRpcMethod(body.method)) {
          sendJson(res, 400, {
            ok: false,
            error: { code: 'BAD_REQUEST', message: 'Invalid RPC method.' },
          });
          return;
        }
        const rpcRes = await executeSpaceRpc(spaceId, body, { db, spaceDbs, ai, events, scheduler });
        sendJson(res, rpcRes.ok ? 200 : 400, rpcRes);
        return;
      }

      const spaceMatch = /^\/api\/spaces\/([^/]+)$/.exec(pathname);
      if (spaceMatch) {
        const spaceId = decodeSegment(spaceMatch[1] ?? '');
        if (method === 'GET') {
          sendJson(res, 200, { space: spaces.get(spaceId) });
          return;
        }
        if (method === 'PATCH') {
          const body = await readJsonBody<UpdateSpaceMetaRequest>(req, config.maxJsonBodyBytes);
          const space = spaces.updateMeta(spaceId, body);
          events.emit({ type: 'space.updated', space: db.toSpaceSummary(space) });
          sendJson(res, 200, { space });
          return;
        }
        if (method === 'DELETE') {
          await spaces.delete(spaceId);
          events.emit({ type: 'space.deleted', spaceId });
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      // Isolated Debug Logs
      if (pathname === '/api/debug/logs') {
        if (method === 'GET') {
          const limitRaw = url.searchParams.get('limit');
          const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 200;
          sendJson(res, 200, { logs: db.listDebugLogs(Number.isFinite(limit) ? limit : 200) });
          return;
        }
        if (method === 'DELETE') {
          db.clearDebugLogs();
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      throw new AppError('NOT_FOUND', `API route not found: ${method} ${pathname}`);
    }

    // -----------------------------------------------------------------------
    // 4. Static Production Hosting (apps/web/dist with SPA fallback)
    // -----------------------------------------------------------------------
    if (method === 'GET' || method === 'HEAD') {
      if (existsSync(config.webDistDir)) {
        const candidate = resolveSafeChildPath(config.webDistDir, pathname === '/' ? 'index.html' : pathname);
        if (candidate && existsSync(candidate)) {
          const st = await stat(candidate);
          if (st.isFile()) {
            const data = await readFile(candidate);
            res.writeHead(200, {
              'Content-Type': guessMimeType(candidate),
              'Content-Length': data.length,
              'Cache-Control': candidate.endsWith('index.html') ? 'no-store' : 'public, max-age=3600',
            });
            res.end(method === 'HEAD' ? undefined : data);
            return;
          }
        }
        // SPA fallback for client routes
        const spaIndex = path.join(config.webDistDir, 'index.html');
        if (existsSync(spaIndex)) {
          const data = await readFile(spaIndex);
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': data.length,
            'Cache-Control': 'no-store',
          });
          res.end(method === 'HEAD' ? undefined : data);
          return;
        }
      }
    }

    sendJson(res, 404, {
      error: {
        code: 'NOT_FOUND',
        message: 'Mio server is running. Build apps/web to serve the UI here.',
      },
    });
  };

  const server = createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        sendError(res, err);
      } else {
        res.end();
      }
    });
  });

  return {
    server,
    config,
    db,
    spaceDbs,
    persona,
    auth,
    ai,
    events,
    spaces,
    scheduler,
    integrations,
    harness,
    start(): Promise<{ host: string; port: number }> {
      return new Promise((resolve, reject) => {
        server.on('error', reject);
        server.listen(config.port, config.host, () => {
          scheduler.start();
          const addr = server.address();
          const port = addr && typeof addr === 'object' ? addr.port : config.port;
          const host = addr && typeof addr === 'object' ? addr.address : config.host;
          resolve({ host, port });
        });
      });
    },
    close(): Promise<void> {
      scheduler.stop();
      events.destroy();
      spaceDbs.closeAll();
      db.close();
      return new Promise((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
