/**
 * Real-time WebSocket / SSE protocol between Mio Server and Web UI.
 *
 * Visibility rule (SPEC 3.5):
 * - Normal ServerEvent variants NEVER contain tool calls, raw JSON payloads, or subagent IDs.
 * - Internal execution diagnostics live solely in `debug.log` and are only sent
 *   when the client explicitly opts in via `subscribe.debug` from the hidden Settings debug view.
 */

import type {
  ActiveTaskStatus,
  ChatMessage,
  RichBlock,
  Thread,
  UserReplyPayload,
} from './chat.js';
import type {
  ISOTimestamp,
  JsonObject,
  MessageId,
  SnapshotId,
  SpaceId,
  TaskId,
  ThreadId,
} from './common.js';
import type { IntegrationId, IntegrationRecord } from './integrations.js';
import type { PersonaFileKey } from './persona.js';
import type { ScheduleId, ScheduleRecord } from './schedules.js';
import type { AppSettings } from './settings.js';
import type { SpaceSnapshot, SpaceSummary } from './spaces.js';

// ---------------------------------------------------------------------------
// Debug Log (Isolated Settings Developer View Only)
// ---------------------------------------------------------------------------

export type DebugLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type DebugLogSource =
  | 'harness'
  | 'main_agent'
  | 'space_agent'
  | 'task_agent'
  | 'pc_agent'
  | 'browser_agent'
  | 'trigger_agent'
  | 'scheduler'
  | 'integration'
  | 'space_sdk'
  | 'provider'
  | 'auth'
  | 'system';

export interface DebugLogEntry {
  id: string;
  timestamp: ISOTimestamp;
  level: DebugLogLevel;
  source: DebugLogSource;
  message: string;
  threadId?: ThreadId;
  spaceId?: SpaceId;
  taskId?: TaskId;
  meta?: JsonObject;
}

// ---------------------------------------------------------------------------
// Server -> Client Events
// ---------------------------------------------------------------------------

export type ServerEvent =
  | {
      type: 'connected';
      serverTime: ISOTimestamp;
      protocolVersion: 1;
    }
  | {
      type: 'heartbeat';
      serverTime: ISOTimestamp;
    }
  | {
      type: 'chat.message.created';
      threadId: ThreadId;
      message: ChatMessage;
      /** Echoed when this message corresponds to an optimistic clientMessageId. */
      clientMessageId?: string;
    }
  | {
      type: 'chat.message.delta';
      threadId: ThreadId;
      messageId: MessageId;
      /** Incremental markdown text chunk appended to the primary markdown block. */
      textDelta: string;
    }
  | {
      type: 'chat.message.updated';
      threadId: ThreadId;
      messageId: MessageId;
      content?: string;
      blocks?: RichBlock[];
      status?: ChatMessage['status'];
      updatedAt: ISOTimestamp;
    }
  | {
      type: 'chat.message.finalized';
      threadId: ThreadId;
      message: ChatMessage;
    }
  | {
      type: 'thread.created';
      thread: Thread;
    }
  | {
      type: 'thread.updated';
      thread: Thread;
    }
  | {
      type: 'thread.deleted';
      threadId: ThreadId;
    }
  | {
      type: 'task.updated';
      task: ActiveTaskStatus;
    }
  | {
      type: 'task.removed';
      taskId: TaskId;
      threadId: ThreadId;
    }
  | {
      type: 'space.updated';
      space: SpaceSummary;
    }
  | {
      type: 'space.deleted';
      spaceId: SpaceId;
    }
  | {
      type: 'space.snapshot.created';
      spaceId: SpaceId;
      snapshot: SpaceSnapshot;
      snapshotId?: SnapshotId;
    }
  | {
      type: 'space.data.changed';
      spaceId: SpaceId;
      collection: string;
      action: 'insert' | 'update' | 'delete';
      itemId?: string;
    }
  | {
      type: 'persona.updated';
      key: PersonaFileKey;
      updatedAt: ISOTimestamp;
    }
  | {
      type: 'settings.updated';
      settings: AppSettings;
    }
  | {
      type: 'schedule.updated';
      schedule: ScheduleRecord;
    }
  | {
      type: 'schedule.deleted';
      scheduleId: ScheduleId;
    }
  | {
      type: 'integration.updated';
      integration: IntegrationRecord;
    }
  | {
      type: 'integration.deleted';
      integrationId: IntegrationId;
    }
  | {
      type: 'debug.log';
      entry: DebugLogEntry;
    };

export type ServerEventType = ServerEvent['type'];

// ---------------------------------------------------------------------------
// Client -> Server Events (WebSocket)
// ---------------------------------------------------------------------------

export type ClientEvent =
  | {
      type: 'ping';
      clientTime: ISOTimestamp;
    }
  | {
      type: 'subscribe.debug';
      enabled: boolean;
    }
  | {
      type: 'task.cancel';
      taskId: TaskId;
    }
  | {
      type: 'chat.reply';
      threadId: ThreadId;
      reply: UserReplyPayload;
    };

export type ClientEventType = ClientEvent['type'];
