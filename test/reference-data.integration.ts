import { drizzle } from 'drizzle-orm/node-postgres';
import { taxiBases } from '../src/database/schema';
import { locationFilter } from '../src/taxi-bases/location-filter';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/database/database.service';
import {
  digest,
  ensureReferenceData,
  referenceTables,
} from '../src/database/reference-data';

describe('Automatic reference data on isolated PostgreSQL', () => {
  let pool: Pool;
  const sourceDirectory = join(__dirname, '../data/reference-data');
  let directory: string;
  const ensure = () => ensureReferenceData(pool, directory, 'test');
  const snapshot = async () => {
    const rows: Record<string, unknown> = {};
    for (const table of [...referenceTables, 'users', 'taxi_licenses'])
      rows[table] = (
        await pool.query(
          `SELECT to_jsonb(t)::text AS row FROM ${table} t ORDER BY to_jsonb(t)::text COLLATE "C"`,
        )
      ).rows;
    return rows;
  };

  // Synthetic approval confined to a disposable test fixture; never renew the real production approval.
  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'reference-approval-fixture-'));
    for (const file of ['national.json', 'manifest.json'])
      writeFileSync(
        join(directory, file),
        readFileSync(join(sourceDirectory, file)),
      );
    const manifestBytes = readFileSync(join(directory, 'manifest.json'));
    const manifest = JSON.parse(manifestBytes.toString()) as { sha256: string };
    writeFileSync(
      join(directory, 'production-approval.json'),
      JSON.stringify({
        format: 1,
        scope: 'production',
        approved_by: 'user',
        approved_at: '2026-12-26T00:00:00Z',
        dataset_sha256: manifest.sha256,
        manifest_sha256: digest(manifestBytes),
        documentary_status: 'pending_review',
        limitations_accepted: true,
        exclusions_preserved: true,
        notes: 'Synthetic test fixture only',
      }),
    );
  });
  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true });
  });
  beforeAll(async () => {
    const url = new URL(process.env.TEST_DATABASE_URL ?? 'http://invalid');
    if (
      url.hostname !== '127.0.0.1' ||
      url.pathname !== '/taxiagora_reference_test' ||
      url.port !== '55455'
    )
      throw new Error(
        'Use scripts/test-reference-data.cjs: this test requires its isolated database',
      );
    pool = new Pool({ connectionString: url.toString(), max: 5 });
    await pool.query(
      readFileSync(join(__dirname, '../database-schema.sql'), 'utf8'),
    );
    await pool.query(
      "INSERT INTO users(email) VALUES('preserve@example.test')",
    );
  });
  afterAll(async () => {
    await pool?.end();
  });
  it('the actual DatabaseService startup populates all nine tables', async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    const service = new DatabaseService(
      new ConfigService({
        NODE_ENV: 'test',
        DB_HOST: url.hostname,
        DB_PORT: url.port,
        DB_NAME: url.pathname.slice(1),
        DB_USER: url.username,
        DB_PASSWORD: url.password,
        DB_SSL: 'false',
      }),
    );
    try {
      await service.onModuleInit();
    } finally {
      await service.onModuleDestroy();
    }
    const result = await ensure();
    expect(result.counts.taxi_bases).toBe(3180);
    expect(result.counts.taxi_base_municipal_communities).toBe(6019);
    expect(result.counts.taxi_base_settlements).toBe(416);
    expect(
      Object.values(result.changes).every((r) => !r.inserted && !r.updated),
    ).toBe(true);
    expect(
      (await pool.query('SELECT count(*)::int n FROM users')).rows,
    ).toEqual([{ n: 1 }]);
  });
  it('restarts and concurrent starts preserve IDs, timestamps and sequences', async () => {
    const before = await snapshot();
    const sequences = async () =>
      (
        await pool.query(
          "SELECT sequencename,last_value FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename",
        )
      ).rows as unknown;
    const seq = await sequences();
    const results = await Promise.all([ensure(), ensure()]);
    expect(
      results.every((r) =>
        Object.values(r.changes).every((c) => !c.inserted && !c.updated),
      ),
    ).toBe(true);
    expect(await snapshot()).toEqual(before);
    expect(await sequences()).toEqual(seq);
  });
  it('approved production synchronization is idempotent on the isolated database', async () => {
    const before = await snapshot();
    for (let run = 0; run < 2; run++) {
      const result = await ensureReferenceData(pool, directory, 'production');
      expect(result.counts.taxi_bases).toBe(3180);
      expect(result.counts.taxi_base_municipal_communities).toBe(6019);
      expect(result.counts.taxi_base_settlements).toBe(416);
      expect(
        Object.values(result.changes).every((r) => !r.inserted && !r.updated),
      ).toBe(true);
    }
    expect(await snapshot()).toEqual(before);
  });
  it('filters Xanthi as all ten seats and its region as the complete territorial union without duplicates', async () => {
    const db = drizzle(pool);
    const seats = async (location: string) =>
      (
        await db
          .select({ code: taxiBases.code })
          .from(taxiBases)
          .where(locationFilter(location))
      )
        .map((r) => r.code)
        .sort();
    const province = await seats('regional_unit:06');
    expect(province).toEqual(
      Array.from(
        { length: 10 },
        (_, i) => 'taxi-base-06' + String(i + 1).padStart(2, '0'),
      ),
    );
    expect(province).not.toContain('taxi-base-54002');
    expect(await seats('seat:taxi-base-0604')).toEqual(['taxi-base-0604']);
    expect(await seats('settlement:5401020107')).toEqual(['taxi-base-54002']);
    const region = await seats('region:11');
    const expected = [
      ...new Set(
        (
          await Promise.all(
            ['01', '02', '03', '04', '05', '06'].map((c) =>
              seats('regional_unit:' + c),
            ),
          )
        ).flat(),
      ),
    ].sort();
    expect(region).toEqual(expected);
  });
  it('restores a missing association and an altered display name', async () => {
    await pool.query(
      "UPDATE taxi_bases SET display_name_en='damaged' WHERE code='taxi-base-0526'",
    );
    await pool.query(
      'DELETE FROM taxi_base_municipal_communities WHERE ctid IN (SELECT ctid FROM taxi_base_municipal_communities LIMIT 1)',
    );
    const r = await ensure();
    expect(r.changes.taxi_bases.updated).toBe(1);
    expect(r.changes.taxi_base_municipal_communities.inserted).toBe(1);
    expect(
      (
        await pool.query(
          "SELECT display_name_en FROM taxi_bases WHERE code='taxi-base-0526'",
        )
      ).rows,
    ).toEqual([{ display_name_en: 'Perni' }]);
  });
  it('upgrades the prior Xanthi labels on startup without changing other data', async () => {
    const amendment = JSON.parse(
      readFileSync(
        join(
          __dirname,
          '../data/taxi-bases/display-names/xanthi-amendment.json',
        ),
        'utf8',
      ),
    ) as {
      changes: {
        code: string;
        before: Record<string, string>;
        after: Record<string, string>;
      }[];
    };
    for (const change of amendment.changes) {
      await pool.query(
        'UPDATE taxi_bases SET display_name_el=$1, display_name_en=$2, display_name_latin=$3 WHERE code=$4',
        [
          change.before.display_name_el,
          change.before.display_name_en,
          change.before.display_name_latin,
          change.code,
        ],
      );
    }
    const before = await snapshot();
    const protectedBases = async () =>
      (
        await pool.query(
          "SELECT (to_jsonb(t)-'display_name_el'-'display_name_en'-'display_name_latin'-'updated_at')::text AS row FROM taxi_bases t ORDER BY code",
        )
      ).rows as unknown;
    const protectedBefore = await protectedBases();
    const result = await ensureReferenceData(pool, directory, 'production');
    expect(result.changes.taxi_bases).toEqual({ inserted: 0, updated: 10 });
    expect(await protectedBases()).toEqual(protectedBefore);
    const after = await snapshot();
    for (const table of Object.keys(before).filter((t) => t !== 'taxi_bases'))
      expect(after[table]).toEqual(before[table]);
    for (const change of amendment.changes) {
      const actual = await pool.query(
        'SELECT display_name_el,display_name_en,display_name_latin FROM taxi_bases WHERE code=$1',
        [change.code],
      );
      expect(actual.rows).toEqual([change.after]);
    }
    const repeat = await ensureReferenceData(pool, directory, 'production');
    expect(repeat.changes.taxi_bases).toEqual({ inserted: 0, updated: 0 });
    expect(await snapshot()).toEqual(after);
  });
  it('refuses incompatible assignments without deleting or committing changes', async () => {
    const r = await pool.query<{
      taxi_base_id: number;
      municipal_community_id: number;
    }>(
      'INSERT INTO taxi_base_municipal_communities(taxi_base_id,municipal_community_id) SELECT b.id,c.municipal_community_id FROM taxi_base_municipal_communities c JOIN taxi_bases b ON b.id<>c.taxi_base_id LIMIT 1 RETURNING *',
    );
    const before = await snapshot();
    try {
      await expect(ensure()).rejects.toThrow('Unexpected or conflicting rows');
      expect(await snapshot()).toEqual(before);
    } finally {
      await pool.query(
        'DELETE FROM taxi_base_municipal_communities WHERE taxi_base_id=$1 AND municipal_community_id=$2',
        [r.rows[0].taxi_base_id, r.rows[0].municipal_community_id],
      );
    }
  });
  it('rolls back earlier table repairs when a later insert fails', async () => {
    await pool.query(
      "UPDATE taxi_bases SET display_name_en='rollback-test' WHERE code='taxi-base-0526'",
    );
    await pool.query(
      'DELETE FROM taxi_base_settlements WHERE ctid IN (SELECT ctid FROM taxi_base_settlements LIMIT 1)',
    );
    await pool.query(
      "CREATE FUNCTION reject_reference_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'intentional rollback'; END $$; CREATE TRIGGER reject_reference_test BEFORE INSERT ON taxi_base_settlements FOR EACH ROW EXECUTE FUNCTION reject_reference_test()",
    );
    const before = await snapshot();
    try {
      await expect(ensure()).rejects.toThrow('intentional rollback');
      expect(await snapshot()).toEqual(before);
    } finally {
      await pool.query(
        'DROP TRIGGER reject_reference_test ON taxi_base_settlements; DROP FUNCTION reject_reference_test()',
      );
    }
    await ensure();
  });
  it('rejects a missing territorial trigger', async () => {
    await pool.query(
      'ALTER TABLE taxi_base_settlements DISABLE TRIGGER taxi_base_settlements_no_community_overlap',
    );
    try {
      await expect(ensure()).rejects.toThrow('Missing territorial trigger');
    } finally {
      await pool.query(
        'ALTER TABLE taxi_base_settlements ENABLE TRIGGER taxi_base_settlements_no_community_overlap',
      );
    }
  });
});
