import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  AuthLoginRequest,
  AuthLogoutResponse,
  AuthSessionResponse,
  AuthSetupRequest,
  AuthStatus,
  ChangePasswordRequest,
  LogoutAllResponse,
} from '@mio/shared';
import type { ServerConfig } from '../config.js';
import type { MainDatabase } from '../db/mainDb.js';
import { AppError } from '../errors.js';
import { buildCookie, isHttpsRequest, parseCookies } from '../utils/http.js';

const MIN_PASSWORD_LENGTH = 8;
const SCRYPT_KEYLEN = 64;
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export class RateLimitedError extends AppError {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super(
      'RATE_LIMITED',
      `ログイン試行回数が上限に達しました。${retryAfterSeconds}秒後に再度お試しください。`,
      429,
      { retryAfterSeconds },
    );
    this.name = 'RateLimitedError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

interface LoginAttemptBucket {
  failures: number;
  resetAtMs: number;
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function signToken(rawId: string, secret: string): string {
  const sig = createHmac('sha256', secret).update(rawId).digest('base64url');
  return `${rawId}.${sig}`;
}

function verifySignedToken(token: string, secret: string): boolean {
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const rawId = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!rawId || !sig) return false;
  const expectedSig = createHmac('sha256', secret).update(rawId).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export class AuthService {
  private readonly db: MainDatabase;
  private readonly config: ServerConfig;
  private readonly loginAttempts = new Map<string, LoginAttemptBucket>();

  constructor(db: MainDatabase, config: ServerConfig) {
    this.db = db;
    this.config = config;
  }

  private getClientIp(req: IncomingMessage): string {
    const fwd = req.headers['x-forwarded-for'];
    const raw = Array.isArray(fwd) ? fwd[0] : fwd;
    const first = raw?.split(',')[0]?.trim();
    return first || req.socket.remoteAddress || 'unknown';
  }

  private checkLoginRateLimit(ip: string): void {
    const now = Date.now();
    const bucket = this.loginAttempts.get(ip);
    if (!bucket) return;
    if (now >= bucket.resetAtMs) {
      this.loginAttempts.delete(ip);
      return;
    }
    if (bucket.failures >= LOGIN_MAX_FAILURES) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000));
      throw new RateLimitedError(retryAfter);
    }
  }

  private recordLoginFailure(ip: string): void {
    const now = Date.now();
    const bucket = this.loginAttempts.get(ip);
    if (!bucket || now >= bucket.resetAtMs) {
      this.loginAttempts.set(ip, { failures: 1, resetAtMs: now + LOGIN_WINDOW_MS });
    } else {
      bucket.failures += 1;
    }
  }

  private resetLoginFailures(ip: string): void {
    this.loginAttempts.delete(ip);
  }

  private isSecureCookie(req: IncomingMessage): boolean {
    if (this.config.cookieSecure !== undefined) return this.config.cookieSecure;
    return isHttpsRequest(req);
  }

  private extractSessionToken(req: IncomingMessage): string | null {
    const rawCookie = req.headers.cookie;
    const cookieHeader = Array.isArray(rawCookie) ? rawCookie.join('; ') : rawCookie;
    const cookies = parseCookies(cookieHeader);
    const cookieVal = cookies[this.config.sessionCookieName];
    if (cookieVal) return cookieVal;
    return null;
  }

  private issueSessionCookie(
    req: IncomingMessage,
    res: ServerResponse,
    secret: string,
    rememberMe: boolean,
  ): string {
    const ttlMs = rememberMe ? this.config.rememberMeTtlMs : this.config.sessionTtlMs;
    const rawId = randomBytes(32).toString('base64url');
    const signedToken = signToken(rawId, secret);
    const tokenHash = hashToken(signedToken);
    const expiresDate = new Date(Date.now() + ttlMs);
    const expiresAt = expiresDate.toISOString();

    this.db.pruneExpiredSessions();
    this.db.createSession(tokenHash, expiresAt);

    const cookie = buildCookie(this.config.sessionCookieName, signedToken, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: this.isSecureCookie(req),
      path: '/',
      maxAgeSeconds: Math.floor(ttlMs / 1000),
      expires: expiresDate,
    });
    res.setHeader('Set-Cookie', cookie);
    return expiresAt;
  }

  private clearSessionCookie(req: IncomingMessage, res: ServerResponse): void {
    const cookie = buildCookie(this.config.sessionCookieName, '', {
      httpOnly: true,
      sameSite: 'Lax',
      secure: this.isSecureCookie(req),
      path: '/',
      maxAgeSeconds: 0,
      expires: new Date(0),
    });
    res.setHeader('Set-Cookie', cookie);
  }

  verifyRequest(req: IncomingMessage): { authenticated: boolean; expiresAt?: string } {
    const owner = this.db.getAuthOwner();
    if (!owner) return { authenticated: false };
    const token = this.extractSessionToken(req);
    if (!token) return { authenticated: false };
    if (!verifySignedToken(token, owner.sessionSecret)) return { authenticated: false };
    const session = this.db.getSession(hashToken(token));
    if (!session) return { authenticated: false };
    if (session.expiresAt <= new Date().toISOString()) {
      this.db.deleteSession(session.tokenHash);
      return { authenticated: false };
    }
    return { authenticated: true, expiresAt: session.expiresAt };
  }

  requireAuth(req: IncomingMessage): void {
    const check = this.verifyRequest(req);
    if (!check.authenticated) {
      throw new AppError('UNAUTHORIZED', '認証が必要です。ログインしてください。', 401);
    }
  }

  getStatus(req: IncomingMessage): AuthStatus {
    const owner = this.db.getAuthOwner();
    if (!owner) {
      return {
        initialized: false,
        authenticated: false,
        methods: ['password'],
      };
    }
    const check = this.verifyRequest(req);
    return {
      initialized: true,
      authenticated: check.authenticated,
      methods: ['password'],
      ...(owner.ownerName ? { ownerName: owner.ownerName } : {}),
      ...(check.expiresAt ? { expiresAt: check.expiresAt } : {}),
    };
  }

  setup(req: IncomingMessage, res: ServerResponse, body: AuthSetupRequest): AuthSessionResponse {
    if (this.db.getAuthOwner()) {
      throw new AppError('CONFLICT', '初期設定はすでに完了しています。ログインしてください。', 409);
    }
    if (typeof body.password !== 'string' || body.password.length < MIN_PASSWORD_LENGTH) {
      throw new AppError(
        'VALIDATION_ERROR',
        `パスワードは${MIN_PASSWORD_LENGTH}文字以上で設定してください。`,
      );
    }
    const ownerName =
      typeof body.ownerName === 'string' && body.ownerName.trim().length > 0
        ? body.ownerName.trim().slice(0, 60)
        : undefined;
    const owner = this.db.createAuthOwner(hashPassword(body.password), ownerName);
    const expiresAt = this.issueSessionCookie(req, res, owner.sessionSecret, true);
    return {
      authenticated: true,
      ...(owner.ownerName ? { ownerName: owner.ownerName } : {}),
      expiresAt,
    };
  }

  login(req: IncomingMessage, res: ServerResponse, body: AuthLoginRequest): AuthSessionResponse {
    const owner = this.db.getAuthOwner();
    if (!owner) {
      throw new AppError('CONFLICT', '先に初期パスワードの設定を行ってください。', 409);
    }
    const ip = this.getClientIp(req);
    this.checkLoginRateLimit(ip);
    if (typeof body.password !== 'string' || body.password.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'パスワードを入力してください。');
    }
    if (!verifyPassword(body.password, owner.passwordHash)) {
      this.recordLoginFailure(ip);
      throw new AppError('UNAUTHORIZED', 'パスワードが正しくありません。', 401);
    }
    this.resetLoginFailures(ip);
    const expiresAt = this.issueSessionCookie(req, res, owner.sessionSecret, Boolean(body.rememberMe));
    return {
      authenticated: true,
      ...(owner.ownerName ? { ownerName: owner.ownerName } : {}),
      expiresAt,
    };
  }

  changePassword(
    req: IncomingMessage,
    res: ServerResponse,
    body: ChangePasswordRequest,
  ): { ok: true } {
    const owner = this.db.getAuthOwner();
    if (!owner) {
      throw new AppError('CONFLICT', '先に初期パスワードの設定を行ってください。', 409);
    }
    if (!verifyPassword(body.currentPassword, owner.passwordHash)) {
      throw new AppError('UNAUTHORIZED', '現在のパスワードが正しくありません。', 401);
    }
    if (typeof body.newPassword !== 'string' || body.newPassword.length < MIN_PASSWORD_LENGTH) {
      throw new AppError(
        'VALIDATION_ERROR',
        `新しいパスワードは${MIN_PASSWORD_LENGTH}文字以上で設定してください。`,
      );
    }
    this.db.updateAuthOwnerPassword(hashPassword(body.newPassword));
    // Revoke all existing sessions and issue a fresh cookie for this current device
    this.db.deleteAllSessions();
    this.issueSessionCookie(req, res, owner.sessionSecret, true);
    return { ok: true };
  }

  logoutAll(req: IncomingMessage, res: ServerResponse): LogoutAllResponse {
    const revokedSessions = this.db.deleteAllSessions();
    this.clearSessionCookie(req, res);
    return { ok: true, revokedSessions };
  }

  logout(req: IncomingMessage, res: ServerResponse): AuthLogoutResponse {
    const token = this.extractSessionToken(req);
    if (token) {
      this.db.deleteSession(hashToken(token));
    }
    this.clearSessionCookie(req, res);
    return { ok: true, authenticated: false };
  }

  /**
   * Mints a short-lived HMAC capability token scoped strictly to a single Space ID
   * so opaque-origin sandboxed iframes can load their static subresources (JS/CSS/images)
   * even when SameSite=Lax cookies are omitted by the browser.
   */
  issueSpaceAssetToken(spaceId: string, ttlMs = 60 * 60 * 1000): string {
    const owner = this.db.getAuthOwner();
    if (!owner) {
      throw new AppError('UNAUTHORIZED', 'Authentication is not initialized.', 401);
    }
    const expiresAtSec = Math.floor((Date.now() + ttlMs) / 1000);
    const payload = `${spaceId}:${expiresAtSec}`;
    const sig = createHmac('sha256', owner.sessionSecret).update(payload).digest('base64url');
    return `${expiresAtSec}.${sig}`;
  }

  verifySpaceAssetToken(spaceId: string, token: string | null | undefined): boolean {
    if (!token) return false;
    const owner = this.db.getAuthOwner();
    if (!owner) return false;
    const dot = token.indexOf('.');
    if (dot <= 0) return false;
    const expStr = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expiresAtSec = Number.parseInt(expStr, 10);
    if (!Number.isFinite(expiresAtSec) || expiresAtSec <= Math.floor(Date.now() / 1000)) {
      return false;
    }
    const expectedSig = createHmac('sha256', owner.sessionSecret)
      .update(`${spaceId}:${expiresAtSec}`)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
}
