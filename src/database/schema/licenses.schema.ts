import {
  date,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { cities } from './geographical-places.schema';

export const licenseStatusEnum = pgEnum('license_status', [
  'active',
  'suspended',
  'transferring',
]);

export const taxiLicenses = pgTable('taxi_licenses', {
  id: uuid('id').defaultRandom().primaryKey(),
  cityId: integer('city_id')
    .notNull()
    .references(() => cities.id),
  ownerUserId: uuid('owner_user_id'),
  email: varchar('email', { length: 320 }),
  phone: varchar('phone', { length: 30 }),
  facebook: varchar('facebook', { length: 255 }),
  instagram: varchar('instagram', { length: 255 }),
  telegram: varchar('telegram', { length: 255 }),
  x: varchar('x', { length: 255 }),
  status: licenseStatusEnum('status').notNull(),
  issueDate: date('issue_date').notNull(),
  price: numeric('price', { precision: 10, scale: 2 }),
  description: text('description'),
});

export type TaxiLicense = typeof taxiLicenses.$inferSelect;
export type NewTaxiLicense = typeof taxiLicenses.$inferInsert;
