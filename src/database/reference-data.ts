import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pool } from 'pg';

export const geography = [
  ['regions', '', ''],
  ['regional_units', 'regions', 'region'],
  ['municipalities', 'regional_units', 'regional_unit'],
  ['municipal_units', 'municipalities', 'municipality'],
  ['municipal_communities', 'municipal_units', 'municipal_unit'],
  ['settlements', 'municipal_communities', 'municipal_community'],
] as const;
export const referenceTables = [
  ...geography.map(([table]) => table),
  'taxi_bases',
  'taxi_base_municipal_communities',
  'taxi_base_settlements',
] as const;
export type ReferenceTable = (typeof referenceTables)[number];
export type ReferenceData = Record<ReferenceTable, Record<string, string>[]>;
export interface ReferenceManifest {
  format: number;
  version: string;
  sha256: string;
  approval_scope: 'local_development';
  counts: Record<ReferenceTable, number>;
}
export const digest = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');

/** Offline validation shared by the package builder and application startup. */
export function validateReferenceData(data: ReferenceData): void {
  assert.deepEqual(Object.keys(data).sort(), [...referenceTables].sort());
  const indexes = new Map<string, Map<string, Record<string, string>>>();
  for (const [table, parent, prefix] of geography) {
    const records = data[table];
    assert(Array.isArray(records) && records.length > 0, `Empty ${table}`);
    const keys = new Map<string, Record<string, string>>();
    const codes = new Set<string>();
    for (const row of records) {
      fields(row, [
        'code',
        'elstat_code',
        'name_el',
        'name_en',
        'name_latin',
        ...(parent ? [`${prefix}_elstat_code`] : []),
      ]);
      assert(
        !keys.has(row.elstat_code) && !codes.has(row.code),
        `Duplicate ${table} code`,
      );
      assert(/^\d+$/.test(row.elstat_code), `Invalid ELSTAT ${table}`);
      if (parent)
        assert(
          indexes.get(parent)?.has(row[`${prefix}_elstat_code`]),
          `Missing ${table} parent`,
        );
      keys.set(row.elstat_code, row);
      codes.add(row.code);
    }
    indexes.set(table, keys);
  }
  const bases = new Set<string>();
  const display = [new Set<string>(), new Set<string>(), new Set<string>()];
  for (const row of data.taxi_bases) {
    fields(row, [
      'code',
      'name_el',
      'name_en',
      'name_latin',
      'display_name_el',
      'display_name_en',
      'display_name_latin',
    ]);
    assert(
      /^taxi-base-\d+$/.test(row.code) && !bases.has(row.code),
      'Invalid/duplicate taxi base',
    );
    bases.add(row.code);
    ['el', 'en', 'latin'].forEach((lang, i) => {
      const key = row[`display_name_${lang}`]
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/ς/g, 'σ')
        .replace(/[^\p{L}\p{N}]/gu, '');
      assert(key && !display[i].has(key), `Duplicate ${lang} display name`);
      display[i].add(key);
    });
  }
  const used = new Set<string>();
  const communities = new Set<string>();
  for (const [table, geo, field] of [
    [
      'taxi_base_municipal_communities',
      'municipal_communities',
      'municipal_community_elstat_code',
    ],
    ['taxi_base_settlements', 'settlements', 'settlement_elstat_code'],
  ] as const) {
    assert(Array.isArray(data[table]), `Invalid ${table}`);
    const assigned = new Set<string>();
    for (const row of data[table]) {
      fields(row, ['taxi_base_code', field]);
      assert(bases.has(row.taxi_base_code), 'Unknown taxi base');
      const territory = indexes.get(geo)?.get(row[field]);
      assert(territory, `Unknown territory ${row[field]}`);
      assert(
        !assigned.has(row[field]),
        `Duplicate/overlapping territory ${row[field]}`,
      );
      assigned.add(row[field]);
      used.add(row.taxi_base_code);
      if (geo === 'municipal_communities') communities.add(row[field]);
      else
        assert(
          !communities.has(territory.municipal_community_elstat_code),
          'Community/settlement overlap',
        );
    }
  }
  assert(
    bases.size > 0 && bases.size === used.size,
    'Taxi base without territory',
  );
}

function fields(row: Record<string, string>, expected: string[]) {
  assert(row && typeof row === 'object');
  assert.deepEqual(
    Object.keys(row).sort(),
    expected.sort(),
    'Unexpected fields',
  );
  for (const value of Object.values(row)) {
    assert(
      typeof value === 'string' &&
        value.trim().length &&
        value.length <= 255 &&
        !/[\uFFFD]/u.test(value),
      'Invalid reference value',
    );
  }
}

