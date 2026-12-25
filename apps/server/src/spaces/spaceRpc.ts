import type {
  JsonObject,
  JsonValue,
  SpaceDataAggregateRequest,
  SpaceDataFilter,
  SpaceDataQuery,
  SpaceRpcHttpRequest,
  SpaceRpcHttpResponse,
  SpaceTriggerKind,
} from '@mio/shared';
import type { MainDatabase } from '../db/mainDb.js';
import type { SpaceDbManager } from '../db/spaceDb.js';
import type { AIProviderRouter } from '../ai/providerRouter.js';
import { parseDataUrl } from '../ai/providerRouter.js';
import type { EventBus } from '../harness/eventBus.js';
import type { SchedulerService } from '../scheduler/schedulerService.js';
import { MAIN_THREAD_ID } from '../db/mainDb.js';
import { newId } from '../utils/ids.js';
import { getThemeTokens } from './spaceRuntime.js';

export interface SpaceRpcContext {
  db: MainDatabase;
  spaceDbs: SpaceDbManager;
  ai: AIProviderRouter;
  events: EventBus;
  scheduler?: SchedulerService;
}

function strParam(params: JsonObject, key: string): string {
  const v = params[key];
  if (typeof v !== 'string') {
    throw new Error(`Parameter '${key}' must be a string.`);
  }
  return v;
}

function optStrParam(params: JsonObject, key: string): string | undefined {
  const v = params[key];
  return typeof v === 'string' ? v : undefined;
}

