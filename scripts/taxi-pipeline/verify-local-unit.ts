import { config } from 'dotenv';
import { Client } from 'pg';
import { databaseConfig } from '../../src/config/database.config';
import { HOME, read, write, manifestPath } from './files';
import { guardDevelopment, type LocalTarget } from './database';
import type { Manifest, Base, Link } from './model';

type ActualBase = Base;
type ActualLink = Link;

async function main(code: string | undefined) {
  if (!code || !/^\d{2}$/.test(code))
    throw new Error('Usage: ts-node scripts/taxi-pipeline/verify-local-unit.ts <regional-unit>');
  config({ quiet: true });
  const target = read<LocalTarget>(`${HOME}/local-development.json`);
  guardDevelopment(process.env, target);
  const manifest = read<Manifest>(manifestPath(code));
  if (manifest.regional_unit !== code || manifest.scope.length !== 1 || manifest.scope[0] !== code)
    throw new Error('Verification requires a single regional-unit manifest');
  const expectedBases = read<Base[]>(manifest.bases);
  const expectedLinks = read<Link[]>(manifest.associations);
  const expectedBaseByCode = new Map(expectedBases.map((b) => [b.code, b]));
  const expectedPairs = new Set(expectedLinks.map((a) => `${a.taxi_base_code}/${a.municipal_community_elstat_code}`));
  const client = new Client({ ...databaseConfig(process.env), connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const identity = await client.query<{ name: string }>('SELECT current_database() AS name');
    if (identity.rows[0]?.name !== target.database) throw new Error('Unexpected database identity');
    const bases = (await client.query<ActualBase>(
      'SELECT code, name_el, name_en, name_latin FROM taxi_bases WHERE code LIKE $1 ORDER BY code',
      [`taxi-base-${code}%`],
    )).rows;
    const links = (await client.query<ActualLink>(`
      SELECT b.code AS taxi_base_code, c.elstat_code AS municipal_community_elstat_code
      FROM taxi_base_municipal_communities AS x
      JOIN taxi_bases AS b ON b.id = x.taxi_base_id
      JOIN municipal_communities AS c ON c.id = x.municipal_community_id
      WHERE b.code LIKE $1
      ORDER BY b.code, c.elstat_code`, [`taxi-base-${code}%`])).rows;
    const actualPairs = new Set(links.map((a) => `${a.taxi_base_code}/${a.municipal_community_elstat_code}`));
    const missingBases = expectedBases.filter((b) => !bases.some((x) => x.code === b.code)).map((b) => b.code);
    const extraBases = bases.filter((b) => !expectedBaseByCode.has(b.code)).map((b) => b.code);
    const nameMismatches = bases.filter((b) => {
      const expected = expectedBaseByCode.get(b.code);
      return expected && (b.name_el !== expected.name_el || b.name_en !== expected.name_en || b.name_latin !== expected.name_latin);
    }).map((b) => b.code);
    const missingPairs = [...expectedPairs].filter((p) => !actualPairs.has(p));
    const extraPairs = [...actualPairs].filter((p) => !expectedPairs.has(p));
    const duplicateCommunities = (await client.query<{ elstat_code: string; base_count: number }>(`
      SELECT c.elstat_code, count(DISTINCT b.code)::integer AS base_count
      FROM taxi_base_municipal_communities AS x
      JOIN taxi_bases AS b ON b.id = x.taxi_base_id
      JOIN municipal_communities AS c ON c.id = x.municipal_community_id
      WHERE c.elstat_code LIKE $1
      GROUP BY c.elstat_code
      HAVING count(DISTINCT b.code) > 1`, [`${code}%`])).rows;
    await client.query('COMMIT');
    const passed = bases.length === expectedBases.length && links.length === expectedLinks.length &&
      !missingBases.length && !extraBases.length && !nameMismatches.length &&
      !missingPairs.length && !extraPairs.length && !duplicateCommunities.length;
    const report = {
      regional_unit: code,
      target: { host: target.host, port: target.port, database: target.database },
      checked_at: new Date().toISOString(),
      expected_bases: expectedBases.length,
      actual_bases: bases.length,
      expected_associations: expectedLinks.length,
      actual_associations: links.length,
      missing_bases: missingBases,
      extra_bases: extraBases,
      name_mismatches: nameMismatches,
      missing_pairs: missingPairs,
      extra_pairs: extraPairs,
      communities_in_multiple_bases: duplicateCommunities,
      status: passed ? 'passed' : 'failed',
    };
    write(`${HOME}/reports/${code}-database-verification.json`, report);
    console.log(JSON.stringify(report));
    if (!passed) process.exitCode = 1;
  } finally {
    await client.end();
  }
}
main(process.argv[2]).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Local verification failed');
  process.exitCode = 1;
});
