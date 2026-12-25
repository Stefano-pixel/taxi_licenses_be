import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { databaseConfig } from '../src/config/database.config';
import { regionalUnits, municipalities } from '../src/database/schema';

type MunicipalityRecord = {
  code: string;
  elstat_code: string;
  regional_unit_elstat_code: string;
  name_el: string;
  name_en: string;
  name_latin: string;
};

function validate(input: unknown): asserts input is MunicipalityRecord[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error('Expected a non-empty array of municipalities');
  }
  const codes = new Set<string>();
  const elstatCodes = new Set<string>();
  const fields = [
    'code',
    'elstat_code',
    'regional_unit_elstat_code',
    'name_el',
    'name_en',
    'name_latin',
  ];
  for (const value of input as unknown[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid municipality record');
    }
    const row = value as Record<string, unknown>;
    if (Object.keys(row).length !== fields.length) {
      throw new Error('Unexpected municipality fields');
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
        throw new Error(`Invalid municipality field: ${field}`);
      }
    }
    const record = row as MunicipalityRecord;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.code)) {
      throw new Error(`Invalid application code: ${record.code}`);
    }
    if (
      !/^\d{4}$/.test(record.elstat_code) ||
      !/^\d{2}$/.test(record.regional_unit_elstat_code) ||
      record.regional_unit_elstat_code === '99'
    ) {
      throw new Error(
        `Invalid municipality or parent ELSTAT code: ${record.elstat_code}`,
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
      resolve(__dirname, '../data/elstat/municipalities.json'),
      'utf8',
    ),
  );
  validate(input);
  if (args.includes('--check')) {
    console.log(
      `Validated ${input.length} municipalities. No database connection opened.`,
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
        .select({ id: regionalUnits.id, elstatCode: regionalUnits.elstatCode })
        .from(regionalUnits);
      const regionalUnitIds = new Map(
        parents.map((region) => [region.elstatCode, region.id]),
      );
      const missing = [
        ...new Set(input.map((row) => row.regional_unit_elstat_code)),
      ].filter((code) => !regionalUnitIds.has(code));
      if (missing.length)
        throw new Error(
          `Missing parent regional units (ELSTAT): ${missing.join(', ')}`,
        );
      // Resolve every parent before performing any inserts.
      for (const row of input) {
        const regionalUnitId = regionalUnitIds.get(
          row.regional_unit_elstat_code,
        )!;
        await tx
          .insert(municipalities)
          .values({
            regionalUnitId,
            code: row.code,
            elstatCode: row.elstat_code,
            nameEl: row.name_el,
            nameEn: row.name_en,
            nameLatin: row.name_latin,
          })
          .onConflictDoUpdate({
            target: municipalities.elstatCode,
            // Existing IDs and application codes are deliberately preserved.
            set: {
              regionalUnitId,
              nameEl: row.name_el,
              nameEn: row.name_en,
              nameLatin: row.name_latin,
              updatedAt: new Date(),
            },
            setWhere: sql`${municipalities.regionalUnitId} IS DISTINCT FROM ${regionalUnitId}
            OR ${municipalities.nameEl} IS DISTINCT FROM ${row.name_el}
            OR ${municipalities.nameEn} IS DISTINCT FROM ${row.name_en}
            OR ${municipalities.nameLatin} IS DISTINCT FROM ${row.name_latin}`,
          });
      }
    });
    console.log(
      `Municipalities seeded successfully (${input.length} source records).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'Municipalities seed failed',
  );
  process.exitCode = 1;
});
