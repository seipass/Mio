import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  SPACE_RPC_CHANNEL,
  type MioDesignTokens,
  type SpaceSdkHostConfig,
} from '@mio/shared';
import type { MainDatabase } from '../db/mainDb.js';
import type { SpaceService } from './spaceService.js';
import { guessMimeType, isHttpsRequest, resolveSafeChildPath, sendError, sendJson } from '../utils/http.js';
import { AppError } from '../errors.js';

export function getThemeTokens(db: MainDatabase): MioDesignTokens {
  const settings = db.getStoredSettings();
  return settings.theme === 'dark' ? DEFAULT_DARK_TOKENS : DEFAULT_LIGHT_TOKENS;
}

/**
 * Resolves the explicit external origin of this HTTP request (respecting reverse-proxy headers)
 * so opaque-origin sandboxed iframes can reference assets in CSP and `<script>`/`<link>` tags.
 */
export function resolveRequestOrigin(req: IncomingMessage): string {
  const proto = isHttpsRequest(req) ? 'https' : 'http';
  const fwdHost = req.headers['x-forwarded-host'];
  const rawHost = Array.isArray(fwdHost)
    ? fwdHost[0]
    : (fwdHost ?? (Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host));
  const host = (rawHost?.split(',')[0]?.trim() || '127.0.0.1:3100').replace(/[^a-zA-Z0-9.:[\]-]/g, '');
  return `${proto}://${host}`;
}

