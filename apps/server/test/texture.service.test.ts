import { BadRequestException, NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { UploadQuotaService } from '../src/common/services/upload-quota.service.js';
import { TextureService } from '../src/modules/profiles/texture.service.js';
import { createProgressService } from './helpers/growth.js';
import { player, skin, user } from '../src/db/schema/index.js';
import { createTestContext, type TestContext } from './helpers/db.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
const PLAYER_UUID = 'c'.repeat(32);
const OTHER_PLAYER_UUID = 'd'.repeat(32);
async function png(width: number, height: number): Promise<Buffer> {
  return await sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 1 } },
  })
    .png()
    .toBuffer();
}
describe('TextureService', () => {
  let ctx: TestContext;
  let textures: TextureService;
  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.db.db.insert(user).values([
      { id: 'u1', email: 'u1@example.com', name: 'User One' },
      { id: 'u2', email: 'u2@example.com', name: 'User Two' },
      { id: 'admin1', email: 'admin@example.com', name: 'Admin', role: 'admin' },
    ]);
    await ctx.db.db.insert(player).values([
      { uuid: PLAYER_UUID, userId: 'u1', nickname: 'PlayerOne' },
      { uuid: OTHER_PLAYER_UUID, userId: 'u2', nickname: 'PlayerTwo' },
    ]);
    textures = new TextureService(
      ctx.config,
      ctx.db,
      new UploadQuotaService(ctx.db),
      createProgressService(ctx.db),
    );
  });
  afterEach(async () => {
    await ctx.cleanup();
  });
  it('activates uploads immediately and removes them again', async () => {
    const playerRow = (
      await ctx.db.db.select().from(player).where(eq(player.uuid, PLAYER_UUID))
    )[0];
    if (playerRow === undefined) {
      throw new Error('missing player');
    }
    const upload = await textures.upload(
      playerRow,
      'skin',
      { buffer: await png(64, 64) } as Express.Multer.File,
      'slim',
    );
    expect(upload.status).toBe('approved');
    expect(upload.url).toContain('/api/minecraft/profile/textures/');
    const published = await textures.getTextures(playerRow);
    expect(published.skins).toHaveLength(1);
    expect(published.skins[0]).toMatchObject({ state: 'ACTIVE', variant: 'SLIM' });
    const profile = await textures.buildGameProfile(playerRow);
    expect(profile.properties?.[0]?.name).toBe('textures');
    expect(profile.properties?.[0]?.value.length).toBeGreaterThan(10);
    expect(await textures.delete(playerRow, upload.id)).toEqual({ deleted: true });
    expect((await textures.getTextures(playerRow)).skins).toHaveLength(0);
    expect((await textures.buildGameProfile(playerRow)).properties).toBeUndefined();
  });
  it('removes the backing file when the last row referencing it is deleted', async () => {
    const playerRow = (
      await ctx.db.db.select().from(player).where(eq(player.uuid, PLAYER_UUID))
    )[0];
    if (playerRow === undefined) {
      throw new Error('missing player');
    }
    const upload = await textures.upload(
      playerRow,
      'skin',
      { buffer: await png(64, 64) } as Express.Multer.File,
      'slim',
    );
    const row = (await ctx.db.db.select().from(skin).where(eq(skin.id, upload.id)))[0];
    if (row === undefined) {
      throw new Error('missing skin row');
    }
    const absolute = path.resolve(ctx.config.uploadDir, row.filePath);
    expect(existsSync(absolute)).toBe(true);
    await textures.delete(playerRow, upload.id);
    expect(existsSync(absolute)).toBe(false);
  });
  it('keeps the shared file while another row still references the same bytes', async () => {
    const mine = (await ctx.db.db.select().from(player).where(eq(player.uuid, PLAYER_UUID)))[0];
    const other = (
      await ctx.db.db.select().from(player).where(eq(player.uuid, OTHER_PLAYER_UUID))
    )[0];
    if (mine === undefined || other === undefined) {
      throw new Error('missing player');
    }
    // Same bytes → same content-addressed path shared by two different players.
    const bytes = await png(64, 64);
    const upA = await textures.upload(
      mine,
      'skin',
      { buffer: bytes } as Express.Multer.File,
      'slim',
    );
    const upB = await textures.upload(
      other,
      'skin',
      { buffer: bytes } as Express.Multer.File,
      'slim',
    );
    const rowA = (await ctx.db.db.select().from(skin).where(eq(skin.id, upA.id)))[0];
    const rowB = (await ctx.db.db.select().from(skin).where(eq(skin.id, upB.id)))[0];
    if (rowA === undefined || rowB === undefined) {
      throw new Error('missing skin row');
    }
    expect(rowA.filePath).toBe(rowB.filePath);
    const absolute = path.resolve(ctx.config.uploadDir, rowA.filePath);
    expect(existsSync(absolute)).toBe(true);
    // Deleting one player's copy must not break the other player's texture.
    await textures.delete(mine, upA.id);
    expect(existsSync(absolute)).toBe(true);
    await textures.delete(other, upB.id);
    expect(existsSync(absolute)).toBe(false);
  });
  it("does not let a player activate or delete another player's texture", async () => {
    const mine = (await ctx.db.db.select().from(player).where(eq(player.uuid, PLAYER_UUID)))[0];
    const other = (
      await ctx.db.db.select().from(player).where(eq(player.uuid, OTHER_PLAYER_UUID))
    )[0];
    if (mine === undefined || other === undefined) {
      throw new Error('missing player');
    }
    const upload = await textures.upload(
      other,
      'skin',
      { buffer: await png(64, 64) } as Express.Multer.File,
      'classic',
    );
    await expect(textures.activate(mine, upload.id)).rejects.toThrow(NotFoundException);
    await expect(textures.delete(mine, upload.id)).rejects.toThrow(NotFoundException);
    expect((await textures.getTextures(mine)).skins).toHaveLength(0);
    expect((await textures.getTextures(other)).skins).toHaveLength(1);
  });
  it('rejects textures with invalid dimensions', async () => {
    const playerRow = (
      await ctx.db.db.select().from(player).where(eq(player.uuid, PLAYER_UUID))
    )[0];
    if (playerRow === undefined) {
      throw new Error('missing player');
    }
    await expect(
      textures.upload(
        playerRow,
        'skin',
        { buffer: await png(32, 32) } as Express.Multer.File,
        'classic',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
  it('enforces the daily quota counter', async () => {
    const quota = new UploadQuotaService(ctx.db);
    await quota.consume('u1', 'texture', 2);
    await quota.consume('u1', 'texture', 2);
    await expect(quota.consume('u1', 'texture', 2)).rejects.toThrow(/上限/);
  });
});
