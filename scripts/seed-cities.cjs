// Runs without loading the authentication configuration; only DB_* is required.
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Pool } = require('pg');
require('dotenv').config({ quiet: true });
require('ts-node/register');
const { databaseConfig } = require('../src/config/database.config');

async function seed() {
  const pool = new Pool({
    ...databaseConfig(process.env),
    connectionTimeoutMillis: 5000,
  });
  try {
    for (const filename of [
      'inserts_geo_places.sql',
      'seed-regional-units.sql',
    ]) {
      await pool.query(await readFile(join(__dirname, filename), 'utf8'));
    }
    console.log(
      'Greek regions, regional units and taxi-license seats are ready. Existing records were preserved.',
    );
  } finally {
    await pool.end();
  }
}

seed().catch(() => {
  console.error(
    'Could not seed geographical data. Check DB_* and run db:migrate first.',
  );
  process.exitCode = 1;
});
