import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ActionRiskClass } from './approvalPolicy.js';
import { canonicalizePath, classifyShellCommand } from './approvalPolicy.js';

export type PcToolName =
  | 'list_dir'
  | 'read_file'
  | 'search_text'
  | 'write_file'
  | 'edit_file'
  | 'delete_path'
  | 'move_path'
  | 'run_shell';

export interface PcToolCall {
  tool: PcToolName;
  args: Record<string, unknown>;
}

export interface PcToolExecutionResult {
  ok: boolean;
  output: string;
}

const MAX_READ_BYTES = 128 * 1024;
const MAX_OUTPUT_CHARS = 12_000;
const DEFAULT_SHELL_TIMEOUT_MS = 20_000;

function getString(args: Record<string, unknown>, key: string, fallback = ''): string {
  const v = args[key];
  return typeof v === 'string' ? v : fallback;
}

export function classifyPcToolCall(
  call: PcToolCall,
  baseDir = process.cwd(),
): { risk: ActionRiskClass; paths: string[]; shellCommand?: string } {
  switch (call.tool) {
    case 'list_dir': {
      const p = getString(call.args, 'path', baseDir);
      return { risk: 'read_safe', paths: [canonicalizePath(p, baseDir)] };
    }
    case 'read_file': {
      const p = getString(call.args, 'path');
      return { risk: 'read_safe', paths: p ? [canonicalizePath(p, baseDir)] : [] };
    }
    case 'search_text': {
      const p = getString(call.args, 'path', baseDir);
      return { risk: 'read_safe', paths: [canonicalizePath(p, baseDir)] };
    }
    case 'write_file':
    case 'edit_file': {
      const p = getString(call.args, 'path');
      return { risk: 'write_local', paths: p ? [canonicalizePath(p, baseDir)] : [] };
    }
    case 'delete_path': {
      const p = getString(call.args, 'path');
      return { risk: 'destructive_or_external', paths: p ? [canonicalizePath(p, baseDir)] : [] };
    }
    case 'move_path': {
      const from = getString(call.args, 'from');
      const to = getString(call.args, 'to');
      const paths = [from, to].filter(Boolean).map((p) => canonicalizePath(p, baseDir));
      return { risk: 'destructive_or_external', paths };
    }
    case 'run_shell': {
      const command = getString(call.args, 'command');
      const cwd = getString(call.args, 'cwd', baseDir);
      return {
        risk: classifyShellCommand(command),
        paths: [canonicalizePath(cwd, baseDir)],
        shellCommand: command,
      };
    }
  }
}

