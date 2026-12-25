/**
 * Internal helper type re-exports for api.ts route signatures.
 */
import type {
  AttachmentId,
  OkResponse,
  PaginatedResponse,
  SnapshotId,
  SpaceId,
  TaskId,
  ThreadId,
} from './common.js';
import type { PersonaFileKey } from './persona.js';

export type PersonaKeyParam = PersonaFileKey;
export type {
  AttachmentId,
  OkResponse,
  PaginatedResponse,
  SnapshotId,
  SpaceId,
  TaskId,
  ThreadId,
};
