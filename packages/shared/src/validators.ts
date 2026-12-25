/**
 * Zero-dependency runtime type guards and lightweight validators for Mio contracts.
 */

import {
  ACTIVE_TASK_KINDS,
  CONFIRM_KINDS,
  type ActiveTaskKind,
  type ConfirmKind,
  type RichBlock,
  type SendMessageRequest,
  type UserReplyPayload,
} from './chat.js';
import type { JsonObject } from './common.js';
import type { ClientEvent } from './events.js';
import {
  INTEGRATION_KINDS,
  type CreateIntegrationRequest,
  type IntegrationKind,
  type TriggerIntegrationRequest,
  type UpdateIntegrationRequest,
} from './integrations.js';
import { PERSONA_FILE_KEYS, type PersonaFileKey } from './persona.js';
import {
  SCHEDULE_KINDS,
  SCHEDULE_SOURCES,
  type CreateScheduleRequest,
  type ScheduleKind,
  type ScheduleSource,
  type UpdateScheduleRequest,
} from './schedules.js';
import type { ChangePasswordRequest } from './auth.js';
import {
  AI_PROVIDER_IDS,
  APPROVAL_POLICIES,
  MODEL_ROLES,
  THEME_MODES,
  type AIProviderId,
  type ApprovalPolicy,
  type ModelRole,
  type ThemeMode,
} from './settings.js';
import {
  SPACE_RPC_CHANNEL,
  type SpaceManifest,
  type SpaceRpcMethod,
  type SpaceRpcRequest,
} from './spaces.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isJsonObject(value: unknown): value is JsonObject {
  return isRecord(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isAIProviderId(value: unknown): value is AIProviderId {
  return typeof value === 'string' && (AI_PROVIDER_IDS as readonly string[]).includes(value);
}

export function isModelRole(value: unknown): value is ModelRole {
  return typeof value === 'string' && (MODEL_ROLES as readonly string[]).includes(value);
}

export function isApprovalPolicy(value: unknown): value is ApprovalPolicy {
  return typeof value === 'string' && (APPROVAL_POLICIES as readonly string[]).includes(value);
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value);
}

export function isPersonaFileKey(value: unknown): value is PersonaFileKey {
  return typeof value === 'string' && (PERSONA_FILE_KEYS as readonly string[]).includes(value);
}

export function isConfirmKind(value: unknown): value is ConfirmKind {
  return typeof value === 'string' && (CONFIRM_KINDS as readonly string[]).includes(value);
}

export function isActiveTaskKind(value: unknown): value is ActiveTaskKind {
  return typeof value === 'string' && (ACTIVE_TASK_KINDS as readonly string[]).includes(value);
}

export function isChangePasswordRequest(value: unknown): value is ChangePasswordRequest {
  return (
    isRecord(value) &&
    isNonEmptyString(value.currentPassword) &&
    typeof value.newPassword === 'string' &&
    value.newPassword.length >= 8
  );
}

export function isScheduleKind(value: unknown): value is ScheduleKind {
  return typeof value === 'string' && (SCHEDULE_KINDS as readonly string[]).includes(value);
}

export function isScheduleSource(value: unknown): value is ScheduleSource {
  return typeof value === 'string' && (SCHEDULE_SOURCES as readonly string[]).includes(value);
}

export function isCreateScheduleRequest(value: unknown): value is CreateScheduleRequest {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.title) || !isNonEmptyString(value.instruction)) return false;
  if (!isScheduleKind(value.kind)) return false;
  if (value.kind === 'once' && !isNonEmptyString(value.runAt)) return false;
  if (value.kind === 'recurring' && !isNonEmptyString(value.cronExpr)) return false;
  if (value.timezone !== undefined && !isNonEmptyString(value.timezone)) return false;
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') return false;
  if (value.silentIfNoChange !== undefined && typeof value.silentIfNoChange !== 'boolean') {
    return false;
  }
  if (value.source !== undefined && !isScheduleSource(value.source)) return false;
  if (value.spaceId !== undefined && !isNonEmptyString(value.spaceId)) return false;
  return true;
}

