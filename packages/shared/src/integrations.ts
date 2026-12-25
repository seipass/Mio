/**
 * External integrations & incoming trigger connectors (SPEC 7.1).
 *
 * Provides clean webhook and skill/plugin extension points so services such as
 * Google Calendar, Gmail, Discord, or Slack can trigger Mio asynchronously.
 */

import type { ISOTimestamp, JsonObject, TaskId } from './common.js';

export type IntegrationId = string;

export type IntegrationKind = 'webhook' | 'skill_plugin';

export const INTEGRATION_KINDS: readonly IntegrationKind[] = [
  'webhook',
  'skill_plugin',
] as const;

export interface IntegrationRecord {
  id: IntegrationId;
  name: string;
  kind: IntegrationKind;
  description: string;
  enabled: boolean;
  defaultInstruction: string;
  /** Relative incoming webhook path (e.g. "/api/integrations/<id>/webhook"). */
  webhookPath: string;
  hasSecret: boolean;
  /** Masked preview of the webhook secret (never the raw secret after creation). */
  secretPreview: string | null;
  lastTriggeredAt?: ISOTimestamp;
  triggerCount: number;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
}

export interface CreateIntegrationRequest {
  name: string;
  kind?: IntegrationKind;
  description?: string;
  enabled?: boolean;
  defaultInstruction: string;
}

export interface CreateIntegrationResponse {
  integration: IntegrationRecord;
  /** Returned once at creation time for configuring external callers. */
  webhookSecret: string;
}

export interface UpdateIntegrationRequest {
  name?: string;
  description?: string;
  enabled?: boolean;
  defaultInstruction?: string;
  /** Set true to rotate the webhook secret; server returns new secret in response if supported. */
  rotateSecret?: boolean;
}

export interface TriggerIntegrationRequest {
  event?: string;
  payload?: JsonObject;
  instruction?: string;
}

export interface TriggerIntegrationResponse {
  ok: true;
  integrationId: IntegrationId;
  taskId?: TaskId;
  message: string;
}
