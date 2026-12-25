import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { config } from 'dotenv';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { databaseConfig } from '../src/config/database.config';
import { regions } from '../src/database/schema';

type RegionRecord = {
  code: string;
  elstat_code: string;
  name_el: string;
  name_en: string;
  name_latin: string;
};

function validate(input: unknown): asserts input is RegionRecord[] {
  if (!Array.isArray(input) || input.length !== 13) {
    throw new Error('Expected exactly 13 regions');
  }
  const codes = new Set<string>();
  const elstatCodes = new Set<string>();
  const fields = ['code', 'elstat_code', 'name_el', 'name_en', 'name_latin'];
  for (const value of input as unknown[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid region record');
    }
    const row = value as Record<string, unknown>;
    if (Object.keys(row).length !== fields.length) {
      throw new Error('Unexpected region fields');
    }
    for (const field of fields) {
      const text = row[field];
      const limit = field === 'code' ? 100 : field === 'elstat_code' ? 20 : 255;
      if (
        typeof text !== 'string' ||
        !text.trim() ||
        text !== text.trim() ||
        text.length > limit
      ) {
        throw new Error(`Invalid region field: ${field}`);
      }
    }
    const record = row as RegionRecord;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.code)) {
      throw new Error(`Invalid application code: ${record.code}`);
    }
    if (!/^\d{2}$/.test(record.elstat_code)) {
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
    await readFile(resolve(__dirname, '../data/elstat/regions.json'), 'utf8'),
  );
  validate(input);
  if (args.includes('--check')) {
    console.log('Validated 13 regions. No database connection opened.');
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
      for (const row of input) {
        await tx
          .insert(regions)
          .values({
            code: row.code,
            elstatCode: row.elstat_code,
            nameEl: row.name_el,
            nameEn: row.name_en,
            nameLatin: row.name_latin,
          })
          .onConflictDoUpdate({
            target: regions.elstatCode,
            // Existing IDs and application codes are deliberately preserved.
            set: {
              nameEl: row.name_el,
              nameEn: row.name_en,
              nameLatin: row.name_latin,
              updatedAt: new Date(),
            },
            setWhere: sql`${regions.nameEl} IS DISTINCT FROM ${row.name_el}
            OR ${regions.nameEn} IS DISTINCT FROM ${row.name_en}
            OR ${regions.nameLatin} IS DISTINCT FROM ${row.name_latin}`,
          });
      }
    });
    console.log('Regions seeded successfully (13 source records).');
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Regions seed failed');
  process.exitCode = 1;
});