export function isUpdateScheduleRequest(value: unknown): value is UpdateScheduleRequest {
  if (!isRecord(value)) return false;
  if (value.title !== undefined && !isNonEmptyString(value.title)) return false;
  if (value.instruction !== undefined && !isNonEmptyString(value.instruction)) return false;
  if (value.kind !== undefined && !isScheduleKind(value.kind)) return false;
  if (value.runAt !== undefined && value.runAt !== null && typeof value.runAt !== 'string') {
    return false;
  }
  if (
    value.cronExpr !== undefined &&
    value.cronExpr !== null &&
    typeof value.cronExpr !== 'string'
  ) {
    return false;
  }
  if (value.timezone !== undefined && !isNonEmptyString(value.timezone)) return false;
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') return false;
  if (value.silentIfNoChange !== undefined && typeof value.silentIfNoChange !== 'boolean') {
    return false;
  }
  return true;
}

export function isIntegrationKind(value: unknown): value is IntegrationKind {
  return typeof value === 'string' && (INTEGRATION_KINDS as readonly string[]).includes(value);
}

export function isCreateIntegrationRequest(value: unknown): value is CreateIntegrationRequest {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.name) || !isNonEmptyString(value.defaultInstruction)) return false;
  if (value.kind !== undefined && !isIntegrationKind(value.kind)) return false;
  if (value.description !== undefined && typeof value.description !== 'string') return false;
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') return false;
  return true;
}

export function isUpdateIntegrationRequest(value: unknown): value is UpdateIntegrationRequest {
  if (!isRecord(value)) return false;
  if (value.name !== undefined && !isNonEmptyString(value.name)) return false;
  if (value.description !== undefined && typeof value.description !== 'string') return false;
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') return false;
  if (value.defaultInstruction !== undefined && !isNonEmptyString(value.defaultInstruction)) {
    return false;
  }
  if (value.rotateSecret !== undefined && typeof value.rotateSecret !== 'boolean') return false;
  return true;
}

export function isTriggerIntegrationRequest(value: unknown): value is TriggerIntegrationRequest {
  if (!isRecord(value)) return false;
  if (value.event !== undefined && typeof value.event !== 'string') return false;
  if (value.payload !== undefined && !isJsonObject(value.payload)) return false;
  if (value.instruction !== undefined && typeof value.instruction !== 'string') return false;
  return true;
}

export function isUserReplyPayload(value: unknown): value is UserReplyPayload {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.messageId) || !isNonEmptyString(value.blockId)) {
    return false;
  }
  switch (value.kind) {
    case 'choice':
      return (
        Array.isArray(value.selectedOptionIds) &&
        value.selectedOptionIds.every((id) => typeof id === 'string') &&
        (value.freeText === undefined || typeof value.freeText === 'string')
      );
    case 'confirm':
      return (
        isNonEmptyString(value.approvalId) &&
        (value.decision === 'approved' || value.decision === 'cancelled')
      );
    case 'form':
      return isNonEmptyString(value.formId) && isRecord(value.values);
    default:
      return false;
  }
}

export function isSendMessageRequest(value: unknown): value is SendMessageRequest {
  if (!isRecord(value)) return false;
  if (value.clientMessageId !== undefined && typeof value.clientMessageId !== 'string') {
    return false;
  }
  if (value.text !== undefined && typeof value.text !== 'string') {
    return false;
  }
  if (
    value.attachmentIds !== undefined &&
    (!Array.isArray(value.attachmentIds) ||
      !value.attachmentIds.every((id) => isNonEmptyString(id)))
  ) {
    return false;
  }
  if (value.reply !== undefined && !isUserReplyPayload(value.reply)) {
    return false;
  }
  const hasText = typeof value.text === 'string' && value.text.trim().length > 0;
  const hasAttachments = Array.isArray(value.attachmentIds) && value.attachmentIds.length > 0;
  const hasReply = value.reply !== undefined;
  return hasText || hasAttachments || hasReply;
}