export function loadReferenceData(
  directory: string,
  environment: string | undefined,
) {
  const manifestBytes = readFileSync(join(directory, 'manifest.json'));
  const manifest = JSON.parse(
    manifestBytes.toString('utf8'),
  ) as ReferenceManifest;
  // Keep the original development approval unchanged. Production additionally
  // requires explicit authorization of both the data and its documentary manifest.
  if (environment === 'production') {
    const approvalPath = join(directory, 'production-approval.json');
    assert(
      existsSync(approvalPath),
      'Reference data production approval required',
    );
    const approval = JSON.parse(readFileSync(approvalPath, 'utf8')) as {
      format: number;
      scope: string;
      approved_by: string;
      approved_at: string;
      dataset_sha256: string;
      manifest_sha256: string;
      documentary_status: string;
      limitations_accepted: boolean;
      exclusions_preserved: boolean;
    };
    assert.equal(approval.format, 1, 'Invalid production approval format');
    assert.equal(
      approval.scope,
      'production',
      'Invalid production approval scope',
    );
    assert.equal(
      approval.approved_by,
      'user',
      'Explicit user approval required',
    );
    assert(
      typeof approval.approved_at === 'string' &&
        Number.isFinite(Date.parse(approval.approved_at)),
      'Invalid production approval date',
    );
    assert.equal(
      approval.dataset_sha256,
      manifest.sha256,
      'Production approval dataset hash mismatch',
    );
    assert.equal(
      approval.manifest_sha256,
      digest(manifestBytes),
      'Production approval manifest hash mismatch',
    );
    assert.equal(approval.documentary_status, 'pending_review');
    assert.equal(approval.limitations_accepted, true);
    assert.equal(approval.exclusions_preserved, true);
  }
  assert.equal(manifest.format, 1);
  assert.equal(manifest.approval_scope, 'local_development');
  const bytes = readFileSync(join(directory, 'national.json'));
  assert.equal(
    digest(bytes),
    manifest.sha256,
    'Reference package hash mismatch',
  );
  assert.equal(manifest.version, manifest.sha256, 'Reference version mismatch');
  const data = JSON.parse(bytes.toString('utf8')) as ReferenceData;
  validateReferenceData(data);
  for (const table of referenceTables)
    assert.equal(
      data[table].length,
      manifest.counts[table],
      `Count mismatch ${table}`,
    );
  return { manifest, data };
}

