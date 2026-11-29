import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './users.schema';

// Only a random session identifier reaches the browser. Provider credentials
// are authenticated-encrypted, and the identifier itself is stored as a hash.
export const bffSessions = pgTable(
  'bff_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionHash: varchar('session_hash', { length: 64 }).notNull(),
    accessTokenEncrypted: text('access_token_encrypted').notNull(),
    refreshTokenEncrypted: text('refresh_token_encrypted').notNull(),
    accessExpiresAt: timestamp('access_expires_at', {
      withTimezone: true,
    }).notNull(),
    refreshExpiresAt: timestamp('refresh_expires_at', {
      withTimezone: true,
    }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('bff_sessions_hash_unique').on(table.sessionHash),
    index('bff_sessions_user_idx').on(table.userId),
    index('bff_sessions_expires_idx').on(table.expiresAt),
  ],
);

export type BffSession = typeof bffSessions.$inferSelect;
