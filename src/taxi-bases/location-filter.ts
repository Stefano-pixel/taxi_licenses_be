import { sql } from 'drizzle-orm';
import { taxiBases } from '../database/schema';

/** EXISTS avoids multiplying listings for multi-territory and cross-unit seats. */
export function locationFilter(location?: string) {
  if (!location) return undefined;
  const [kind, code] = location.split(':');
  if (kind === 'seat') return sql`${taxiBases.code} = ${code}`;
  const columns = {
    region: sql`r.elstat_code`,
    regional_unit: sql`ru.elstat_code`,
    municipality: sql`m.elstat_code`,
    community: sql`c.elstat_code`,
    settlement: sql`s.elstat_code`,
  };
  const column = columns[kind as keyof typeof columns];
  if (!column) return sql`false`;
  return sql`exists (
    select 1 from municipal_communities c
    join municipal_units mu on mu.id = c.municipal_unit_id
    join municipalities m on m.id = mu.municipality_id
    join regional_units ru on ru.id = m.regional_unit_id
    join regions r on r.id = ru.region_id
    left join settlements s on s.municipal_community_id = c.id
    where ${column} = ${code} and (
      exists (select 1 from taxi_base_municipal_communities bc where bc.taxi_base_id = ${taxiBases.id} and bc.municipal_community_id = c.id)
      or exists (select 1 from taxi_base_settlements bs where bs.taxi_base_id = ${taxiBases.id} and bs.settlement_id = s.id)
    )
  )`;
}
