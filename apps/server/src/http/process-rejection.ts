import { Logger } from 'nestjs-pino';

/**
 * Defense in depth for unhandled promise rejections.
 *
 * Without any listener Node crashes the process with only its default
 * one-line output; registering a listener keeps the process alive instead, so
 * the correctness side is owned by awaiting every promise (enforced by the
 * no-floating-promises lint rule) — this handler only guarantees a
 * structured log record of whatever still slips through.
 */
export function registerUnhandledRejectionLogging(logger: Logger): void {
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'unhandledRejection', 'Process');
  });
}