export function injectSpaceSdkIntoHtml(
  html: string,
  config: SpaceSdkHostConfig,
  options: { origin?: string; assetToken?: string } = {},
): string {
  const originPrefix = options.origin ?? '';
  const safeJson = JSON.stringify(config).replace(/</g, '\\u003c');
  const injection = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<link rel="stylesheet" href="${originPrefix}/sdk/mio-space-theme.css">`,
    `<script>window.__MIO_SPACE_CONFIG__=${safeJson};</script>`,
    `<script src="${originPrefix}/sdk/mio-space-sdk.browser.js"></script>`,
  ].join('\n');

  let result = html;
  // Append short-lived capability token to local relative src/href attributes so opaque-origin
  // iframes (which omit SameSite=Lax cookies on subresource requests) can load ./app.js, ./styles.css, etc.
  if (options.assetToken) {
    const encodedToken = encodeURIComponent(options.assetToken);
    result = result.replace(
      /\b(src|href)=(["'])(?!https?:\/\/|\/\/|data:|blob:|mailto:|#|\/sdk\/|\/spaces-sandbox\/|\/spaces\/)([^"']+)\2/gi,
      (_match, attr: string, quote: string, val: string) => {
        if (val.includes('mio_cap=')) return `${attr}=${quote}${val}${quote}`;
        const hashIdx = val.indexOf('#');
        const base = hashIdx === -1 ? val : val.slice(0, hashIdx);
        const hash = hashIdx === -1 ? '' : val.slice(hashIdx);
        const sep = base.includes('?') ? '&' : '?';
        return `${attr}=${quote}${base}${sep}mio_cap=${encodedToken}${hash}${quote}`;
      },
    );
  }

  // Avoid duplicate injection if already present
  if (result.includes('/sdk/mio-space-sdk.browser.js')) {
    return result;
  }

  const headCloseIdx = result.search(/<\/head>/i);
  if (headCloseIdx !== -1) {
    return result.slice(0, headCloseIdx) + '\n' + injection + '\n' + result.slice(headCloseIdx);
  }
  const headOpenMatch = /<head[^>]*>/i.exec(result);
  if (headOpenMatch) {
    const insertAt = headOpenMatch.index + headOpenMatch[0].length;
    return result.slice(0, insertAt) + '\n' + injection + '\n' + result.slice(insertAt);
  }
  return `<!doctype html><html><head>${injection}</head><body>${result}</body></html>`;
}

/**
 * CSP tailored for sandboxed iframes without `allow-same-origin` (opaque `'null'` origin).
 * Explicitly allows the server origin because `'self'` does not match inside opaque origins,
 * while strictly blocking network egress (`connect-src 'none'`), form submits, `<base>`, and objects.
 */
export function buildSpaceCspHeader(origin?: string): string {
  const srcOrigin = origin ? ` ${origin}` : '';
  return [
    `default-src 'self'${srcOrigin} data: blob:`,
    `script-src 'self'${srcOrigin} 'unsafe-inline'`,
    `style-src 'self'${srcOrigin} 'unsafe-inline'`,
    `img-src 'self'${srcOrigin} data: blob: https:`,
    `font-src 'self'${srcOrigin} data:`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join('; ');
}

export async function serveSdkAsset(
  sdkDistDir: string,
  fileName: string,
  res: ServerResponse,
): Promise<void> {
  const allowed = new Set(['mio-space-sdk.browser.js', 'mio-space-theme.css']);
  if (!allowed.has(fileName)) {
    throw new AppError('NOT_FOUND', `SDK asset '${fileName}' not found.`);
  }
  const filePath = path.join(sdkDistDir, fileName);
  const crossOriginHeaders: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (!existsSync(filePath)) {
    // Graceful empty fallback if @mio/space-sdk hasn't finished building yet
    const isCss = fileName.endsWith('.css');
    const body = isCss
      ? '/* @mio/space-sdk theme CSS not built yet */\n'
      : '/* @mio/space-sdk browser bundle not built yet */\n';
    res.writeHead(200, {
      ...crossOriginHeaders,
      'Content-Type': isCss ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return;
  }
  const data = await readFile(filePath);
  res.writeHead(200, {
    ...crossOriginHeaders,
    'Content-Type': guessMimeType(filePath),
    'Content-Length': data.length,
    'Cache-Control': 'public, max-age=60',
  });
  res.end(data);
}

export function isHtmlSubPath(subPath: string): boolean {
  const cleaned = subPath.replace(/^\/+/, '');
  if (!cleaned || cleaned.endsWith('/')) return true;
  const ext = path.extname(cleaned).toLowerCase();
  return ext === '' || ext === '.html' || ext === '.htm';
}

export async function serveSpaceRuntime(
  spaceId: string,
  subPath: string,
  spaceService: SpaceService,
  db: MainDatabase,
  res: ServerResponse,
  options: { origin?: string; assetToken?: string } = {},
): Promise<void> {
  try {
    const space = spaceService.get(spaceId);
    const activeDir = spaceService.getActiveDir(spaceId);
    const csp = buildSpaceCspHeader(options.origin);
    if (!existsSync(activeDir)) {
      const placeholder = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(space.title)}</title></head><body style="font-family:sans-serif;padding:2rem;text-align:center;"><h2>${escapeHtml(space.icon)} ${escapeHtml(space.title)}</h2><p>ただいま準備中です…</p></body></html>`;
      const tokens = getThemeTokens(db);
      const html = injectSpaceSdkIntoHtml(
        placeholder,
        {
          spaceId: space.id,
          version: space.version,
          tokens,
          rpcChannel: SPACE_RPC_CHANNEL,
        },
        options,
      );
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    const cleaned = subPath.replace(/^\/+/, '') || space.manifest.entry || 'index.html';
    const filePath = resolveSafeChildPath(activeDir, cleaned);
    if (!filePath) {
      throw new AppError('FORBIDDEN', 'Invalid Space runtime path.');
    }

    let resolvedPath = filePath;
    if (!existsSync(resolvedPath)) {
      throw new AppError('NOT_FOUND', `Space file '${cleaned}' not found.`);
    }
    const st = await stat(resolvedPath);
    if (st.isDirectory()) {
      resolvedPath = path.join(resolvedPath, 'index.html');
      if (!existsSync(resolvedPath)) {
        throw new AppError('NOT_FOUND', 'index.html not found.');
      }
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const commonHeaders: Record<string, string | number> = {
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    };

    if (ext === '.html' || ext === '.htm') {
      const rawHtml = await readFile(resolvedPath, 'utf8');
      const tokens = getThemeTokens(db);
      const injected = injectSpaceSdkIntoHtml(
        rawHtml,
        {
          spaceId: space.id,
          version: space.version,
          tokens,
          rpcChannel: SPACE_RPC_CHANNEL,
        },
        options,
      );
      const buf = Buffer.from(injected, 'utf8');
      res.writeHead(200, {
        ...commonHeaders,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': buf.length,
      });
      res.end(buf);
      return;
    }

    const data = await readFile(resolvedPath);
    res.writeHead(200, {
      ...commonHeaders,
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Content-Type': guessMimeType(resolvedPath),
      'Content-Length': data.length,
    });
    res.end(data);
  } catch (err) {
    if (err instanceof AppError) {
      sendJson(res, err.statusCode, { error: { code: err.code, message: err.message } });
      return;
    }
    sendError(res, err);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
