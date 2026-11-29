import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';
import { databaseConfig } from '../config/database.config';

dotenv.config();

export default defineConfig({
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: databaseConfig(process.env),
});
