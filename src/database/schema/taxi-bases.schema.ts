import { relations } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  primaryKey,
  serial,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';
import { taxiLicenses } from './licenses.schema';
import {
  municipalCommunities,
  settlements,
} from './geographical-places.schema';

export const taxiBases = pgTable('taxi_bases', {
  id: serial('id').primaryKey(),
  code: varchar('code', { length: 100 }).notNull().unique(),
  nameEl: varchar('name_el', { length: 255 }).notNull(),
  nameEn: varchar('name_en', { length: 255 }).notNull(),
  nameLatin: varchar('name_latin', { length: 255 }).notNull(),
  displayNameEl: varchar('display_name_el', { length: 255 }),
  displayNameEn: varchar('display_name_en', { length: 255 }),
  displayNameLatin: varchar('display_name_latin', { length: 255 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type TaxiBase = typeof taxiBases.$inferSelect;
export type NewTaxiBase = typeof taxiBases.$inferInsert;

export const taxiBaseMunicipalCommunities = pgTable(
  'taxi_base_municipal_communities',
  {
    taxiBaseId: integer('taxi_base_id')
      .notNull()
      .references(() => taxiBases.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    municipalCommunityId: integer('municipal_community_id')
      .notNull()
      .references(() => municipalCommunities.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taxiBaseId, table.municipalCommunityId] }),
    index('taxi_base_municipal_communities_community_id_idx').on(
      table.municipalCommunityId,
    ),
  ],
);

export type TaxiBaseMunicipalCommunity =
  typeof taxiBaseMunicipalCommunities.$inferSelect;
export type NewTaxiBaseMunicipalCommunity =
  typeof taxiBaseMunicipalCommunities.$inferInsert;

// A settlement has at most one current taxi seat. Community links remain
// untouched for regions whose territory is documented at community level.
export const taxiBaseSettlements = pgTable(
  'taxi_base_settlements',
  {
    taxiBaseId: integer('taxi_base_id')
      .notNull()
      .references(() => taxiBases.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    settlementId: integer('settlement_id')
      .notNull()
      .references(() => settlements.id, {
        onDelete: 'no action',
        onUpdate: 'no action',
      }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taxiBaseId, table.settlementId] }),
    unique('taxi_base_settlements_settlement_unique').on(table.settlementId),
  ],
);

export type TaxiBaseSettlement = typeof taxiBaseSettlements.$inferSelect;
export type NewTaxiBaseSettlement = typeof taxiBaseSettlements.$inferInsert;

export const taxiBasesRelations = relations(taxiBases, ({ many }) => ({
  municipalCommunities: many(taxiBaseMunicipalCommunities),
  settlements: many(taxiBaseSettlements),
  licenses: many(taxiLicenses),
}));

export const taxiBaseMunicipalCommunitiesRelations = relations(
  taxiBaseMunicipalCommunities,
  ({ one }) => ({
    taxiBase: one(taxiBases, {
      fields: [taxiBaseMunicipalCommunities.taxiBaseId],
      references: [taxiBases.id],
    }),
    municipalCommunity: one(municipalCommunities, {
      fields: [taxiBaseMunicipalCommunities.municipalCommunityId],
      references: [municipalCommunities.id],
    }),
  }),
);

export const taxiBaseSettlementsRelations = relations(
  taxiBaseSettlements,
  ({ one }) => ({
    taxiBase: one(taxiBases, {
      fields: [taxiBaseSettlements.taxiBaseId],
      references: [taxiBases.id],
    }),
    settlement: one(settlements, {
      fields: [taxiBaseSettlements.settlementId],
      references: [settlements.id],
    }),
  }),
);
