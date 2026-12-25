/**
 * Common primitive aliases and API error envelopes shared across Mio.
 */

export type EntityId = string;
export type ThreadId = string;
export type MessageId = string;
export type TaskId = string;
export type SpaceId = string;
export type SnapshotId = string;
export type ApprovalId = string;
export type TriggerId = string;
export type AttachmentId = string;

/** ISO-8601 UTC timestamp string (e.g. "2026-12-26T02:22:00.000Z"). */
export type ISOTimestamp = string;

/** Generic JSON-compatible value. */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];

export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION_ERROR'
  | 'PROVIDER_ERROR'
  | 'RATE_LIMITED'
  | 'SPACE_ERROR'
  | 'INTERNAL_ERROR';

export interface ApiErrorBody {
  code: ApiErrorCode;
  message: string;
  details?: Record<string, JsonValue>;
}

export interface ApiErrorResponse {
  error: ApiErrorBody;
}

export interface OkResponse {
  ok: true;
}

export interface PaginatedResponse<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}
