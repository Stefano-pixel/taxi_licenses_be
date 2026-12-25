import { Injectable } from '@nestjs/common';
import { and, asc, eq, exists, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service';
import {
  taxiBases,
  taxiBaseMunicipalCommunities,
  taxiBaseSettlements,
  municipalCommunities,
  municipalUnits,
  municipalities,
  regionalUnits,
  regions,
  settlements,
} from '../database/schema';

export type TaxiBaseGeographyFilter = {
  region_elstat_code?: string;
  regional_unit_elstat_code?: string;
  municipal_community_elstat_code?: string;
};

@Injectable()
export class TaxiBasesService {
  constructor(private readonly databaseService: DatabaseService) {}

  findAll(
    lang: 'en' | 'el' | 'latin' = 'en',
    filter: TaxiBaseGeographyFilter = {},
  ) {
    const names = {
      el: [taxiBases.displayNameEl, taxiBases.nameEl],
      en: [taxiBases.displayNameEn, taxiBases.nameEn],
      latin: [taxiBases.displayNameLatin, taxiBases.nameLatin],
    };
    const [display, original] = names[lang];
    const name = sql<string>`coalesce(nullif(btrim(${display}), ''), ${original})`;
    const db = this.databaseService.db;
    // Geography belongs to linked territories, never to the base code prefix.
    // EXISTS returns a unified seat once, even when it covers several units.
    const hasFilter = Object.values(filter).some(
      (value) => value !== undefined,
    );
    const geography = hasFilter
      ? exists(
          db
            .select({ one: sql`1` })
            .from(municipalCommunities)
            .innerJoin(
              municipalUnits,
              eq(municipalUnits.id, municipalCommunities.municipalUnitId),
            )
            .innerJoin(
              municipalities,
              eq(municipalities.id, municipalUnits.municipalityId),
            )
            .innerJoin(
              regionalUnits,
              eq(regionalUnits.id, municipalities.regionalUnitId),
            )
            .innerJoin(regions, eq(regions.id, regionalUnits.regionId))
            .where(
              and(
                filter.region_elstat_code === undefined
                  ? undefined
                  : eq(regions.elstatCode, filter.region_elstat_code),
                filter.regional_unit_elstat_code === undefined
                  ? undefined
                  : eq(
                      regionalUnits.elstatCode,
                      filter.regional_unit_elstat_code,
                    ),
                filter.municipal_community_elstat_code === undefined
                  ? undefined
                  : eq(
                      municipalCommunities.elstatCode,
                      filter.municipal_community_elstat_code,
                    ),
                or(
                  exists(
                    db
                      .select({ one: sql`1` })
                      .from(taxiBaseMunicipalCommunities)
                      .where(
                        and(
                          eq(
                            taxiBaseMunicipalCommunities.taxiBaseId,
                            taxiBases.id,
                          ),
                          eq(
                            taxiBaseMunicipalCommunities.municipalCommunityId,
                            municipalCommunities.id,
                          ),
                        ),
                      ),
                  ),
                  exists(
                    db
                      .select({ one: sql`1` })
                      .from(taxiBaseSettlements)
                      .innerJoin(
                        settlements,
                        eq(settlements.id, taxiBaseSettlements.settlementId),
                      )
                      .where(
                        and(
                          eq(taxiBaseSettlements.taxiBaseId, taxiBases.id),
                          eq(
                            settlements.municipalCommunityId,
                            municipalCommunities.id,
                          ),
                        ),
                      ),
                  ),
                ),
              ),
            ),
        )
      : undefined;
    return this.databaseService.db
      .select({ code: taxiBases.code, name })
      .from(taxiBases)
      .where(geography)
      .orderBy(asc(name), asc(taxiBases.code));
  }
}
