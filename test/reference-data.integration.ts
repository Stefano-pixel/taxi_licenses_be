import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../src/database/database.service';
import {
  ensureReferenceData,
  referenceTables,
} from '../src/database/reference-data';

describe('Automatic reference data on isolated PostgreSQL', () => {
  let pool: Pool;
  const directory = join(__dirname, '../data/reference-data');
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
