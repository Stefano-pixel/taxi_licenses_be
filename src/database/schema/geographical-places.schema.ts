import {
  integer,
  pgTable,
  serial,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';

export const regions = pgTable('regions', {
  id: serial('id').primaryKey(),

  code: varchar('code', { length: 100 }).notNull().unique(),

  nameEl: varchar('name_el', { length: 255 }).notNull(),
  nameEn: varchar('name_en', { length: 255 }).notNull(),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const regionalUnits = pgTable('regional_units', {
  id: serial('id').primaryKey(),
  regionId: integer('region_id')
    .notNull()
    .references(() => regions.id),
  code: varchar('code', { length: 20 }).notNull().unique(),
  nameEl: varchar('name_el', { length: 255 }).notNull(),
  nameEn: varchar('name_en', { length: 255 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const cities = pgTable('cities', {
  id: serial('id').primaryKey(),

  regionId: integer('region_id')
    .notNull()
    .references(() => regions.id),

  regionalUnitId: integer('regional_unit_id').references(
    () => regionalUnits.id,
  ),

  code: varchar('code', { length: 100 }).notNull().unique(),

  nameEl: varchar('name_el', { length: 255 }).notNull(),
  nameEn: varchar('name_en', { length: 255 }).notNull(),

  officialCode: varchar('official_code', { length: 20 }).unique(),
  sourceUrl: varchar('source_url', { length: 1000 }),
  sourceReference: varchar('source_reference', { length: 255 }),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
