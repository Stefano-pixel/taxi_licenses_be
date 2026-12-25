import { pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';

// Retain only the subject digest after completion to reject late OIDC callbacks.
export const accountDeletions = pgTable('account_deletions', {
  subjectHash: varchar('subject_hash', { length: 64 }).primaryKey(),
  subjectEncrypted: text('subject_encrypted'),
  requestedAt: timestamp('requested_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
});
