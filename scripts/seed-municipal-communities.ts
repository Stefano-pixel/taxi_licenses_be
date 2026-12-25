import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { databaseConfig } from '../src/config/database.config';
import { municipalUnits, municipalCommunities } from '../src/database/schema';

type MunicipalCommunityRecord = {
  code: string;
  elstat_code: string;
  municipal_unit_elstat_code: string;
  name_el: string;
  name_en: string;
  name_latin: string;
};

function validate(input: unknown): asserts input is MunicipalCommunityRecord[] {
  if (!Array.isArray(input) || input.length !== 6141) {
    throw new Error('Expected exactly 6141 municipal communities');
  }
  const codes = new Set<string>();
  const elstatCodes = new Set<string>();
  const fields = [
    'code',
    'elstat_code',
    'municipal_unit_elstat_code',
    'name_el',
    'name_en',
    'name_latin',
  ];
  for (const value of input as unknown[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid municipal community record');
    }
    const row = value as Record<string, unknown>;
    if (Object.keys(row).length !== fields.length) {
      throw new Error('Unexpected municipal community fields');
    }
    for (const field of fields) {
      const text = row[field];
      const limit =
        field === 'code' ? 100 : field.endsWith('elstat_code') ? 20 : 255;
      if (
        typeof text !== 'string' ||
        !text.trim() ||
        text !== text.trim() ||
        text.length > limit
      ) {
        throw new Error(`Invalid municipal community field: ${field}`);
      }
    }
    const record = row as MunicipalCommunityRecord;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.code)) {
      throw new Error(`Invalid application code: ${record.code}`);
    }
    if (
      !/^\d{8}$/.test(record.elstat_code) ||
      !/^\d{6}$/.test(record.municipal_unit_elstat_code) ||
      record.elstat_code === '99010000' ||
      record.municipal_unit_elstat_code === '990100'
    ) {
      throw new Error(
        `Invalid municipal community or parent ELSTAT code: ${record.elstat_code}`,
      );
    }
    if (codes.has(record.code) || elstatCodes.has(record.elstat_code)) {
      throw new Error('Duplicate application or ELSTAT code');
    }
    codes.add(record.code);
    elstatCodes.add(record.elstat_code);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--check'))
    throw new Error('Only --check is supported');
  const input: unknown = JSON.parse(
    await readFile(
      resolve(__dirname, '../data/elstat/municipal_communities.json'),
      'utf8',
    ),
  );
  validate(input);
  const parentDataset: unknown = JSON.parse(
    await readFile(
      resolve(__dirname, '../data/elstat/municipal_units.json'),
      'utf8',
    ),
  );
  if (!Array.isArray(parentDataset) || parentDataset.length !== 1036)
    throw new Error('Invalid municipalUnits dataset');
  const parentCodes = new Set<string>();
  for (const parent of parentDataset as unknown[]) {
    if (
      !parent ||
      typeof parent !== 'object' ||
      !('elstat_code' in parent) ||
      typeof parent.elstat_code !== 'string' ||
      !/^\d{6}$/.test(parent.elstat_code) ||
      parentCodes.has(parent.elstat_code)
    ) {
      throw new Error(
        'Invalid or duplicate municipality ELSTAT code in dataset',
      );
    }
    parentCodes.add(parent.elstat_code);
  }
  for (const row of input) {
    if (!parentCodes.has(row.municipal_unit_elstat_code)) {
      throw new Error(
        `Missing parent in municipalUnits dataset: ${row.municipal_unit_elstat_code}`,
      );
    }
  }
  if (new Set(input.map((row) => row.municipal_unit_elstat_code)).size !== 1036)
    throw new Error('Expected coverage of all 1036 municipal units');
  if (args.includes('--check')) {
    console.log(
      `Validated ${input.length} municipal communities. No database connection opened.`,
    );
    return;
  }
  config({ quiet: true });
  const pool = new Pool({
    ...databaseConfig(process.env),
    connectionTimeoutMillis: 5000,
  });
  try {
    const db = drizzle(pool);
    await db.transaction(async (tx) => {
      const parents = await tx
        .select({
          id: municipalUnits.id,
          elstatCode: municipalUnits.elstatCode,
        })
        .from(municipalUnits);
      const municipalUnitIds = new Map(
        parents.map((unit) => [unit.elstatCode, unit.id]),
      );
      const missing = [
        ...new Set(input.map((row) => row.municipal_unit_elstat_code)),
      ].filter((code) => !municipalUnitIds.has(code));
      if (missing.length)
        throw new Error(
          `Missing parent municipalUnits (ELSTAT): ${missing.join(', ')}`,
        );
      // Resolve and validate all values before the first insert.
      const existing = await tx
        .select({
          elstatCode: municipalCommunities.elstatCode,
          code: municipalCommunities.code,
        })
        .from(municipalCommunities);
      const existingCodes = new Map(
        existing.map((row) => [row.elstatCode, row.code]),
      );
      const codeOwners = new Map(
        existing.map((row) => [row.code, row.elstatCode]),
      );
      const values = input.map((row) => {
        const code = existingCodes.get(row.elstat_code) ?? row.code;
        const owner = codeOwners.get(code);
        if (owner && owner !== row.elstat_code)
          throw new Error(
            'Application code already belongs to another ELSTAT record: ' +
              code,
          );
        codeOwners.set(code, row.elstat_code);
        return {
          municipalUnitId: municipalUnitIds.get(
            row.municipal_unit_elstat_code,
          )!,
          code,
          elstatCode: row.elstat_code,
          nameEl: row.name_el,
          nameEn: row.name_en,
          nameLatin: row.name_latin,
        };
      });
      for (let offset = 0; offset < values.length; offset += 250) {
        await tx
          .insert(municipalCommunities)
          .values(values.slice(offset, offset + 250))
          .onConflictDoUpdate({
            target: municipalCommunities.elstatCode,
            // IDs and application codes of existing records never change.
            set: {
              municipalUnitId: sql`excluded.municipal_unit_id`,
              nameEl: sql`excluded.name_el`,
              nameEn: sql`excluded.name_en`,
              nameLatin: sql`excluded.name_latin`,
              updatedAt: new Date(),
            },
            setWhere: sql`${municipalCommunities.municipalUnitId} IS DISTINCT FROM excluded.municipal_unit_id
            OR ${municipalCommunities.nameEl} IS DISTINCT FROM excluded.name_el
            OR ${municipalCommunities.nameEn} IS DISTINCT FROM excluded.name_en
            OR ${municipalCommunities.nameLatin} IS DISTINCT FROM excluded.name_latin`,
          });
      }
    });
    console.log(
      `Municipal communities seeded successfully (${input.length} source records).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error
      ? error.message
      : 'Municipal communities seed failed',
  );
  process.exitCode = 1;
});
