const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Pool } = require('pg');
require('dotenv').config({ quiet: true });
require('ts-node/register');
const { databaseConfig } = require('../src/config/database.config');
const { assertCompatible } = require('./database-schema.cjs');

async function initialize() {
  const pool = new Pool({
    ...databaseConfig(process.env),
    connectionTimeoutMillis: 5000,
  });
  try {
    const schema = await readFile(
      join(__dirname, '../database-schema.sql'),
      'utf8',
    );
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(73190421)');
      const tables = [...schema.matchAll(/CREATE TABLE "([^"]+)"/g)].map(
        (m) => m[1],
      );
      const types = [
        ...schema.matchAll(/CREATE TYPE "public"\."([^"]+)"/g),
      ].map((m) => m[1]);
      if (!tables.length || !types.length)
        throw new Error('Cannot identify expected schema objects');
      const existing = await client.query(`
        SELECT tablename AS name, 'table' AS kind FROM pg_tables WHERE schemaname = 'public'
        UNION ALL
        SELECT t.typname AS name, 'type' AS kind FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public' AND t.typtype = 'e'
      `);
      const present = new Set(existing.rows.map((r) => `${r.kind}:${r.name}`));
      const expected = [
        ...tables.map((n) => `table:${n}`),
        ...types.map((n) => `type:${n}`),
      ];
      if (expected.every((n) => present.has(n))) {
        await assertCompatible(client);
        await client.query('COMMIT');
        console.log(
          'Compatible initial schema already exists. Initialization skipped; no data changed.',
        );
        return;
      }
      if (present.size)
        throw new Error(
          'Database contains a partial or different schema; initialization stopped without changes',
        );
      await client.query(schema);
      await assertCompatible(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    console.log('Database schema created. No data imported.');
  } finally {
    await pool.end();
  }
}

initialize().catch((error) => {
  console.error('Schema initialization failed.', error.message);
  process.exitCode = 1;
});
