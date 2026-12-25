import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** Resolve repo root from apps/server/dist/config.js (or src/config.ts). */
export const REPO_ROOT = path.resolve(__dirname, '../../..');

export interface ServerConfig {
  host: string;
  port: number;
  version: string;
  dataDir: string;
  mainDbPath: string;
  personaDir: string;
  spacesDir: string;
  uploadsDir: string;
  skillsDir: string;
  integrationsDir: string;
  defaultsDir: string;
  sdkDistDir: string;
  webDistDir: string;
  sessionCookieName: string;
  sessionTtlMs: number;
  rememberMeTtlMs: number;
  maxUploadBytes: number;
  maxJsonBodyBytes: number;
  /** Optional explicit override for cookie Secure attribute (auto-detected from HTTPS/X-Forwarded-Proto when undefined). */
  cookieSecure?: boolean;
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const dataDir = overrides.dataDir ?? (process.env.MIO_DATA_DIR ? path.resolve(process.env.MIO_DATA_DIR) : path.join(REPO_ROOT, 'data'));
  const portRaw = process.env.PORT;
  const parsedPort = portRaw ? Number.parseInt(portRaw, 10) : 3100;
  const port = overrides.port ?? (Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3100);

  return {
    host: overrides.host ?? process.env.HOST ?? '0.0.0.0',
    port,
    version: overrides.version ?? '0.1.0',
    dataDir,
    mainDbPath: overrides.mainDbPath ?? path.join(dataDir, 'mio.sqlite'),
    personaDir: overrides.personaDir ?? path.join(dataDir, 'persona'),
    spacesDir: overrides.spacesDir ?? path.join(dataDir, 'spaces'),
    uploadsDir: overrides.uploadsDir ?? path.join(dataDir, 'uploads'),
    skillsDir: overrides.skillsDir ?? path.join(dataDir, 'skills'),
    integrationsDir: overrides.integrationsDir ?? path.join(dataDir, 'integrations'),
    defaultsDir: overrides.defaultsDir ?? path.join(REPO_ROOT, 'defaults'),
    sdkDistDir: overrides.sdkDistDir ?? path.join(REPO_ROOT, 'packages/space-sdk/dist'),
    webDistDir: overrides.webDistDir ?? path.join(REPO_ROOT, 'apps/web/dist'),
    sessionCookieName: overrides.sessionCookieName ?? 'mio_session',
    sessionTtlMs: overrides.sessionTtlMs ?? 1000 * 60 * 60 * 24 * 7, // 7 days
    rememberMeTtlMs: overrides.rememberMeTtlMs ?? 1000 * 60 * 60 * 24 * 30, // 30 days
    maxUploadBytes: overrides.maxUploadBytes ?? 20 * 1024 * 1024, // 20 MB
    maxJsonBodyBytes: overrides.maxJsonBodyBytes ?? 12 * 1024 * 1024, // 12 MB (allows base64 image analyze)
    cookieSecure: overrides.cookieSecure,
  };
}