export async function executePcTool(
  call: PcToolCall,
  options: { baseDir?: string; signal?: AbortSignal } = {},
): Promise<PcToolExecutionResult> {
  const baseDir = options.baseDir ?? process.cwd();

  try {
    switch (call.tool) {
      case 'list_dir': {
        const target = canonicalizePath(getString(call.args, 'path', baseDir), baseDir);
        const entries = await readdir(target, { withFileTypes: true });
        const lines = entries
          .slice(0, 200)
          .map((e) => `${e.isDirectory() ? '[DIR]' : '[FILE]'} ${e.name}`);
        return { ok: true, output: lines.join('\n') || '(empty directory)' };
      }

      case 'read_file': {
        const rawPath = getString(call.args, 'path');
        if (!rawPath) return { ok: false, output: 'path is required.' };
        const target = canonicalizePath(rawPath, baseDir);
        const buf = await readFile(target);
        const truncated = buf.length > MAX_READ_BYTES;
        const text = buf.subarray(0, MAX_READ_BYTES).toString('utf8');
        return {
          ok: true,
          output: truncated ? `${text}\n... [truncated at ${MAX_READ_BYTES} bytes]` : text,
        };
      }

      case 'search_text': {
        const query = getString(call.args, 'query');
        if (!query) return { ok: false, output: 'query is required.' };
        const root = canonicalizePath(getString(call.args, 'path', baseDir), baseDir);
        const matches: string[] = [];
        const needle = query.toLowerCase();

        const walk = async (dir: string, depth: number): Promise<void> => {
          if (depth > 4 || matches.length >= 60 || options.signal?.aborted) return;
          const entries = await readdir(dir, { withFileTypes: true });
          for (const e of entries) {
            if (matches.length >= 60 || options.signal?.aborted) break;
            if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist') continue;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
              await walk(full, depth + 1);
            } else if (e.isFile()) {
              try {
                const st = await stat(full);
                if (st.size > 512 * 1024) continue;
                const content = await readFile(full, 'utf8');
                const lines = content.split(/\r?\n/);
                for (let i = 0; i < lines.length; i++) {
                  const line = lines[i] ?? '';
                  if (line.toLowerCase().includes(needle)) {
                    matches.push(`${full}:${i + 1}: ${line.slice(0, 160)}`);
                    if (matches.length >= 60) break;
                  }
                }
              } catch {
                // skip unreadable binary files
              }
            }
          }
        };

        await walk(root, 0);
        return { ok: true, output: matches.join('\n') || '(no matches)' };
      }

      case 'write_file': {
        const rawPath = getString(call.args, 'path');
        if (!rawPath) return { ok: false, output: 'path is required.' };
        const content = getString(call.args, 'content');
        const target = canonicalizePath(rawPath, baseDir);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, content, 'utf8');
        return { ok: true, output: `Wrote ${Buffer.byteLength(content, 'utf8')} bytes to ${target}` };
      }

      case 'edit_file': {
        const rawPath = getString(call.args, 'path');
        const findText = getString(call.args, 'find');
        const replaceText = getString(call.args, 'replace');
        if (!rawPath || !findText) {
          return { ok: false, output: 'path and find are required.' };
        }
        const target = canonicalizePath(rawPath, baseDir);
        const current = await readFile(target, 'utf8');
        if (!current.includes(findText)) {
          return { ok: false, output: 'Target text not found in file.' };
        }
        const updated = current.replace(findText, replaceText);
        await writeFile(target, updated, 'utf8');
        return { ok: true, output: `Updated ${target}` };
      }

      case 'delete_path': {
        const rawPath = getString(call.args, 'path');
        if (!rawPath) return { ok: false, output: 'path is required.' };
        const target = canonicalizePath(rawPath, baseDir);
        if (!existsSync(target)) {
          return { ok: false, output: `Path does not exist: ${target}` };
        }
        await rm(target, { recursive: true, force: true });
        return { ok: true, output: `Deleted ${target}` };
      }

      case 'move_path': {
        const rawFrom = getString(call.args, 'from');
        const rawTo = getString(call.args, 'to');
        if (!rawFrom || !rawTo) return { ok: false, output: 'from and to are required.' };
        const from = canonicalizePath(rawFrom, baseDir);
        const to = canonicalizePath(rawTo, baseDir);
        await mkdir(path.dirname(to), { recursive: true });
        await rename(from, to);
        return { ok: true, output: `Moved ${from} -> ${to}` };
      }

      case 'run_shell': {
        const command = getString(call.args, 'command');
        if (!command.trim()) return { ok: false, output: 'command is required.' };
        const cwd = canonicalizePath(getString(call.args, 'cwd', baseDir), baseDir);
        const timeoutRaw = Number(call.args.timeoutMs);
        const timeoutMs =
          Number.isFinite(timeoutRaw) && timeoutRaw > 0
            ? Math.min(timeoutRaw, 60_000)
            : DEFAULT_SHELL_TIMEOUT_MS;

        return await runShellWithTimeout(command, cwd, timeoutMs, options.signal);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, output: msg };
  }
}

function runShellWithTimeout(
  command: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<PcToolExecutionResult> {
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', command], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (ok: boolean, output: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      const trimmed = output.slice(0, MAX_OUTPUT_CHARS);
      resolve({ ok, output: trimmed });
    };

    const onAbort = (): void => {
      child.kill('SIGTERM');
      finish(false, 'Cancelled by user.');
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort);
    }

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(false, `Command timed out after ${timeoutMs}ms.`);
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS) {
        stdout += chunk.toString('utf8');
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS) {
        stderr += chunk.toString('utf8');
      }
    });
    child.on('error', (err: Error) => finish(false, err.message));
    child.on('close', (code: number | null) => {
      const combined = [stdout.trim(), stderr.trim() ? `[stderr]\n${stderr.trim()}` : '']
        .filter(Boolean)
        .join('\n');
      finish(code === 0, combined || `(exit code ${code ?? -1})`);
    });
  });
}
