/**
 * Authentication contracts (owner-only lock with password + session cookie).
 * Passkey support can be added in Phase 3 without breaking these contracts.
 */

import type { ISOTimestamp } from './common.js';

export type AuthMethod = 'password';

export interface AuthStatus {
  /** Whether the owner has completed initial password setup. */
  initialized: boolean;
  /** Whether the current request holds a valid authenticated session. */
  authenticated: boolean;
  /** Available authentication methods. */
  methods: AuthMethod[];
  /** Display name of the owner (optional). */
  ownerName?: string;
  /** Session expiration timestamp when authenticated. */
  expiresAt?: ISOTimestamp;
}

export interface AuthSetupRequest {
  /** Owner password (minimum 8 characters enforced by server). */
  password: string;
  /** Optional display name for the owner. */
  ownerName?: string;
}

export interface AuthLoginRequest {
  password: string;
  /** Keep session alive longer (e.g., 30 days) for trusted personal devices. */
  rememberMe?: boolean;
}

export interface AuthSessionResponse {
  authenticated: true;
  ownerName?: string;
  expiresAt: ISOTimestamp;
}

export interface AuthLogoutResponse {
  ok: true;
  authenticated: false;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  /** New owner password (minimum 8 characters enforced by server). */
  newPassword: string;
}

export interface LogoutAllResponse {
  ok: true;
  revokedSessions: number;
}
