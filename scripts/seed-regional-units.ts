import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { databaseConfig } from '../src/config/database.config';
import { regions, regionalUnits } from '../src/database/schema';

type RegionalUnitRecord = {
  code: string;
  elstat_code: string;
  region_elstat_code: string;
  name_el: string;
  name_en: string;
  name_latin: string;
};

function validate(input: unknown): asserts input is RegionalUnitRecord[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error('Expected a non-empty array of regional units');
  }
  const codes = new Set<string>();
  const elstatCodes = new Set<string>();
  const fields = [
    'code',
    'elstat_code',
    'region_elstat_code',
    'name_el',
    'name_en',
    'name_latin',
  ];
  for (const value of input as unknown[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid regional unit record');
    }
    const row = value as Record<string, unknown>;
    if (Object.keys(row).length !== fields.length) {
      throw new Error('Unexpected regional unit fields');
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
        throw new Error(`Invalid regional unit field: ${field}`);
      }
    }
    const record = row as RegionalUnitRecord;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.code)) {
      throw new Error(`Invalid application code: ${record.code}`);
    }
    if (
      !/^\d{2}$/.test(record.elstat_code) ||
      !/^\d{2}$/.test(record.region_elstat_code) ||
      record.elstat_code === '99'
    ) {
      throw new Error(`Invalid ELSTAT region code: ${record.elstat_code}`);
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
      resolve(__dirname, '../data/elstat/regional_units.json'),
      'utf8',
    ),
  );
  validate(input);
  if (args.includes('--check')) {
    console.log(
      `Validated ${input.length} regional units. No database connection opened.`,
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
        .select({ id: regions.id, elstatCode: regions.elstatCode })
        .from(regions);
      const regionIds = new Map(
        parents.map((region) => [region.elstatCode, region.id]),
      );
      const missing = [
        ...new Set(input.map((row) => row.region_elstat_code)),
      ].filter((code) => !regionIds.has(code));
      if (missing.length)
        throw new Error(
          `Missing parent regions (ELSTAT): ${missing.join(', ')}`,
        );
      // Resolve every parent before performing any inserts.
      for (const row of input) {
        const regionId = regionIds.get(row.region_elstat_code)!;
        await tx
          .insert(regionalUnits)
          .values({
            regionId,
            code: row.code,
            elstatCode: row.elstat_code,
            nameEl: row.name_el,
            nameEn: row.name_en,
            nameLatin: row.name_latin,
          })
          .onConflictDoUpdate({
            target: regionalUnits.elstatCode,
            // Existing IDs and application codes are deliberately preserved.
            set: {
              regionId,
              nameEl: row.name_el,
              nameEn: row.name_en,
              nameLatin: row.name_latin,
              updatedAt: new Date(),
            },
            setWhere: sql`${regionalUnits.regionId} IS DISTINCT FROM ${regionId}
            OR ${regionalUnits.nameEl} IS DISTINCT FROM ${row.name_el}
            OR ${regionalUnits.nameEn} IS DISTINCT FROM ${row.name_en}
            OR ${regionalUnits.nameLatin} IS DISTINCT FROM ${row.name_latin}`,
          });
      }
    });
    console.log(
      `Regional units seeded successfully (${input.length} source records).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'Regional units seed failed',
  );
  process.exitCode = 1;
});
