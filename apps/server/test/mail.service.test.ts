import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailService } from '../src/modules/mail/mail.service.js';
import type { AppConfigService } from '../src/config/app-config.service.js';
import type { DbService } from '../src/db/db.service.js';
import type { siteSetting } from '../src/db/schema/index.js';

// P0-5: the console/fallback log path used to print the full body, including
// the one-time token URL. In production only recipient and subject may appear.

type SiteSettingRow = typeof siteSetting.$inferSelect;

const TOKEN_URL = 'http://localhost:3000/verify-email?token=one-time-secret-token';

function makeService(isProduction: boolean): {
  service: MailService;
  log: ReturnType<typeof vi.fn>;
  warn: ReturnType<typeof vi.fn>;
} {
  const log = vi.fn();
  const warn = vi.fn();
  const service = new MailService(
    {
      db: {
        select: () => ({ from: async (): Promise<SiteSettingRow[]> => [] }),
      },
    } as unknown as DbService,
    {
      isProduction,
      mailProvider: 'console',
      mailFrom: 'noreply@example.com',
      smtpHost: null,
      smtpPort: null,
      smtpUser: null,
      smtpPass: null,
      betterAuthSecret: 'test-secret',
    } as unknown as AppConfigService,
  );
  // The Nest Logger on the class was constructed before we can spy on it.
  Object.assign(service as unknown as Record<string, unknown>, {
    logger: { log, warn },
  });
  return { service, log, warn };
}

describe('MailService log redaction', () => {
  let originalNodeEnv: string | undefined;

  beforeEach(() => {
    originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    vi.restoreAllMocks();
  });

  it('prints the verify link outside production (console provider)', async () => {
    const { service, log } = makeService(false);
    await service.sendVerificationEmail({ email: 'u@example.com', name: 'u', url: TOKEN_URL });
    const logged = log.mock.calls.map((call) => call.join(' ')).join('\n');
    expect(logged).toContain('[mail:console]');
    expect(logged).toContain(TOKEN_URL);
  });

  it('withholds the body in production (console provider)', async () => {
    const { service, log } = makeService(true);
    await service.sendVerificationEmail({ email: 'u@example.com', name: 'u', url: TOKEN_URL });
    const logged = log.mock.calls.map((call) => call.join(' ')).join('\n');
    expect(logged).toContain('[mail:console]');
    expect(logged).toContain('to=u@example.com');
    expect(logged).not.toContain(TOKEN_URL);
    expect(logged).not.toContain('one-time-secret-token');
  });
});
