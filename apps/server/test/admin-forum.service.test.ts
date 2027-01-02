import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { type OAuthService } from '../src/modules/auth/oauth.service.js';
import { AdminForumService } from '../src/modules/admin/admin-forum.service.js';
import { NotificationsService } from '../src/modules/forum/notifications.service.js';
import type { AdminActor } from '../src/modules/admin/admin-access.service.js';
import type { ForumService } from '../src/modules/forum/forum.service.js';
import type { ProgressService } from '../src/modules/growth/progress.service.js';
import type { BanUserRequest } from '@mcserauth/shared';
import {
  moderationLog,
  player as playerTable,
  report as reportTable,
  token as tokenTable,
  user as userTable,
} from '../src/db/schema/index.js';
import { createTestContext, type TestContext } from './helpers/db.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// P1-7: banUser must write ban state, token revocation and the audit entry
// atomically, and handleReport must be a conditional claim — a second
// concurrent reviewer gets 409 instead of double-writing.

const actor: AdminActor = {
  userId: 'admin-1',
  role: 'superadmin',
  permissions: [],
  user: { id: 'admin-1', name: 'Admin', email: 'admin@example.com' } as AdminActor['user'],
} as unknown as AdminActor;

/** getUserSummary only needs the aggregate getters; return empty maps. */
const progressStub = {
  badgesFor: async (): Promise<Map<string, never>> => new Map<string, never>(),
  walletsFor: async (): Promise<Map<string, never>> => new Map<string, never>(),
} as unknown as ProgressService;

async function makeService(ctx: TestContext): Promise<AdminForumService> {
  return new AdminForumService(
    ctx.db,
    {} as ForumService,
    new NotificationsService(ctx.db),
    progressStub,
    {} as OAuthService,
  );
}

describe('AdminForumService banUser and handleReport (P1-7)', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.db.db.insert(userTable).values([
      { id: 'admin-1', email: 'admin@example.com', name: 'Admin', role: 'superadmin' },
      { id: 'target-1', email: 'target@example.com', name: 'Target', role: 'user' },
    ]);
  });

  afterEach(async () => {
    await ctx.cleanup();
  });

  it('banUser writes ban state, token revocation and the audit log', async () => {
    const now = Date.now();
    await ctx.db.db.insert(playerTable).values({
      uuid: 'p-target-1',
      userId: 'target-1',
      nickname: 'Target',
      banned: false,
    });
    await ctx.db.db.insert(tokenTable).values({
      playerUuid: 'p-target-1',
      accessTokenHash: 'a'.repeat(128),
      refreshTokenHash: 'r'.repeat(128),
      expiresAt: new Date(now + 86_400_000),
      createdAt: new Date(now),
    });

    const service = await makeService(ctx);
    const summary = await service.banUser(actor, 'target-1', {
      reason: 'spam',
    } as BanUserRequest);

    expect(summary.banned).toBe(true);
    const users = await ctx.db.db.select().from(userTable);
    expect(users.find((row) => row.id === 'target-1')?.banned).toBe(true);
    const players = await ctx.db.db.select().from(playerTable);
    expect(players.find((row) => row.userId === 'target-1')?.banned).toBe(true);
    const tokens = await ctx.db.db.select().from(tokenTable);
    expect(tokens[0]?.revokedAt).not.toBeNull();
    const logs = await ctx.db.db.select().from(moderationLog);
    expect(logs.some((row) => row.action === 'ban_user' && row.targetId === 'target-1')).toBe(true);
  });

  it('handleReport: exactly one of two concurrent claims succeeds, the other 409s', async () => {
    const now = new Date();
    await ctx.db.db.insert(reportTable).values({
      reporterId: 'target-1',
      targetType: 'post',
      targetId: '42',
      reason: 'spam',
      status: 'pending',
      createdAt: now,
    });
    const report = (await ctx.db.db.select().from(reportTable))[0];
    if (report === undefined) {
      throw new Error('report row missing');
    }

    const service = await makeService(ctx);
    const results = await Promise.allSettled([
      service.handleReport(actor, report.id, 'resolved', { reason: 'ok' }),
      service.handleReport(actor, report.id, 'rejected', { reason: 'no' }),
    ]);

    const settled = results.map((result) => result.status);
    expect(settled.sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = results.find((result) => result.status === 'rejected') as
      PromiseRejectedResult | undefined;
    expect(rejected?.reason).toBeInstanceOf(ConflictException);

    const reports = await ctx.db.db.select().from(reportTable);
    expect(reports[0]?.status).not.toBe('pending');
    // Exactly one handler recorded.
    expect(reports[0]?.handledBy).toBe('admin-1');
  });

  it('handleReport on a missing report throws NotFound, not Conflict', async () => {
    const service = await makeService(ctx);
    await expect(service.handleReport(actor, 999, 'resolved', {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('banUser refuses a same-rank or self target', async () => {
    const service = await makeService(ctx);
    await expect(service.banUser(actor, 'admin-1', {} as BanUserRequest)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
