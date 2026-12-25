import type { ApiErrorCode, JsonValue } from '@mio/shared';

export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly statusCode: number;
  readonly details?: Record<string, JsonValue>;

  constructor(
    code: ApiErrorCode,
    message: string,
    statusCode?: number,
    details?: Record<string, JsonValue>,
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode ?? defaultStatusForCode(code);
    this.details = details;
  }
}

function defaultStatusForCode(code: ApiErrorCode): number {
  switch (code) {
    case 'BAD_REQUEST':
    case 'VALIDATION_ERROR':
      return 400;
    case 'UNAUTHORIZED':
      return 401;
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'CONFLICT':
      return 409;
    case 'RATE_LIMITED':
      return 429;
    case 'PROVIDER_ERROR':
      return 502;
    case 'SPACE_ERROR':
    case 'INTERNAL_ERROR':
    default:
      return 500;
  }
}

export class SoulReadOnlyError extends AppError {
  constructor() {
    super('FORBIDDEN', 'SOUL.md is read-only for AI and cannot be modified by the assistant.', 403);
    this.name = 'SoulReadOnlyError';
  }
}
