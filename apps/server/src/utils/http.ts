import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ApiErrorResponse } from '@mio/shared';
import { AppError } from '../errors.js';

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders?: Record<string, string | string[]>,
): void {
  const payload = JSON.stringify(body);
  const headers: Record<string, string | number | readonly string[]> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  };
  res.writeHead(statusCode, headers);
  res.end(payload);
}

export function sendError(res: ServerResponse, err: unknown): void {
  if (err instanceof AppError) {
    const body: ApiErrorResponse = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    };
    const retryAfter =
      err.statusCode === 429 && err.details && typeof err.details.retryAfterSeconds === 'number'
        ? { 'Retry-After': String(err.details.retryAfterSeconds) }
        : undefined;
    sendJson(res, err.statusCode, body, retryAfter);
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  const body: ApiErrorResponse = {
    error: {
      code: 'INTERNAL_ERROR',
      message,
    },
  };
  sendJson(res, 500, body);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function isHttpsRequest(req: IncomingMessage): boolean {
  if (req.socket.encrypted) return true;
  const forwarded = req.headers['x-forwarded-proto'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0]?.trim().toLowerCase() === 'https';
  }
  return false;
}

export function buildCookie(
  name: string,
  value: string,
  options: {
    httpOnly?: boolean;
    sameSite?: 'Lax' | 'Strict' | 'None';
    secure?: boolean;
    path?: string;
    maxAgeSeconds?: number;
    expires?: Date;
  },
): string {
  const parts: string[] = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? '/'}`);
  if (options.maxAgeSeconds !== undefined) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  }
  if (options.expires) {
    parts.push(`Expires=${options.expires.toUTCString()}`);
  }
  if (options.httpOnly !== false) {
    parts.push('HttpOnly');
  }
  parts.push(`SameSite=${options.sameSite ?? 'Lax'}`);
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new AppError('BAD_REQUEST', `Request body exceeds maximum size (${maxBytes} bytes).`, 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export async function readJsonBody<T = unknown>(req: IncomingMessage, maxBytes: number): Promise<T> {
  const buf = await readRawBody(req, maxBytes);
  if (buf.length === 0) return {} as T;
  const text = buf.toString('utf8');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AppError('BAD_REQUEST', 'Invalid JSON body.');
  }
}

export interface ParsedMultipartFile {
  fieldName: string;
  fileName: string;
  mimeType: string;
  data: Buffer;
}

export function parseMultipartSingleFile(
  body: Buffer,
  contentTypeHeader: string,
): ParsedMultipartFile {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentTypeHeader);
  const boundaryStr = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundaryStr) {
    throw new AppError('BAD_REQUEST', 'Missing multipart boundary.');
  }

  const boundaryBuf = Buffer.from(`--${boundaryStr}`);
  const parts: Buffer[] = [];
  let pos = body.indexOf(boundaryBuf);

  while (pos !== -1) {
    const start = pos + boundaryBuf.length;
    if (body.subarray(start, start + 2).toString('utf8') === '--') break;
    const next = body.indexOf(boundaryBuf, start);
    if (next === -1) break;
    let part = body.subarray(start, next);
    // Strip leading CRLF / LF
    if (part[0] === 0x0d && part[1] === 0x0a) part = part.subarray(2);
    else if (part[0] === 0x0a) part = part.subarray(1);
    // Strip trailing CRLF / LF
    if (part.length >= 2 && part[part.length - 2] === 0x0d && part[part.length - 1] === 0x0a) {
      part = part.subarray(0, part.length - 2);
    } else if (part.length >= 1 && part[part.length - 1] === 0x0a) {
      part = part.subarray(0, part.length - 1);
    }
    parts.push(part);
    pos = next;
  }

  for (const part of parts) {
    const headerSep = part.indexOf(Buffer.from('\r\n\r\n'));
    const sepLen = headerSep !== -1 ? 4 : 2;
    const sepIdx = headerSep !== -1 ? headerSep : part.indexOf(Buffer.from('\n\n'));
    if (sepIdx === -1) continue;

    const headerText = part.subarray(0, sepIdx).toString('utf8');
    const data = part.subarray(sepIdx + sepLen);
    const dispMatch = /content-disposition:[^\n]*name="([^"]+)"/i.exec(headerText);
    const fileMatch = /filename="([^"]*)"/i.exec(headerText);
    if (!fileMatch) continue;

    const ctMatch = /content-type:\s*([^\r\n;]+)/i.exec(headerText);
    const fileName = path.basename(fileMatch[1] || 'upload.bin');
    const mimeType = ctMatch?.[1]?.trim() || 'application/octet-stream';
    const fieldName = dispMatch?.[1] || 'file';

    return { fieldName, fileName, mimeType, data };
  }

  throw new AppError('BAD_REQUEST', 'No file field found in multipart upload.');
}

/**
 * Safely resolves a user/URL-supplied relative path under a base root directory.
 * Returns null if the resolved path escapes baseDir.
 */
export function resolveSafeChildPath(baseDir: string, relativePath: string): string | null {
  const normalizedBase = path.resolve(baseDir);
  const cleaned = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(normalizedBase, cleaned);
  if (resolved === normalizedBase || resolved.startsWith(normalizedBase + path.sep)) {
    return resolved;
  }
  return null;
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
};

export function guessMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? 'application/octet-stream';
}

export function sanitizeHeaderFilename(name: string): string {
  return name.replace(/["\r\n\\]/g, '_');
}
