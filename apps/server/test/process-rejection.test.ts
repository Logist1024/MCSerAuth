import { expect, test, vi } from 'vitest';
import type { Logger } from 'nestjs-pino';
import { registerUnhandledRejectionLogging } from '../src/http/process-rejection.js';

test('unhandled rejections are logged structurally instead of crashing silently', () => {
  const error = new Error('boom');
  const logger = { error: vi.fn() } as unknown as Logger;

  registerUnhandledRejectionLogging(logger);
  const handled = process.emit('unhandledRejection', error, Promise.resolve());

  // `true` means at least one listener received the event, i.e. Node's
  // default crash-on-rejection no longer applies.
  expect(handled).toBe(true);
  expect(logger.error).toHaveBeenCalledWith({ err: error }, 'unhandledRejection', 'Process');
});
