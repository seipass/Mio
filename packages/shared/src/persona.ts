/**
 * Persona & Memory Markdown files (SPEC 4).
 *
 * - SOUL.md:     Read-only for AI, editable by user.
 * - MEMORY.md:   AI-editable (auto-learning) and user-editable.
 * - IDENTITY.md: AI-editable and user-editable.
 *
 * Subagents NEVER receive any of these files.
 */

import type { ISOTimestamp } from './common.js';

export type PersonaFileKey = 'SOUL.md' | 'MEMORY.md' | 'IDENTITY.md';

export const PERSONA_FILE_KEYS: readonly PersonaFileKey[] = [
  'SOUL.md',
  'MEMORY.md',
  'IDENTITY.md',
] as const;

export interface PersonaFileMeta {
  key: PersonaFileKey;
  title: string;
  description: string;
  aiEditable: boolean;
  userEditable: boolean;
}

export const PERSONA_FILE_META: Record<PersonaFileKey, PersonaFileMeta> = {
  'SOUL.md': {
    key: 'SOUL.md',
    title: 'SOUL（性格・振る舞いの核）',
    description: 'Mioの性格・口調・価値観・基本原則。AI自身からは編集できません。',
    aiEditable: false,
    userEditable: true,
  },
  'MEMORY.md': {
    key: 'MEMORY.md',
    title: 'MEMORY（長期記憶）',
    description: '会話を通じて覚えた好み・事実・生活リズム・決まり事。AIが自動で追記・整理します。',
    aiEditable: true,
    userEditable: true,
  },
  'IDENTITY.md': {
    key: 'IDENTITY.md',
    title: 'IDENTITY（自己情報）',
    description: 'Mioの名前・プロフィール・ユーザーとの関係性。会話に応じて更新されます。',
    aiEditable: true,
    userEditable: true,
  },
};

export interface PersonaFile {
  key: PersonaFileKey;
  title: string;
  description: string;
  content: string;
  aiEditable: boolean;
  userEditable: boolean;
  updatedAt: ISOTimestamp;
  sizeBytes: number;
}

export interface UpdatePersonaFileRequest {
  content: string;
}
