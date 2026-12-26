import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import {
  regions,
  regionalUnits,
  municipalities,
  municipalUnits,
  municipalCommunities,
  settlements,
  taxiBases,
  taxiBaseMunicipalCommunities,
  taxiBaseSettlements,
} from '../database/schema';
import { Language, LocationIndex } from './location-index';

@Injectable()
export class LocationsService {
  private cached?: { expires: number; index: LocationIndex };
  private loading?: Promise<LocationIndex>;
  constructor(private readonly database: DatabaseService) {}
  private async index() {
    if (this.cached && this.cached.expires > Date.now())
      return this.cached.index;
    if (!this.loading)
      this.loading = this.database.db
        .transaction(
          async (tx) => {
            const r = await tx.select().from(regions);
            const u = await tx.select().from(regionalUnits);
            const m = await tx.select().from(municipalities);
            const mu = await tx.select().from(municipalUnits);
            const c = await tx.select().from(municipalCommunities);
            const s = await tx.select().from(settlements);
            const seats = await tx.select().from(taxiBases);
            const communityLinks = await tx
              .select()
              .from(taxiBaseMunicipalCommunities);
            const settlementLinks = await tx.select().from(taxiBaseSettlements);
            return new LocationIndex({
              regions: r,
              units: u.map((v) => ({ ...v, parentId: v.regionId })),
              municipalities: m.map((v) => ({
                ...v,
                parentId: v.regionalUnitId,
              })),
              municipalUnits: mu.map((v) => ({
                ...v,
                parentId: v.municipalityId,
              })),
              communities: c.map((v) => ({
                ...v,
                parentId: v.municipalUnitId,
              })),
              settlements: s.map((v) => ({
                ...v,
                parentId: v.municipalCommunityId,
              })),
              seats,
              communityLinks,
              settlementLinks,
            });
          },
          { isolationLevel: 'repeatable read', accessMode: 'read only' },
        )
        .then((index) => {
          this.cached = { expires: Date.now() + 60_000, index };
          return index;
        })
        .finally(() => {
          this.loading = undefined;
        });
    return this.loading;
  }
  async search(
    q: string,
    lang: Language,
    purpose: 'search' | 'seat' = 'search',
  ) {
    return (await this.index()).search(q, lang, purpose);
  }
  async areas(parent: string | undefined, lang: Language) {
    return (await this.index()).areas(parent, lang);
  }
  async resolve(id: string, lang: Language) {
    const result = (await this.index()).resolve(id, lang);
    if (!result) throw new NotFoundException('Location not found');
    return result;
  }
  async territories(code: string, lang: Language) {
    const result = (await this.index()).territories(code, lang);
    if (!result) throw new NotFoundException('Taxi seat not found');
    return result;
  }
}
