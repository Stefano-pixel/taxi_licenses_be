import { config } from 'dotenv';
import { Pool } from 'pg';
import { eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { databaseConfig } from '../../src/config/database.config';
import {
  taxiBases,
  municipalCommunities,
  taxiBaseMunicipalCommunities as links,
  taxiBaseSettlements as settlementTable,
  settlements,
} from '../../src/database/schema';
import { HOME, read } from './files';
import type { Manifest, Base, Link, SettlementLink } from './model';

export type LocalTarget = { host: string; port: number; database: string };
export function guardDevelopment(
  env: Record<string, string | undefined>,
  target: LocalTarget,
) {
  if (env.NODE_ENV !== 'development')
    throw new Error('Seed requires explicit NODE_ENV=development');
  if (!['127.0.0.1', 'localhost', '::1'].includes(target.host))
    throw new Error('Only host-local development targets are supported');
  if (
    !target.database ||
    /prod/i.test(target.database) ||
    !Number.isInteger(target.port)
  )
    throw new Error('Invalid local target');
  const c = databaseConfig(env);
  if (
    c.host !== target.host ||
    c.port !== target.port ||
    c.database !== target.database
  ) {
    throw new Error(
      'DB target differs from local-development.json. For this Docker Compose use DB_HOST=127.0.0.1 and DB_PORT=5433.',
    );
  }
  return c;
}
export async function populate(
  m: Manifest,
  bases: Base[],
  associations: Link[],
  mode: 'write' | 'dry-run',
  only: 'all' | 'bases' | 'associations' = 'all',
  settlementAssociations: SettlementLink[] = [],
) {
  config({ quiet: true });
  const target = read<LocalTarget>(`${HOME}/local-development.json`);
  const pool = new Pool({
    ...guardDevelopment(process.env, target),
    connectionTimeoutMillis: 5000,
  });
  try {
    return await drizzle(pool).transaction(
      async (tx) => {
        await tx.execute(sql`SET LOCAL search_path TO public`);
        if (mode === 'write')
          await tx.execute(sql`SELECT pg_advisory_xact_lock(76124006)`);
        const identity = await tx.execute(
          sql`SELECT current_database() AS database`,
        );
        if (identity.rows[0]?.database !== target.database)
          throw new Error('Unexpected database identity');
        const parents =
          only === 'bases'
            ? []
            : await tx
                .select({
                  id: municipalCommunities.id,
                  code: municipalCommunities.elstatCode,
                })
                .from(municipalCommunities)
                .where(
                  inArray(
                    municipalCommunities.elstatCode,
                    associations.map((a) => a.municipal_community_elstat_code),
                  ),
                );
        const ids = new Map(parents.map((p) => [p.code, p.id]));
        const settlementParents = only === 'bases' || !settlementAssociations.length ? [] : await tx
          .select({ id: settlements.id, code: settlements.elstatCode, communityId: settlements.municipalCommunityId })
          .from(settlements)
          .where(inArray(settlements.elstatCode, settlementAssociations.map((a) => a.settlement_elstat_code)));
        const settlementIds = new Map(settlementParents.map((s) => [s.code, s.id]));
        if (only !== 'bases') for (const a of settlementAssociations)
          if (!settlementIds.has(a.settlement_elstat_code)) throw new Error(`Missing settlement ${a.settlement_elstat_code}`);
        if (only !== 'bases')
          for (const a of associations)
            if (!ids.has(a.municipal_community_elstat_code))
              throw new Error(
                `Missing community ${a.municipal_community_elstat_code}`,
              );
        let existingBases = await tx
          .select()
          .from(taxiBases)
          .where(
            inArray(
              taxiBases.code,
              bases.map((b) => b.code),
            ),
          );
        if (only === 'associations')
          for (const b of bases)
            if (!existingBases.some((e) => e.code === b.code))
              throw new Error(`Missing taxi base ${b.code}`);
        const old =
          only === 'bases'
            ? []
            : await tx
                .select({
                  communityId: links.municipalCommunityId,
                  code: taxiBases.code,
                })
                .from(links)
                .innerJoin(taxiBases, eq(links.taxiBaseId, taxiBases.id))
                .where(inArray(links.municipalCommunityId, [...ids.values()]));
        const conflicts = old.flatMap((o) => {
          const code = parents.find((p) => p.id === o.communityId)!.code;
          return associations.some(
            (a) =>
              a.municipal_community_elstat_code === code &&
              a.taxi_base_code === o.code,
          )
            ? []
            : [
                {
                  key: `db_overlap:${code}:${o.code}`,
                  message: `Existing association retained: ${code} -> ${o.code}`,
                },
              ];
        });
        if (mode === 'dry-run')
          return {
            mode,
            only,
            source_bases: bases.length,
            source_associations: associations.length,
            existing_bases: existingBases.length,
            conflicts,
            writes: 0,
          };
        for (const c of conflicts) {
          console.warn(c.message);
          if (
            !m.accepted_anomalies.some(
              (a) => a.key === c.key && a.reason.trim(),
            )
          )
            throw new Error(`Review required: ${c.key}`);
        }
        if (only !== 'associations')
          for (const b of bases) {
            await tx
              .insert(taxiBases)
              .values({
                code: b.code,
                nameEl: b.name_el,
                nameEn: b.name_en,
                nameLatin: b.name_latin,
              })
              .onConflictDoUpdate({
                target: taxiBases.code,
                set: {
                  nameEl: b.name_el,
                  nameEn: b.name_en,
                  nameLatin: b.name_latin,
                  updatedAt: new Date(),
                },
                setWhere: sql`${taxiBases.nameEl} IS DISTINCT FROM ${b.name_el} OR ${taxiBases.nameEn} IS DISTINCT FROM ${b.name_en} OR ${taxiBases.nameLatin} IS DISTINCT FROM ${b.name_latin}`,
              });
          }
        existingBases = await tx
          .select()
          .from(taxiBases)
          .where(
            inArray(
              taxiBases.code,
              bases.map((b) => b.code),
            ),
          );
        const baseIds = new Map(existingBases.map((b) => [b.code, b.id]));
        if (only !== 'bases') {
          const values = associations.map((a) => {
            const taxiBaseId = baseIds.get(a.taxi_base_code),
              municipalCommunityId = ids.get(a.municipal_community_elstat_code);
            if (taxiBaseId === undefined || municipalCommunityId === undefined)
              throw new Error('Unresolved foreign key');
            return { taxiBaseId, municipalCommunityId };
          });
          for (let offset = 0; offset < values.length; offset += 500)
            await tx
              .insert(links)
              .values(values.slice(offset, offset + 500))
              .onConflictDoNothing({
                target: [links.taxiBaseId, links.municipalCommunityId],
              });
          const actual = await tx
            .select()
            .from(links)
            .where(inArray(links.municipalCommunityId, [...ids.values()]));
          const pairs = new Set(
            actual.map((a) => `${a.taxiBaseId}/${a.municipalCommunityId}`),
          );
          if (
            values.some(
              (a) => !pairs.has(`${a.taxiBaseId}/${a.municipalCommunityId}`),
            )
          )
            throw new Error('Association read-back failed');
          if (settlementAssociations.length) {
            const settlementValues = settlementAssociations.map((a) => {
              const taxiBaseId = baseIds.get(a.taxi_base_code);
              const settlementId = settlementIds.get(a.settlement_elstat_code);
              if (taxiBaseId === undefined || settlementId === undefined) throw new Error('Unresolved settlement foreign key');
              return { taxiBaseId, settlementId };
            });
            const oldSettlementLinks = await tx.select().from(settlementTable)
              .where(inArray(settlementTable.settlementId, [...settlementIds.values()]));
            for (const old of oldSettlementLinks)
              if (settlementValues.some((v) => v.settlementId === old.settlementId && v.taxiBaseId !== old.taxiBaseId))
                throw new Error(`Settlement ${old.settlementId} already belongs to another taxi base`);
            for (let offset = 0; offset < settlementValues.length; offset += 500)
              await tx.insert(settlementTable).values(settlementValues.slice(offset, offset + 500))
                .onConflictDoNothing({ target: [settlementTable.taxiBaseId, settlementTable.settlementId] });
            const actualSettlements = await tx.select().from(settlementTable)
              .where(inArray(settlementTable.settlementId, [...settlementIds.values()]));
            const actualPairs = new Set(actualSettlements.map((a) => `${a.taxiBaseId}/${a.settlementId}`));
            if (settlementValues.some((a) => !actualPairs.has(`${a.taxiBaseId}/${a.settlementId}`)))
              throw new Error('Settlement association read-back failed');
          }
        }
        if (
          only !== 'associations' &&
          bases.some(
            (b) =>
              !existingBases.some(
                (e) =>
                  e.code === b.code &&
                  e.nameEl === b.name_el &&
                  e.nameEn === b.name_en &&
                  e.nameLatin === b.name_latin,
              ),
          )
        )
          throw new Error('Base read-back failed');
        return {
          mode,
          only,
          bases: bases.length,
          associations: associations.length,
          settlement_associations: settlementAssociations.length,
          verified_inside_transaction: true,
          conflicts,
        };
      },
      { accessMode: mode === 'dry-run' ? 'read only' : 'read write' },
    );
  } finally {
    await pool.end();
  }
}
