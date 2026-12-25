import { relations } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  serial,
  timestamp,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  taxiBaseMunicipalCommunities,
  taxiBaseSettlements,
} from './taxi-bases.schema';

export const regions = pgTable('regions', {
  id: serial('id').primaryKey(),

  code: varchar('code', { length: 100 }).notNull().unique(),

  elstatCode: varchar('elstat_code', { length: 20 }).notNull().unique(),

  nameEl: varchar('name_el', { length: 255 }).notNull(),
  nameEn: varchar('name_en', { length: 255 }).notNull(),
  nameLatin: varchar('name_latin', { length: 255 }).notNull(),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type Region = typeof regions.$inferSelect;
export type NewRegion = typeof regions.$inferInsert;

export const regionalUnits = pgTable(
  'regional_units',
  {
    id: serial('id').primaryKey(),
    regionId: integer('region_id')
      .notNull()
      .references(() => regions.id),
    code: varchar('code', { length: 100 }).notNull().unique(),
    elstatCode: varchar('elstat_code', { length: 20 }).notNull().unique(),
    nameEl: varchar('name_el', { length: 255 }).notNull(),
    nameEn: varchar('name_en', { length: 255 }).notNull(),
    nameLatin: varchar('name_latin', { length: 255 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('regional_units_region_id_idx').on(table.regionId)],
);

export type RegionalUnit = typeof regionalUnits.$inferSelect;
export type NewRegionalUnit = typeof regionalUnits.$inferInsert;

export const municipalities = pgTable(
  'municipalities',
  {
    id: serial('id').primaryKey(),
    regionalUnitId: integer('regional_unit_id')
      .notNull()
      .references(() => regionalUnits.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    code: varchar('code', { length: 100 }).notNull().unique(),
    elstatCode: varchar('elstat_code', { length: 20 }).notNull().unique(),
    nameEl: varchar('name_el', { length: 255 }).notNull(),
    nameEn: varchar('name_en', { length: 255 }).notNull(),
    nameLatin: varchar('name_latin', { length: 255 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('municipalities_regional_unit_id_idx').on(table.regionalUnitId),
  ],
);

export type Municipality = typeof municipalities.$inferSelect;
export type NewMunicipality = typeof municipalities.$inferInsert;

export const municipalUnits = pgTable(
  'municipal_units',
  {
    id: serial('id').primaryKey(),
    municipalityId: integer('municipality_id')
      .notNull()
      .references(() => municipalities.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    code: varchar('code', { length: 100 }).notNull().unique(),
    elstatCode: varchar('elstat_code', { length: 20 }).notNull().unique(),
    nameEl: varchar('name_el', { length: 255 }).notNull(),
    nameEn: varchar('name_en', { length: 255 }).notNull(),
    nameLatin: varchar('name_latin', { length: 255 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('municipal_units_municipality_id_idx').on(table.municipalityId),
  ],
);

export type MunicipalUnit = typeof municipalUnits.$inferSelect;
export type NewMunicipalUnit = typeof municipalUnits.$inferInsert;

export const municipalCommunities = pgTable(
  'municipal_communities',
  {
    id: serial('id').primaryKey(),
    municipalUnitId: integer('municipal_unit_id')
      .notNull()
      .references(() => municipalUnits.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    code: varchar('code', { length: 100 }).notNull().unique(),
    elstatCode: varchar('elstat_code', { length: 20 }).notNull().unique(),
    nameEl: varchar('name_el', { length: 255 }).notNull(),
    nameEn: varchar('name_en', { length: 255 }).notNull(),
    nameLatin: varchar('name_latin', { length: 255 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('municipal_communities_municipal_unit_id_idx').on(
      table.municipalUnitId,
    ),
  ],
);

export type MunicipalCommunity = typeof municipalCommunities.$inferSelect;
export type NewMunicipalCommunity = typeof municipalCommunities.$inferInsert;

export const settlements = pgTable(
  'settlements',
  {
    id: serial('id').primaryKey(),
    municipalCommunityId: integer('municipal_community_id')
      .notNull()
      .references(() => municipalCommunities.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    code: varchar('code', { length: 100 }).notNull().unique(),
    elstatCode: varchar('elstat_code', { length: 20 }).notNull().unique(),
    nameEl: varchar('name_el', { length: 255 }).notNull(),
    nameEn: varchar('name_en', { length: 255 }).notNull(),
    nameLatin: varchar('name_latin', { length: 255 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('settlements_municipal_community_id_idx').on(
      table.municipalCommunityId,
    ),
  ],
);

export type Settlement = typeof settlements.$inferSelect;
export type NewSettlement = typeof settlements.$inferInsert;

export const regionalUnitsRelations = relations(regionalUnits, ({ many }) => ({
  municipalities: many(municipalities),
}));

export const municipalitiesRelations = relations(
  municipalities,
  ({ one, many }) => ({
    regionalUnit: one(regionalUnits, {
      fields: [municipalities.regionalUnitId],
      references: [regionalUnits.id],
    }),
    municipalUnits: many(municipalUnits),
  }),
);

export const municipalUnitsRelations = relations(
  municipalUnits,
  ({ one, many }) => ({
    municipality: one(municipalities, {
      fields: [municipalUnits.municipalityId],
      references: [municipalities.id],
    }),
    municipalCommunities: many(municipalCommunities),
  }),
);

export const municipalCommunitiesRelations = relations(
  municipalCommunities,
  ({ one, many }) => ({
    municipalUnit: one(municipalUnits, {
      fields: [municipalCommunities.municipalUnitId],
      references: [municipalUnits.id],
    }),
    settlements: many(settlements),
    taxiBases: many(taxiBaseMunicipalCommunities),
  }),
);

export const settlementsRelations = relations(settlements, ({ one, many }) => ({
  municipalCommunity: one(municipalCommunities, {
    fields: [settlements.municipalCommunityId],
    references: [municipalCommunities.id],
  }),
  taxiBases: many(taxiBaseSettlements),
}));
