import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import { databaseConfig } from '../config/database.config';
import { join } from 'node:path';
import { ensureReferenceData } from './reference-data';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool: Pool;
  public readonly db: NodePgDatabase<typeof schema>;
  private readonly environment: string | undefined;
  private closed = false;

  constructor(config: ConfigService) {
    this.environment = config.get<string>('NODE_ENV');
    this.pool = new Pool({
      ...databaseConfig(
        Object.fromEntries(
          [
            'NODE_ENV',
            'DB_HOST',
            'DB_PORT',
            'DB_USER',
            'DB_PASSWORD',
            'DB_NAME',
            'DB_SSL',
            'DB_SSL_CA_FILE',
          ].map((name) => [name, config.get<string>(name)]),
        ),
      ),
      max: 10,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      lock_timeout: 5_000,
      idle_in_transaction_session_timeout: 15_000,
    });
    this.db = drizzle(this.pool, { schema });
    this.pool.on('error', () => {
      this.logger.error('Unexpected error on an idle database connection');
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      const result = await ensureReferenceData(
        this.pool,
        join(__dirname, '../../data/reference-data'),
        this.environment,
      );
      this.logger.warn(
        'Dataset not legally certified; documentary review pending.',
      );
      this.logger.log(`Reference data ready: ${JSON.stringify(result)}`);
    } catch (error) {
      await this.onModuleDestroy();
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      await this.pool.end();
    }
  }
}