/** All nine tables are synchronized atomically; operational tables are never written. */
export async function ensureReferenceData(
  pool: Pool,
  directory: string,
  environment: string | undefined,
) {
  const { manifest, data } = loadReferenceData(directory, environment);
  const client = await pool.connect();
  const changes: Record<string, { inserted: number; updated: number }> = {};
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '120s'");
    await client.query("SET LOCAL lock_timeout = '120s'");
    await client.query('SELECT pg_advisory_xact_lock(73190422)');
    // Schema creation is db:init's responsibility, never an implicit startup migration.
    await client.query(
      `LOCK TABLE ${referenceTables.map((t) => `public.${t}`).join(',')} IN SHARE ROW EXCLUSIVE MODE`,
    );
    const triggers = await client.query<{
      tgname: string;
    }>(`SELECT tgname FROM pg_trigger
      WHERE tgrelid IN ('public.taxi_base_settlements'::regclass,'public.taxi_base_municipal_communities'::regclass)
      AND tgenabled IN ('O','A') AND tgtype=23 AND NOT tgisinternal`);
    for (const name of [
      'taxi_base_settlements_no_community_overlap',
      'taxi_base_communities_no_settlement_overlap',
    ])
      assert(
        triggers.rows.some((r) => r.tgname === name),
        `Missing territorial trigger ${name}; run db:init schema verification`,
      );

    async function stage(
      table: ReferenceTable,
      rows: Record<string, string>[],
    ) {
      const columns =
        table === 'taxi_bases'
          ? [
              'code',
              'name_el',
              'name_en',
              'name_latin',
              'display_name_el',
              'display_name_en',
              'display_name_latin',
            ]
          : Object.keys(
              rows[0] ?? { taxi_base_code: '', settlement_elstat_code: '' },
            );
      // Column identifiers originate from validated, fixed record shapes, not user input.
      await client.query(
        `CREATE TEMP TABLE stage_${table} ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(${columns.map((c) => `${c} text`).join(',')})`,
        [JSON.stringify(rows)],
      );
    }
    async function merge(
      table: ReferenceTable,
      columns: string[],
      keys: string[],
    ) {
      const expected = `expected_${table}`;
      const match = keys.map((k) => `t.${k}=e.${k}`).join(' AND ');
      const extra = await client.query(
        `SELECT 1 FROM public.${table} t WHERE NOT EXISTS (SELECT 1 FROM ${expected} e WHERE ${match}) LIMIT 1`,
      );
      assert.equal(
        extra.rowCount,
        0,
        `Unexpected or conflicting rows in ${table}; manual review required`,
      );
      const mutable = columns.filter((c) => !keys.includes(c) && c !== 'code');
      let updated = 0;
      if (mutable.length) {
        const r = await client.query(
          `UPDATE public.${table} t SET ${mutable.map((c) => `${c}=e.${c}`).join(',')},updated_at=now() FROM ${expected} e WHERE ${match} AND (${mutable.map((c) => `t.${c} IS DISTINCT FROM e.${c}`).join(' OR ')})`,
        );
        updated = r.rowCount ?? 0;
      }
      const inserted = await client.query(
        `INSERT INTO public.${table} (${columns.join(',')}) SELECT ${columns.map((c) => `e.${c}`).join(',')} FROM ${expected} e WHERE NOT EXISTS (SELECT 1 FROM public.${table} t WHERE ${match})`,
      );
      const mismatch = await client.query(
        `(SELECT ${columns.join(',')} FROM public.${table} EXCEPT SELECT ${columns.join(',')} FROM ${expected}) UNION ALL (SELECT ${columns.join(',')} FROM ${expected} EXCEPT SELECT ${columns.join(',')} FROM public.${table}) LIMIT 1`,
      );
      assert.equal(mismatch.rowCount, 0, `Readback mismatch ${table}`);
      const count = await client.query<{ n: number }>(
        `SELECT count(*)::int n FROM public.${table}`,
      );
      assert.equal(
        count.rows[0].n,
        data[table].length,
        `Database count mismatch ${table}`,
      );
      changes[table] = { inserted: inserted.rowCount ?? 0, updated };
    }
    for (const [table, parent, prefix] of geography) {
      await stage(table, data[table]);
      // Preserve existing application slugs, as the established geographic seeds do.
      await client.query(
        `UPDATE stage_${table} s SET code=t.code FROM public.${table} t WHERE t.elstat_code=s.elstat_code`,
      );
      await client.query(
        `CREATE TEMP TABLE expected_${table} ON COMMIT DROP AS SELECT s.code,s.elstat_code,s.name_el,s.name_en,s.name_latin${parent ? `,p.id AS ${prefix}_id` : ''} FROM stage_${table} s ${parent ? `JOIN public.${parent} p ON p.elstat_code=s.${prefix}_elstat_code` : ''}`,
      );
      await merge(
        table,
        [
          'code',
          'elstat_code',
          'name_el',
          'name_en',
          'name_latin',
          ...(parent ? [`${prefix}_id`] : []),
        ],
        ['elstat_code'],
      );
    }
    await stage('taxi_bases', data.taxi_bases);
    await client.query(
      'CREATE TEMP TABLE expected_taxi_bases ON COMMIT DROP AS SELECT * FROM stage_taxi_bases',
    );
    await merge(
      'taxi_bases',
      [
        'code',
        'name_el',
        'name_en',
        'name_latin',
        'display_name_el',
        'display_name_en',
        'display_name_latin',
      ],
      ['code'],
    );
    for (const [table, geo, key, field] of [
      [
        'taxi_base_municipal_communities',
        'municipal_communities',
        'municipal_community_id',
        'municipal_community_elstat_code',
      ],
      [
        'taxi_base_settlements',
        'settlements',
        'settlement_id',
        'settlement_elstat_code',
      ],
    ] as const) {
      // Both association shapes are explicit, including an empty dataset.
      await client.query(
        `CREATE TEMP TABLE expected_${table} ON COMMIT DROP AS SELECT b.id AS taxi_base_id,g.id AS ${key} FROM jsonb_to_recordset($1::jsonb) AS x(taxi_base_code text,${field} text) JOIN public.taxi_bases b ON b.code=x.taxi_base_code JOIN public.${geo} g ON g.elstat_code=x.${field}`,
        [JSON.stringify(data[table])],
      );
      await merge(table, ['taxi_base_id', key], ['taxi_base_id', key]);
    }
    await client.query('COMMIT');
    return { version: manifest.version, counts: manifest.counts, changes };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
