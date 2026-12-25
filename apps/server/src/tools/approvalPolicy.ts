import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { ApprovalConfig, ApprovalPolicy } from '@mio/shared';
import type { MainDatabase } from '../db/mainDb.js';

export type ActionRiskClass = 'read_safe' | 'write_local' | 'destructive_or_external';
export type ApprovalDecision = 'allow' | 'confirm' | 'deny';

export interface PolicyEvalRequest {
  risk: ActionRiskClass;
  paths?: string[];
  shellCommand?: string;
}

export interface PolicyEvalResult {
  decision: ApprovalDecision;
  policy: ApprovalPolicy;
  reason?: string;
}

const SENSITIVE_PATH_PATTERNS = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.ssh(\/|$)/i,
  /(^|\/)\.gnupg(\/|$)/i,
  /(^|\/)\.aws(\/|$)/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)etc\/(passwd|shadow|sudoers)/i,
  /\.sqlite(-wal|-shm)?$/i,
];

const DESTRUCTIVE_SHELL_PATTERNS: RegExp[] = [
  /\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+|\/)/i,
  /\brm\b/i,
  /\brmdir\b/i,
  /\bsudo\b/i,
  /\bchmod\b/i,
  /\bchown\b/i,
  /\bkill(all)?\b/i,
  /\bpkill\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bshutdown\b|\breboot\b/i,
  /\bgit\s+(push|reset\s+--hard|clean\s+-f|branch\s+-D)/i,
  /\bcurl\b[^|;&]*(-X\s*(POST|PUT|PATCH|DELETE)|--data|-d\s|-F\s)/i,
  /\bwget\b[^|;&]*--post/i,
  /\b(ssh|scp|rsync|sftp)\b/i,
  /\bnpm\s+publish\b/i,
  /\bcrontab\b/i,
  /\bsystemctl\b/i,
];

const READ_ONLY_SHELL_PATTERNS: RegExp[] = [
  /^\s*(ls|pwd|whoami|date|uname|cat|head|tail|wc|grep|rg|find|which|echo|git\s+(status|log|diff|branch))\b/i,
];

/**
 * Resolves a path canonically, walking up to the nearest existing ancestor directory
 * so non-existent destination paths still resolve symlinks and block traversal escapes.
 */
export function canonicalizePath(targetPath: string, baseDir = process.cwd()): string {
  const abs = path.resolve(baseDir, targetPath);
  const partsToAppend: string[] = [];
  let current = abs;

  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    partsToAppend.unshift(path.basename(current));
    current = parent;
  }

  let resolvedBase = current;
  if (existsSync(current)) {
    try {
      resolvedBase = realpathSync(current);
    } catch {
      resolvedBase = current;
    }
  }
  return partsToAppend.length > 0 ? path.join(resolvedBase, ...partsToAppend) : resolvedBase;
}

export function isPathWithinAllowedDirs(
  targetPath: string,
  allowedDirs: string[],
  baseDir = process.cwd(),
): boolean {
  if (allowedDirs.length === 0) return true;
  const canonicalTarget = canonicalizePath(targetPath, baseDir);
  for (const dir of allowedDirs) {
    if (!dir.trim()) continue;
    const canonicalRoot = canonicalizePath(dir.trim(), baseDir);
    if (
      canonicalTarget === canonicalRoot ||
      canonicalTarget.startsWith(canonicalRoot + path.sep)
    ) {
      return true;
    }
  }
  return false;
}

export function classifyShellCommand(command: string): ActionRiskClass {
  const trimmed = command.trim();
  if (!trimmed) return 'read_safe';
  for (const pattern of DESTRUCTIVE_SHELL_PATTERNS) {
    if (pattern.test(trimmed)) return 'destructive_or_external';
  }
  // Shell redirection or command chaining with mutations is not read-only
  const hasMutationMeta = />|\|\||&&|;/.test(trimmed);
  if (!hasMutationMeta && READ_ONLY_SHELL_PATTERNS.some((p) => p.test(trimmed))) {
    return 'read_safe';
  }
  return 'write_local';
}

export function isSensitivePath(targetPath: string): boolean {
  const normalized = targetPath.replace(/\\/g, '/');
  return SENSITIVE_PATH_PATTERNS.some((p) => p.test(normalized));
}

export class ApprovalPolicyEvaluator {
  private readonly getConfig: () => ApprovalConfig;

  constructor(source: MainDatabase | (() => ApprovalConfig)) {
    this.getConfig =
      typeof source === 'function' ? source : () => source.getStoredSettings().approval;
  }

  evaluate(req: PolicyEvalRequest, baseDir = process.cwd()): PolicyEvalResult {
    const config = this.getConfig();
    const policy = config.policy;

    // 1. Strict allowedDirs containment check (applies across ALL policies)
    if (req.paths && req.paths.length > 0 && config.allowedDirs.length > 0) {
      for (const p of req.paths) {
        if (!isPathWithinAllowedDirs(p, config.allowedDirs, baseDir)) {
          return {
            decision: 'deny',
            policy,
            reason: `指定された場所（${p}）は許可されたフォルダの外にあるため操作できません。`,
          };
        }
      }
    }

    // 2. Determine effective risk (elevate for sensitive files or destructive shell cmds)
    let effectiveRisk: ActionRiskClass = req.risk;
    if (req.paths?.some((p) => isSensitivePath(p)) && effectiveRisk !== 'read_safe') {
      effectiveRisk = 'destructive_or_external';
    }
    if (req.shellCommand) {
      const shellRisk = classifyShellCommand(req.shellCommand);
      if (shellRisk === 'destructive_or_external') {
        effectiveRisk = 'destructive_or_external';
      } else if (shellRisk === 'write_local' && effectiveRisk === 'read_safe') {
        effectiveRisk = 'write_local';
      }
    }

    // 3. Apply policy matrix
    switch (policy) {
      case 'cautious':
        if (effectiveRisk === 'read_safe') return { decision: 'allow', policy };
        return {
          decision: 'confirm',
          policy,
          reason: '慎重モードのため、変更操作の前に確認が必要です。',
        };

      case 'autonomous':
        if (effectiveRisk === 'destructive_or_external') {
          return {
            decision: 'confirm',
            policy,
            reason: '影響の大きい操作のため、実行前に確認が必要です。',
          };
        }
        return { decision: 'allow', policy };

      case 'balanced':
      default:
        if (effectiveRisk === 'destructive_or_external') {
          return {
            decision: 'confirm',
            policy,
            reason: '削除・外部影響のある操作のため、実行前に確認が必要です。',
          };
        }
        return { decision: 'allow', policy };
    }
  }
}