function optNumParam(params: JsonObject, key: string): number | undefined {
  const v = params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function extractJson(text: string): JsonValue {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced?.[1]?.trim() ?? text.trim();
  return JSON.parse(candidate) as JsonValue;
}

export async function executeSpaceRpc(
  spaceId: string,
  req: SpaceRpcHttpRequest,
  ctx: SpaceRpcContext,
): Promise<SpaceRpcHttpResponse> {
  const space = ctx.db.getSpace(spaceId);
  if (!space) {
    return { ok: false, error: { code: 'NOT_FOUND', message: `Space '${spaceId}' not found.` } };
  }

  const params: JsonObject = req.params ?? {};

  try {
    switch (req.method) {
      // ----------------- DB -----------------
      case 'db.listCollections': {
        const sdb = ctx.spaceDbs.open(spaceId);
        const schemas = [...space.manifest.collections];
        const declaredNames = new Set(schemas.map((c) => c.name));
        for (const name of sdb.listCollections()) {
          if (!declaredNames.has(name)) {
            schemas.push({ name, label: name, fields: [] });
          }
        }
        return { ok: true, result: schemas as unknown as JsonValue };
      }

      case 'db.query': {
        const sdb = ctx.spaceDbs.open(spaceId);
        const query: SpaceDataQuery = {
          collection: strParam(params, 'collection'),
          filters: Array.isArray(params.filters)
            ? (params.filters as unknown as SpaceDataFilter[])
            : undefined,
          orderBy: optStrParam(params, 'orderBy'),
          orderDir: params.orderDir === 'asc' || params.orderDir === 'desc' ? params.orderDir : undefined,
          limit: optNumParam(params, 'limit'),
          offset: optNumParam(params, 'offset'),
        };
        const items = sdb.query(query);
        return { ok: true, result: items as unknown as JsonValue };
      }

      case 'db.get': {
        const sdb = ctx.spaceDbs.open(spaceId);
        const collection = optStrParam(params, 'collection');
        const id = optStrParam(params, 'id');
        if (collection === '_kv' || (!collection && typeof params.key === 'string')) {
          const key = typeof params.key === 'string' ? params.key : id ?? '';
          return { ok: true, result: sdb.kvGet(key) };
        }
        if (!collection || !id) {
          return { ok: false, error: { code: 'BAD_REQUEST', message: 'collection and id are required.' } };
        }
        return { ok: true, result: sdb.get(collection, id) as unknown as JsonValue };
      }

      case 'db.insert': {
        const sdb = ctx.spaceDbs.open(spaceId);
        const collection = strParam(params, 'collection');
        if (collection === '_kv' && typeof params.key === 'string') {
          sdb.kvSet(params.key, params.value ?? null);
          return { ok: true, result: { key: params.key, value: params.value ?? null } };
        }
        const data = (params.data && typeof params.data === 'object' && !Array.isArray(params.data)
          ? params.data
          : {}) as JsonObject;
        const customId = optStrParam(params, 'id');
        const item = sdb.insert(collection, data, customId);
        ctx.events.emit({
          type: 'space.data.changed',
          spaceId,
          collection,
          action: 'insert',
          itemId: item.id,
        });
        return { ok: true, result: item as unknown as JsonValue };
      }

      case 'db.update': {
        const sdb = ctx.spaceDbs.open(spaceId);
        const collection = strParam(params, 'collection');
        const id = strParam(params, 'id');
        const data = (params.data && typeof params.data === 'object' && !Array.isArray(params.data)
          ? params.data
          : {}) as JsonObject;
        const upsert = params.upsert === true;
        const existed = sdb.get(collection, id) !== null;
        const item = sdb.update(collection, id, data, upsert);
        ctx.events.emit({
          type: 'space.data.changed',
          spaceId,
          collection,
          action: existed ? 'update' : 'insert',
          itemId: item.id,
        });
        return { ok: true, result: item as unknown as JsonValue };
      }

      case 'db.delete': {
        const sdb = ctx.spaceDbs.open(spaceId);
        const collection = strParam(params, 'collection');
        const id = strParam(params, 'id');
        if (collection === '_kv') {
          sdb.kvDelete(id);
          return { ok: true, result: { deleted: true, id } };
        }
        const res = sdb.delete(collection, id);
        ctx.events.emit({
          type: 'space.data.changed',
          spaceId,
          collection,
          action: 'delete',
          itemId: id,
        });
        return { ok: true, result: res as unknown as JsonValue };
      }

      case 'db.aggregate': {
        const sdb = ctx.spaceDbs.open(spaceId);
        const op = strParam(params, 'op') as SpaceDataAggregateRequest['op'];
        const reqAgg: SpaceDataAggregateRequest = {
          collection: strParam(params, 'collection'),
          op,
          field: optStrParam(params, 'field'),
          groupBy: optStrParam(params, 'groupBy'),
          filters: Array.isArray(params.filters)
            ? (params.filters as unknown as SpaceDataFilter[])
            : undefined,
        };
        const result = sdb.aggregate(reqAgg);
        return { ok: true, result: result as unknown as JsonValue };
      }

      // ----------------- AI (spaceSdkLight role) -----------------
      case 'ai.generateText': {
        const prompt = strParam(params, 'prompt');
        const out = await ctx.ai.generate({
          role: 'spaceSdkLight',
          systemPrompt: optStrParam(params, 'systemPrompt'),
          messages: [{ role: 'user', content: prompt }],
          temperature: optNumParam(params, 'temperature'),
          maxOutputTokens: optNumParam(params, 'maxOutputTokens'),
        });
        return { ok: true, result: { text: out.text } };
      }

      case 'ai.generateJson': {
        const prompt = strParam(params, 'prompt');
        const hint = params.schemaHint ? `\nExpected JSON shape: ${JSON.stringify(params.schemaHint)}` : '';
        const out = await ctx.ai.generate({
          role: 'spaceSdkLight',
          systemPrompt: `${optStrParam(params, 'systemPrompt') ?? 'Respond with valid JSON only.'}${hint}`,
          messages: [{ role: 'user', content: prompt }],
          jsonMode: true,
        });
        const parsed = extractJson(out.text);
        return { ok: true, result: parsed };
      }

      case 'ai.classify': {
        const text = strParam(params, 'text');
        const labels = Array.isArray(params.labels)
          ? params.labels.filter((l): l is string => typeof l === 'string')
          : [];
        const multiLabel = params.multiLabel === true;
        const out = await ctx.ai.generate({
          role: 'spaceSdkLight',
          systemPrompt: 'Classify the text into the provided labels. Return strict JSON: {"labels": string[]}.',
          messages: [
            {
              role: 'user',
              content: `Labels: ${JSON.stringify(labels)}\nMulti-label: ${multiLabel}\nText: ${text}`,
            },
          ],
          jsonMode: true,
          temperature: 0,
        });
        try {
          const parsed = extractJson(out.text);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return { ok: true, result: parsed };
          }
        } catch {
          // fallback below
        }
        const matched = labels.filter((l) => out.text.includes(l));
        return { ok: true, result: { labels: matched.length > 0 ? matched : labels.slice(0, 1) } };
      }

      case 'ai.analyzeImage': {
        const prompt = strParam(params, 'prompt');
        const imageDataUrl = strParam(params, 'imageDataUrl');
        const img = parseDataUrl(imageDataUrl);
        if (!img) {
          return { ok: false, error: { code: 'BAD_REQUEST', message: 'Invalid imageDataUrl (expected base64 data URL).' } };
        }
        const out = await ctx.ai.generate({
          role: 'spaceSdkLight',
          messages: [{ role: 'user', content: prompt, images: [img] }],
        });
        return { ok: true, result: { text: out.text } };
      }

      // ----------------- Chat Bridge -----------------
      case 'chat.notify':
      case 'chat.askInSideChat': {
        const messageText = strParam(params, 'message');
        const target = req.method === 'chat.askInSideChat' ? 'side' : params.target === 'side' ? 'side' : 'main';
        const threadId = target === 'side' && space.sideThreadId ? space.sideThreadId : MAIN_THREAD_ID;
        const msg = ctx.db.createMessage({
          threadId,
          role: 'assistant',
          content: messageText,
          blocks: [
            { id: newId('blk'), type: 'markdown', content: messageText },
            {
              id: newId('blk'),
              type: 'space_card',
              spaceId: space.id,
              title: space.title,
              description: space.description,
              icon: space.icon,
              ...(space.accentColor ? { accentColor: space.accentColor } : {}),
              actionLabel: '開く',
            },
          ],
          status: 'final',
        });
        ctx.events.emit({ type: 'chat.message.created', threadId, message: msg });
        const thread = ctx.db.getThread(threadId);
        if (thread) ctx.events.emit({ type: 'thread.updated', thread });
        return { ok: true, result: { ok: true, threadId, messageId: msg.id } };
      }

      case 'chat.openChat': {
        const target = params.target === 'side' ? 'side' : 'main';
        const threadId = target === 'side' && space.sideThreadId ? space.sideThreadId : MAIN_THREAD_ID;
        return { ok: true, result: { ok: true, threadId } };
      }

      // ----------------- Triggers -----------------
      case 'trigger.register': {
        const trigger = ctx.db.upsertSpaceTrigger({
          id: optStrParam(params, 'id'),
          spaceId,
          kind: (optStrParam(params, 'kind') ?? 'event') as SpaceTriggerKind,
          name: strParam(params, 'name'),
          instruction: strParam(params, 'instruction'),
          schedule: optStrParam(params, 'schedule'),
          condition:
            params.condition && typeof params.condition === 'object' && !Array.isArray(params.condition)
              ? (params.condition as JsonObject)
              : undefined,
          enabled: params.enabled !== false,
        });
        if (ctx.scheduler && trigger.kind === 'schedule' && trigger.schedule) {
          ctx.scheduler.syncFromSpaceTrigger({
            spaceId,
            triggerId: trigger.id,
            name: trigger.name,
            instruction: trigger.instruction,
            schedule: trigger.schedule,
            enabled: trigger.enabled,
          });
        }
        ctx.events.emitDebugLog(
          ctx.db.appendDebugLog({
            level: 'info',
            source: 'space_sdk',
            spaceId,
            message: `Trigger registered: ${trigger.name} (${trigger.kind})`,
            meta: { triggerId: trigger.id },
          }),
        );
        return { ok: true, result: trigger as unknown as JsonValue };
      }

      case 'trigger.list': {
        const triggers = ctx.db.listSpaceTriggers(spaceId);
        return { ok: true, result: triggers as unknown as JsonValue };
      }

      case 'trigger.remove': {
        const id = strParam(params, 'id');
        ctx.db.deleteSpaceTrigger(spaceId, id);
        if (ctx.scheduler) {
          ctx.scheduler.removeForSpaceTrigger(id);
        }
        return { ok: true, result: { deleted: true, id } };
      }

      // ----------------- Theme -----------------
      case 'theme.get':
      case 'theme.ready': {
        const tokens = getThemeTokens(ctx.db);
        return { ok: true, result: tokens as unknown as JsonValue };
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.events.emitDebugLog(
      ctx.db.appendDebugLog({
        level: 'error',
        source: 'space_sdk',
        spaceId,
        message: `RPC ${req.method} failed: ${message}`,
      }),
    );
    return { ok: false, error: { code: 'RPC_ERROR', message } };
  }
}
