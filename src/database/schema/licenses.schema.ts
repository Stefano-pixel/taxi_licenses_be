import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { taxiBases } from './taxi-bases.schema';
import { users } from './users.schema';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const licenseStatusEnum = pgEnum('license_status', [
  'active',
  'inactive',
]);

export const taxiLicenses = pgTable(
  'taxi_licenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taxiBaseId: integer('taxi_base_id')
      .notNull()
      .references(() => taxiBases.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    ownerUserId: uuid('owner_user_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    email: varchar('email', { length: 320 }),
    phone: varchar('phone', { length: 30 }),
    facebook: varchar('facebook', { length: 255 }),
    instagram: varchar('instagram', { length: 255 }),
    telegram: varchar('telegram', { length: 255 }),
    x: varchar('x', { length: 255 }),
    status: licenseStatusEnum('status').notNull(),
    issueDate: date('issue_date'),
    price: numeric('price', { precision: 10, scale: 2 }),
    priceIncludesTax: boolean('price_includes_tax'),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('taxi_licenses_taxi_base_id_idx').on(table.taxiBaseId),
    index('taxi_licenses_owner_created_idx').on(
      table.ownerUserId,
      table.createdAt,
      table.id,
    ),
    index('taxi_licenses_created_idx').on(table.createdAt, table.id),
    check('taxi_licenses_price_nonnegative', sql`${table.price} >= 0`),
  ],
);

export const licenseVehicles = pgTable(
  'license_vehicles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    licenseId: uuid('license_id')
      .notNull()
      .references(() => taxiLicenses.id, { onDelete: 'cascade' }),
    plate: varchar('plate', { length: 20 }),
    brand: varchar('brand', { length: 100 }),
    price: numeric('price', { precision: 10, scale: 2 }),
    priceIncludesTax: boolean('price_includes_tax'),
    mileage: integer('mileage'),
    position: integer('position').notNull().default(0),
  },
  (table) => [
    index('license_vehicles_license_idx').on(table.licenseId, table.position),
    check('license_vehicles_mileage_nonnegative', sql`${table.mileage} >= 0`),
    check('license_vehicles_price_nonnegative', sql`${table.price} >= 0`),
  ],
);

// Browsing and pagination never read image bytes from PostgreSQL.
export const vehiclePhotos = pgTable(
  'vehicle_photos',
  {
    vehicleId: uuid('vehicle_id')
      .notNull()
      .references(() => licenseVehicles.id, { onDelete: 'cascade' }),
    slot: integer('slot').notNull().default(0),
    data: bytea('data').notNull(),
    hash: varchar('hash', { length: 64 }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.vehicleId, table.slot] }),
    check(
      'vehicle_photos_slot_range',
      sql`${table.slot} >= 0 AND ${table.slot} < 10`,
    ),
  ],
);

export type TaxiLicense = typeof taxiLicenses.$inferSelect;
export type NewTaxiLicense = typeof taxiLicenses.$inferInsert;

export const taxiLicensesRelations = relations(taxiLicenses, ({ one }) => ({
  taxiBase: one(taxiBases, {
    fields: [taxiLicenses.taxiBaseId],
    references: [taxiBases.id],
  }),
}));
