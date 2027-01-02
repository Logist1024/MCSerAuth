import { BadRequestException, type ArgumentsHost } from '@nestjs/common';
import { type PinoLogger } from 'nestjs-pino';
import { ErrorCode, errorMessageFor } from '@mcserauth/shared';
import { describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { BusinessException } from '../src/common/exceptions/business.exception.js';
import { PROTOCOL_REQUEST_MARKER } from '../src/common/decorators/protocol-api.decorator.js';

// P0-4: a 5xx on a protocol endpoint used to echo the raw error text to the
// client (driver messages included). Only the log may carry details.

const SECRET = 'SQLITE_CONSTRAINT: user.email leaked';

interface CapturedResponse {
  status: number;
  body: unknown;
}

function runFilter(exception: unknown, isProtocol: boolean): CapturedResponse {
  const request: Record<string, unknown> = {
    originalUrl: '/api/profiles/session',
    method: 'GET',
    id: 1,
  };
  if (isProtocol) {
    request[PROTOCOL_REQUEST_MARKER] = true;
  }
  let captured: CapturedResponse = { status: 0, body: undefined };
  const response = {
    headersSent: false,
    status(status: number) {
      captured = { ...captured, status };
      return this;
    },
    json(body: unknown) {
      captured = { ...captured, body };
      return this;
    },
  };
  const host = {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ArgumentsHost;
  const logger = { setContext: vi.fn(), error: vi.fn(), warn: vi.fn() };
  new AllExceptionsFilter(logger as unknown as PinoLogger).catch(exception, host);
  return captured;
}

describe('AllExceptionsFilter error masking', () => {
  it('masks unexpected 5xx details on protocol endpoints', () => {
    const { status, body } = runFilter(new Error(SECRET), true);
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(body).toEqual({
      error: 'InternalServerException',
      errorMessage: errorMessageFor(ErrorCode.INTERNAL),
    });
  });

  it('keeps business error text on protocol endpoints', () => {
    const failure = new BusinessException(ErrorCode.SERVICE_UNAVAILABLE, 503, '服务器维护中');
    const { body } = runFilter(failure, true);
    expect(body).toMatchObject({ errorMessage: '服务器维护中' });
  });

  it('keeps 4xx detail text on protocol endpoints', () => {
    const { body } = runFilter(new BadRequestException('参数不合法'), true);
    expect(body).toMatchObject({ errorMessage: '参数不合法' });
  });

  it('masks unexpected 5xx details on envelope endpoints (regression)', () => {
    const { body } = runFilter(new Error(SECRET), false);
    expect(JSON.stringify(body)).not.toContain(SECRET);
    expect(body).toMatchObject({ message: errorMessageFor(ErrorCode.INTERNAL) });
  });
});
