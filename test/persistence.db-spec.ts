import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { eq, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import sharp from 'sharp';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DatabaseService } from '../src/database/database.service';
import * as schema from '../src/database/schema';
import { LicensesService } from '../src/licenses/licenses.service';
import { UsersService } from '../src/users/users.service';
import { AuthService } from '../src/auth/auth.service';
import { SessionCrypto } from '../src/auth/session-crypto';
import { AccountDeletionService } from '../src/auth/account-deletion.service';

describe('PostgreSQL schema and persistence', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let licenses: LicensesService;
  let usersService: UsersService;
  let auth: AuthService;
  let crypto: SessionCrypto;
  let taxiBaseId: number;
  const taxiBaseCode = `test-${randomUUID()}`;
  const owner = randomUUID();
  const other = randomUUID();
  const userIds: string[] = [owner, other];

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (
      !connectionString ||
      !new URL(connectionString).pathname.endsWith('_test')
    ) {
      throw new Error(
        'Set TEST_DATABASE_URL to a dedicated PostgreSQL database whose name ends in _test',
      );
    }
    pool = new Pool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 3000,
    });
    db = drizzle(pool, { schema });
    const existing = await pool.query<{ table_name: string | null }>(
      "SELECT to_regclass('public.users')::text AS table_name",
    );
    if (!existing.rows[0].table_name) {
      const schemaSql = await readFile(
        resolve(__dirname, '../database-schema.sql'),
        'utf8',
      );
      await pool.query(`BEGIN;\n${schemaSql}\nCOMMIT;`);
    }
    const database = { db } as unknown as DatabaseService;
    licenses = new LicensesService(database);
    usersService = new UsersService(database);
    const config = new ConfigService({
      auth: {
        frontendOrigin: 'http://localhost:5173',
        cookies: {
          sessionCookieName: 'taxi_session',
          oidcCookieName: 'taxi_oidc',
          sameSite: 'lax',
          secure: false,
          path: '/',
        },
        session: {
          encryptionKey: randomBytes(32).toString('base64'),
          ttlSeconds: 3600,
        },
        keycloak: {
          keycloakBaseUrl: 'http://identity.test',
          realm: 'test',
          clientId: 'bff',
          clientSecret: 'test-only',
          redirectUri: 'http://localhost:3000/auth/oidc/redirect',
        },
      },
    });
    crypto = new SessionCrypto(config);
    auth = new AuthService(usersService, config, database, crypto);
    await db.insert(schema.users).values(
      userIds.map((id) => ({
        id,
        keycloakSubject: id,
        email: `${id}@example.test`,
      })),
    );
    const [taxiBase] = await db
      .insert(schema.taxiBases)
      .values({
        code: taxiBaseCode,
        nameEl: 'Test base',
        nameEn: 'Test base',
        nameLatin: 'Test base',
      })
      .returning();
    taxiBaseId = taxiBase.id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('deletes only the requested account with all related data and blocks late logins', async () => {
    const subject = randomUUID();
    const account = await usersService.upsertOidcUser({
      subject,
      email: `${subject}@example.test`,
      emailVerified: true,
      firstName: 'Delete',
      lastName: 'Test',
    });
    userIds.push(account.id);
    const listing = await licenses.create(
      {
        taxiBaseCode,
        status: 'active',
        email: 'delete@example.test',
        vehicles: [{}],
      },
      account.id,
    );
    const vehicle = listing.vehicles[0];
    await db.insert(schema.vehiclePhotos).values({
      vehicleId: vehicle.id,
      slot: 0,
      hash: 'test',
      data: Buffer.from('test'),
    });
    const hash = crypto.hash(randomUUID());
    await db.insert(schema.bffSessions).values({
      userId: account.id,
      sessionHash: hash,
      accessTokenEncrypted: 'test',
      refreshTokenEncrypted: 'test',
      accessExpiresAt: new Date(Date.now() + 60_000),
      refreshExpiresAt: new Date(Date.now() + 60_000),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const config = new ConfigService({
      auth: {
        keycloak: {
          keycloakBaseUrl: 'http://identity.test',
          realm: 'test',
          accountClientId: 'worker',
          accountClientSecret: 'test',
        },
      },
    });
    const worker = new AccountDeletionService(
      { db } as unknown as DatabaseService,
      config,
      crypto,
    );
    jest.spyOn(worker, 'processPending').mockResolvedValue(undefined);
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ access_token: 'test' }))
      .mockResolvedValueOnce(Response.json({ id: subject }));
    try {
      await worker.request({
        ...usersService.toPublicUser(account),
        keycloakSubject: subject,
      });
      expect(await usersService.findById(account.id)).toBeNull();
      expect(await usersService.findById(other)).not.toBeNull();
      expect(
        await db
          .select()
          .from(schema.taxiLicenses)
          .where(eq(schema.taxiLicenses.id, listing.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select()
          .from(schema.licenseVehicles)
          .where(eq(schema.licenseVehicles.id, vehicle.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select()
          .from(schema.vehiclePhotos)
          .where(eq(schema.vehiclePhotos.vehicleId, vehicle.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select()
          .from(schema.bffSessions)
          .where(eq(schema.bffSessions.userId, account.id)),
      ).toHaveLength(0);
      const [job] = await db
        .select()
        .from(schema.accountDeletions)
        .where(eq(schema.accountDeletions.subjectHash, crypto.hash(subject)));
      expect(job.subjectEncrypted).not.toContain(subject);
      await expect(
        usersService.upsertOidcUser({
          subject,
          email: account.email,
          emailVerified: true,
          firstName: null,
          lastName: null,
        }),
      ).rejects.toThrow('Account deletion has been requested');
    } finally {
      await db
        .delete(schema.accountDeletions)
        .where(eq(schema.accountDeletions.subjectHash, crypto.hash(subject)));
    }
  });

  afterAll(async () => {
    if (!pool) return;
    try {
      // Only this suite's randomly named fixtures are removed; never truncate tables.
      if (taxiBaseId) {
        await db
          .delete(schema.taxiLicenses)
          .where(eq(schema.taxiLicenses.taxiBaseId, taxiBaseId));
        await db
          .delete(schema.taxiBases)
          .where(eq(schema.taxiBases.id, taxiBaseId));
      }
      await db.delete(schema.users).where(inArray(schema.users.id, userIds));
    } finally {
      await pool.end();
    }
  });

  const create = (vehicles: { plate?: string; mileage?: number }[] = []) =>
    licenses.create(
      {
        taxiBaseCode,
        status: 'active',
        email: 'seller@example.test',
        vehicles,
      },
      owner,
    );

  it('stores multiple photos without duplicating the vehicle and removes only one slot', async () => {
    const license = await create([{}]);
    const vehicleId = license.vehicles[0].id;
    const input = await sharp({
      create: { width: 20, height: 20, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    await licenses.putPhoto(license.id, vehicleId, owner, input);
    await licenses.putPhoto(license.id, vehicleId, owner, input, 4);
    await licenses.putPhoto(license.id, vehicleId, owner, input, 4);
    const saved = await licenses.findOne(license.id);
    expect(saved.vehicles).toHaveLength(1);
    expect(saved.vehicles[0].photos.map((photo) => photo.slot)).toEqual([0, 4]);
    expect(
      (await licenses.getPhoto(license.id, vehicleId, 4)).data.length,
    ).toBeGreaterThan(0);
    await licenses.removePhoto(license.id, vehicleId, owner);
    const remaining = await licenses.findOne(license.id);
    expect(remaining.vehicles[0].photos.map((photo) => photo.slot)).toEqual([
      4,
    ]);
    expect(remaining.vehicles[0].photoUrl).toContain('slot=4');
    await expect(licenses.getPhoto(license.id, vehicleId)).rejects.toThrow();
  });

  it('persists independent tax choices and clears them with removed prices', async () => {
    const created = await licenses.create(
      {
        taxiBaseCode,
        email: 'seller@example.test',
        status: 'active',
        price: 50000,
        priceIncludesTax: true,
        vehicles: [{ price: 15000, priceIncludesTax: false }],
      },
      owner,
    );
    expect(created.priceIncludesTax).toBe(true);
    expect(created.vehicles[0].priceIncludesTax).toBe(false);
    const loaded = await licenses.findOne(created.id);
    expect(loaded.priceIncludesTax).toBe(true);
    expect(loaded.vehicles[0].priceIncludesTax).toBe(false);
    const cleared = await licenses.update(
      created.id,
      {
        price: null,
        vehicles: [
          { id: loaded.vehicles[0].id, price: null, priceIncludesTax: false },
        ],
      },
      owner,
    );
    expect(cleared.priceIncludesTax).toBeNull();
    expect(cleared.vehicles[0].priceIncludesTax).toBeNull();
  });

  it('persists optional fields as null and returns the actual public contract', async () => {
    const license = await create();
    expect(license).toMatchObject({
      ownerUserId: owner,
      taxiBaseCode,
      taxiBase: 'Test base',
      issueDate: null,
      price: null,
      vehicles: [],
    });
    expect(await licenses.findOne(license.id)).toEqual(license);
  });

  it('saves, edits, reorders and removes vehicles while retaining their photos', async () => {
    const license = await create([
      { plate: 'ABC-123', mileage: 0 },
      { mileage: 90000 },
    ]);
    const [first, second] = license.vehicles;
    const input = await sharp({
      create: { width: 30, height: 20, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    const { photoUrl } = await licenses.putPhoto(
      license.id,
      first.id,
      owner,
      input,
    );
    const updated = await licenses.update(
      license.id,
      {
        email: null,
        phone: '+30 2101234567',
        issueDate: '2020-01-01',
        price: 0,
        vehicles: [
          { id: second.id, mileage: 91000 },
          { id: first.id, plate: 'NEW-123', mileage: null },
          { plate: 'THIRD' },
        ],
      },
      owner,
    );
    expect(updated.vehicles.map((vehicle) => vehicle.id).slice(0, 2)).toEqual([
      second.id,
      first.id,
    ]);
    expect(updated.vehicles[1]).toMatchObject({
      plate: 'NEW-123',
      mileage: null,
      photoUrl,
    });
    expect(updated).toMatchObject({
      email: null,
      phone: '+30 2101234567',
      price: 0,
    });
    const photo = await licenses.getPhoto(license.id, first.id);
    expect((await sharp(photo.data).metadata()).format).toBe('webp');
    await licenses.update(license.id, { vehicles: [{ id: second.id }] }, owner);
    await expect(licenses.getPhoto(license.id, first.id)).rejects.toThrow(
      'not found',
    );
  });

  it('prevents another user editing/deleting a license or changing its images', async () => {
    const license = await create([{}]);
    await expect(
      licenses.update(license.id, { description: 'changed' }, other),
    ).rejects.toThrow('own licenses');
    await expect(licenses.remove(license.id, other)).rejects.toThrow(
      'own licenses',
    );
    await expect(
      licenses.putPhoto(
        license.id,
        license.vehicles[0].id,
        other,
        Buffer.alloc(1),
      ),
    ).rejects.toThrow('own vehicles');
    await expect(
      licenses.removePhoto(license.id, license.vehicles[0].id, other),
    ).rejects.toThrow('own licenses');
  });

  it('rolls back license changes when a vehicle id belongs to another license', async () => {
    const first = await create([{ plate: 'FIRST' }]);
    const second = await create([{ plate: 'SECOND' }]);
    await expect(
      licenses.update(
        first.id,
        {
          description: 'must roll back',
          vehicles: [{ id: second.vehicles[0].id }],
        },
        owner,
      ),
    ).rejects.toThrow('belong to this license');
    expect(await licenses.findOne(first.id)).toMatchObject({
      description: null,
      vehicles: [{ id: first.vehicles[0].id, plate: 'FIRST' }],
    });
    await expect(
      licenses.update(
        first.id,
        {
          vehicles: [
            { id: first.vehicles[0].id },
            { id: first.vehicles[0].id },
          ],
        },
        owner,
      ),
    ).rejects.toThrow('unique');
  });

  it('requires a remaining contact method and rejects impossible/future dates', async () => {
    const license = await create();
    await expect(
      licenses.update(license.id, { email: null }, owner),
    ).rejects.toThrow('contact');
    await expect(
      licenses.update(license.id, { issueDate: '2025-02-30' }, owner),
    ).rejects.toThrow('valid date');
    await expect(
      licenses.update(license.id, { issueDate: '9999-01-01' }, owner),
    ).rejects.toThrow('future');
    await expect(
      licenses.update(license.id, { issueDate: null, price: null }, owner),
    ).resolves.toMatchObject({ issueDate: null, price: null });
  });

  it('paginates consistently and restricts private listings to their owner', async () => {
    await create();
    await create();
    await create();
    await licenses.create(
      { taxiBaseCode, status: 'inactive', telegram: 'contact' },
      other,
    );
    const result = await licenses.findAll({ page: 1, limit: 2 }, owner);
    expect(result.items).toHaveLength(2);
    expect(result.total).toBeGreaterThan(2);
    expect(result.items.every((license) => license.ownerUserId === owner)).toBe(
      true,
    );
    const theirs = await licenses.findAll({ page: 1, limit: 2 }, other);
    expect(theirs.total).toBe(1);
    expect(theirs.items[0].ownerUserId).toBe(other);
    expect(theirs.items[0].status).toBe('inactive');
    await expect(
      licenses.update(theirs.items[0].id, { status: 'active' }, other),
    ).resolves.toMatchObject({ status: 'active' });
  });

  it('deleting a license cascades to its vehicles and photos', async () => {
    const license = await create([{}]);
    const input = await sharp({
      create: { width: 1, height: 1, channels: 3, background: 'white' },
    })
      .jpeg()
      .toBuffer();
    await licenses.putPhoto(license.id, license.vehicles[0].id, owner, input);
    await licenses.remove(license.id, owner);
    expect(
      await db
        .select()
        .from(schema.licenseVehicles)
        .where(eq(schema.licenseVehicles.licenseId, license.id)),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.vehiclePhotos)
        .where(eq(schema.vehiclePhotos.vehicleId, license.vehicles[0].id)),
    ).toHaveLength(0);
  });

  async function session(userId = owner, accessExpired = true) {
    const secret = randomBytes(32).toString('base64url');
    const hash = crypto.hash(secret);
    const [row] = await db
      .insert(schema.bffSessions)
      .values({
        userId,
        sessionHash: hash,
        accessTokenEncrypted: crypto.encrypt('old-access', `${hash}:access`),
        refreshTokenEncrypted: crypto.encrypt('old-refresh', `${hash}:refresh`),
        accessExpiresAt: new Date(
          Date.now() + (accessExpired ? -1000 : 300_000),
        ),
        refreshExpiresAt: new Date(Date.now() + 600_000),
        expiresAt: new Date(Date.now() + 3600_000),
      })
      .returning();
    const req = {
      cookies: { taxi_session: secret },
      headers: {
        origin: 'http://localhost:5173',
        'x-csrf-token': crypto.csrfToken(hash),
      },
    } as unknown as FastifyRequest;
    return { row, req, hash };
  }

  it('serializes concurrent refresh requests against a PostgreSQL row lock', async () => {
    const { row, req, hash } = await session();
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'new-access',
          refresh_token: 'rotated-refresh',
          expires_in: 300,
          refresh_expires_in: 600,
        }),
        { status: 200 },
      ),
    );
    const results = await Promise.all([
      auth.authenticate(req),
      auth.authenticate(req),
      auth.authenticate(req),
    ]);
    expect(results.every((result) => result.user.id === owner)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [saved] = await db
      .select()
      .from(schema.bffSessions)
      .where(eq(schema.bffSessions.id, row.id));
    expect(crypto.decrypt(saved.refreshTokenEncrypted, `${hash}:refresh`)).toBe(
      'rotated-refresh',
    );
    expect(saved.refreshTokenEncrypted).not.toContain('rotated-refresh');
    expect(JSON.stringify(results)).not.toContain('new-access');
  });

  it('commits invalid refresh-token revocation instead of rolling it back', async () => {
    const { row, req } = await session();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'invalid_grant' }), {
        status: 400,
      }),
    );
    await expect(auth.authenticate(req)).rejects.toThrow('Session expired');
    expect(
      await db
        .select()
        .from(schema.bffSessions)
        .where(eq(schema.bffSessions.id, row.id)),
    ).toHaveLength(0);
  });

  it('logout-all removes every local session for that user without touching another account', async () => {
    const { req } = await session(owner, false);
    await session(owner, false);
    const otherSession = await session(other, false);
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    const reply = { clearCookie: jest.fn() } as unknown as FastifyReply;
    await auth.logout(req, reply, true);
    expect(
      await db
        .select()
        .from(schema.bffSessions)
        .where(eq(schema.bffSessions.userId, owner)),
    ).toHaveLength(0);
    expect(await auth.authenticate(otherSession.req)).toMatchObject({
      user: { id: other },
    });
  });

  it('upserts concurrent logins by subject to the same local user', async () => {
    const subject = randomUUID();
    const identity = {
      subject,
      email: `${subject}@example.test`,
      emailVerified: true,
      firstName: 'Test',
      lastName: null,
    };
    const [first, second] = await Promise.all([
      usersService.upsertOidcUser(identity),
      usersService.upsertOidcUser(identity),
    ]);
    userIds.push(first.id);
    expect(first.id).toBe(second.id);
    expect(first.keycloakSubject).toBe(subject);
  });
});