export function isRichBlock(value: unknown): value is RichBlock {
  if (!isRecord(value) || !isNonEmptyString(value.id)) return false;
  switch (value.type) {
    case 'markdown':
      return typeof value.content === 'string';
    case 'choice':
      return (
        (value.mode === 'single' || value.mode === 'multi') &&
        Array.isArray(value.options) &&
        typeof value.allowFreeText === 'boolean'
      );
    case 'confirm':
      return (
        isNonEmptyString(value.approvalId) &&
        isNonEmptyString(value.title) &&
        typeof value.description === 'string' &&
        isNonEmptyString(value.confirmLabel) &&
        isNonEmptyString(value.cancelLabel)
      );
    case 'form':
      return isNonEmptyString(value.formId) && Array.isArray(value.fields);
    case 'space_card':
      return (
        isNonEmptyString(value.spaceId) &&
        isNonEmptyString(value.title) &&
        typeof value.description === 'string' &&
        isNonEmptyString(value.icon)
      );
    case 'attachment':
      return (
        isNonEmptyString(value.attachmentId) &&
        (value.kind === 'image' || value.kind === 'file') &&
        isNonEmptyString(value.name) &&
        isNonEmptyString(value.mimeType) &&
        typeof value.sizeBytes === 'number' &&
        isNonEmptyString(value.url)
      );
    default:
      return false;
  }
}

const VALID_RPC_METHODS = new Set<SpaceRpcMethod>([
  'db.listCollections',
  'db.query',
  'db.get',
  'db.insert',
  'db.update',
  'db.delete',
  'db.aggregate',
  'ai.generateText',
  'ai.generateJson',
  'ai.classify',
  'ai.analyzeImage',
  'chat.notify',
  'chat.askInSideChat',
  'chat.openChat',
  'trigger.register',
  'trigger.list',
  'trigger.remove',
  'theme.get',
  'theme.ready',
]);

export function isSpaceRpcMethod(value: unknown): value is SpaceRpcMethod {
  return typeof value === 'string' && VALID_RPC_METHODS.has(value as SpaceRpcMethod);
}

export function isSpaceRpcRequest(value: unknown): value is SpaceRpcRequest {
  if (!isRecord(value)) return false;
  return (
    value.channel === SPACE_RPC_CHANNEL &&
    value.type === 'request' &&
    isNonEmptyString(value.id) &&
    isSpaceRpcMethod(value.method) &&
    (value.params === undefined || isJsonObject(value.params))
  );
}

export function isSpaceManifest(value: unknown): value is SpaceManifest {
  if (!isRecord(value)) return false;
  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.slug) &&
    isNonEmptyString(value.title) &&
    typeof value.description === 'string' &&
    isNonEmptyString(value.icon) &&
    typeof value.version === 'number' &&
    isNonEmptyString(value.sdkVersion) &&
    isNonEmptyString(value.entry) &&
    Array.isArray(value.collections) &&
    isNonEmptyString(value.createdAt) &&
    isNonEmptyString(value.updatedAt)
  );
}

export function isClientEvent(value: unknown): value is ClientEvent {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case 'ping':
      return isNonEmptyString(value.clientTime);
    case 'subscribe.debug':
      return typeof value.enabled === 'boolean';
    case 'task.cancel':
      return isNonEmptyString(value.taskId);
    case 'chat.reply':
      return isNonEmptyString(value.threadId) && isUserReplyPayload(value.reply);
    default:
      return false;
  }
}

/**
 * Converts a user-supplied name into a safe ASCII directory/URL slug for Spaces.
 * Falls back to a timestamp-derived slug when the input has no ASCII alphanumerics.
 */
export function sanitizeSpaceSlug(input: string, fallbackPrefix = 'space'): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (cleaned.length > 0) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}`;
}

/**
 * Masks an API key for safe client display while preserving recognition hints.
 */
export function maskApiKey(rawKey: string | null | undefined): string | null {
  if (!rawKey) return null;
  const trimmed = rawKey.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= 8) return '••••••••';
  const prefix = trimmed.slice(0, 4);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}
