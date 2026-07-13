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

export const cities = pgTable('cities', {
  id: serial('id').primaryKey(),

  regionId: integer('region_id')
    .notNull()
    .references(() => regions.id),

  code: varchar('code', { length: 100 }).notNull().unique(),

  nameEl: varchar('name_el', { length: 255 }).notNull(),
  nameEn: varchar('name_en', { length: 255 }).notNull(),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
