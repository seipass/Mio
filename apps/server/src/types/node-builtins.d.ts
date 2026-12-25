/**
 * Minimal ambient type declarations for the Node.js 24 built-ins used by @mio/server.
 * Keeps @mio/server zero-external-dependency without touching root package-lock.json.
 */

interface BufferEncodingMap {
  utf8: 'utf8';
  'utf-8': 'utf-8';
  hex: 'hex';
  base64: 'base64';
  base64url: 'base64url';
  latin1: 'latin1';
  binary: 'binary';
}

interface Buffer extends Uint8Array {
  toString(encoding?: keyof BufferEncodingMap | string, start?: number, end?: number): string;
  length: number;
  subarray(start?: number, end?: number): Buffer;
  indexOf(value: string | number | Uint8Array, byteOffset?: number): number;
}

declare const Buffer: {
  from(data: string, encoding?: string): Buffer;
  from(data: ArrayBufferLike | Uint8Array | readonly number[]): Buffer;
  alloc(size: number, fill?: number | string): Buffer;
  concat(list: readonly Uint8Array[], totalLength?: number): Buffer;
  byteLength(str: string, encoding?: string): number;
  isBuffer(obj: unknown): obj is Buffer;
};

declare const process: {
  env: Record<string, string | undefined>;
  cwd(): string;
  uptime(): number;
  on(event: string, listener: (...args: unknown[]) => void): void;
  exit(code?: number): never;
};

declare module 'node:http' {
  export interface IncomingHttpHeaders {
    [key: string]: string | string[] | undefined;
  }

  export interface IncomingMessage {
    method?: string;
    url?: string;
    headers: IncomingHttpHeaders;
    socket: {
      encrypted?: boolean;
      remoteAddress?: string;
    };
    on(event: 'data', listener: (chunk: Buffer) => void): this;
    on(event: 'end', listener: () => void): this;
    on(event: 'close', listener: () => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
    destroy(): void;
  }

  export interface ServerResponse {
    statusCode: number;
    headersSent: boolean;
    writableEnded: boolean;
    setHeader(name: string, value: string | number | readonly string[]): this;
    getHeader(name: string): string | number | string[] | undefined;
    writeHead(statusCode: number, headers?: Record<string, string | number | readonly string[]>): this;
    write(chunk: string | Uint8Array): boolean;
    end(chunk?: string | Uint8Array): this;
    flushHeaders(): void;
    on(event: 'close', listener: () => void): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
  }

  export type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;

  export interface Server {
    listen(port: number, host?: string, callback?: () => void): this;
    listen(port: number, callback?: () => void): this;
    close(callback?: (err?: Error) => void): this;
    address(): { port: number; address: string; family: string } | string | null;
    on(event: string, listener: (...args: unknown[]) => void): this;
  }

  export function createServer(requestListener?: RequestListener): Server;
}

declare module 'node:sqlite' {
  export type SQLInputValue = null | number | bigint | string | Uint8Array;
  export type SQLOutputValue = null | number | bigint | string | Uint8Array;

  export interface RunResult {
    changes: number;
    lastInsertRowid: number | bigint;
  }

  export interface StatementSync {
    all(...params: SQLInputValue[]): Record<string, SQLOutputValue>[];
    get(...params: SQLInputValue[]): Record<string, SQLOutputValue> | undefined;
    run(...params: SQLInputValue[]): RunResult;
  }

  export class DatabaseSync {
    constructor(location: string, options?: { open?: boolean; readOnly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
    readonly isOpen: boolean;
  }
}

declare module 'node:crypto' {
  export function randomBytes(size: number): Buffer;
  export function randomUUID(): string;
  export function createHash(algorithm: string): {
    update(data: string | Uint8Array): { digest(encoding: 'hex' | 'base64' | 'base64url'): string };
  };
  export function createHmac(algorithm: string, key: string | Uint8Array): {
    update(data: string | Uint8Array): { digest(encoding: 'hex' | 'base64' | 'base64url'): string };
  };
  export function scryptSync(
    password: string | Uint8Array,
    salt: string | Uint8Array,
    keylen: number,
    options?: { N?: number; r?: number; p?: number; maxmem?: number },
  ): Buffer;
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
}

declare module 'node:fs' {
  export interface Stats {
    size: number;
    mtime: Date;
    mtimeMs: number;
    isFile(): boolean;
    isDirectory(): boolean;
  }
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readFileSync(path: string): Buffer;
  export function writeFileSync(path: string, data: string | Uint8Array, encoding?: 'utf8'): void;
  export function statSync(path: string): Stats;
  export function realpathSync(path: string): string;
}

declare module 'node:fs/promises' {
  export interface Dirent {
    name: string;
    isFile(): boolean;
    isDirectory(): boolean;
  }
  export function readFile(path: string, encoding: 'utf8'): Promise<string>;
  export function readFile(path: string): Promise<Buffer>;
  export function writeFile(path: string, data: string | Uint8Array, encoding?: 'utf8'): Promise<void>;
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>;
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  export function cp(
    src: string,
    dest: string,
    options?: { recursive?: boolean; force?: boolean },
  ): Promise<void>;
  export function readdir(path: string): Promise<string[]>;
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>;
  export function stat(path: string): Promise<{
    size: number;
    mtime: Date;
    mtimeMs: number;
    isFile(): boolean;
    isDirectory(): boolean;
  }>;
  export function lstat(path: string): Promise<{
    size: number;
    mtime: Date;
    mtimeMs: number;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }>;
  export function access(path: string): Promise<void>;
  export function rename(oldPath: string, newPath: string): Promise<void>;
  export function realpath(path: string): Promise<string>;
  export function unlink(path: string): Promise<void>;
}

declare module 'node:child_process' {
  export interface ChildProcessStream {
    on(event: 'data', listener: (chunk: Buffer) => void): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
  }
  export interface ChildProcess {
    stdout: ChildProcessStream | null;
    stderr: ChildProcessStream | null;
    pid?: number;
    killed: boolean;
    kill(signal?: string): boolean;
    on(event: 'close', listener: (code: number | null, signal: string | null) => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
    on(event: string, listener: (...args: unknown[]) => void): this;
  }
  export function spawn(
    command: string,
    args?: readonly string[],
    options?: {
      cwd?: string;
      env?: Record<string, string | undefined>;
      shell?: boolean | string;
      stdio?: 'pipe' | 'ignore' | Array<'pipe' | 'ignore'>;
    },
  ): ChildProcess;
}

declare module 'node:path' {
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string, suffix?: string): string;
  export function extname(p: string): string;
  export function relative(from: string, to: string): string;
  export function normalize(p: string): string;
  export const sep: string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
  export function pathToFileURL(path: string): URL;
}
