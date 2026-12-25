import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  lte,
  notInArray,
  sql,
} from 'drizzle-orm';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { DatabaseService } from '../database/database.service';
import {
  taxiBases,
  licenseVehicles,
  taxiLicenses,
  vehiclePhotos,
} from '../database/schema';
import type { NewTaxiLicense, TaxiLicense } from '../database/schema';
import { CreateLicenseDto, VehicleDto } from './dto/create-license.dto';
import { UpdateLicenseDto } from './dto/update-license.dto';
import { ListLicensesQueryDto } from './dto/list-licenses-query.dto';
import type { LicenseResponse } from './license-response';
import { locationFilter } from '../taxi-bases/location-filter';

// metadata() invokes native loaders before format validation. Block SVG at the
// loader boundary, including uploads disguised with an allowed Content-Type.
sharp.block({ operation: ['VipsForeignLoadSvg'] });

type Database = DatabaseService['db'];
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type Connection = Database | Transaction;
const contactFields = [
  'email',
  'phone',
  'facebook',
  'instagram',
  'telegram',
  'x',
] as const;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_STORED_PHOTO_BYTES = 1024 * 1024;
export const MAX_LICENSES_PER_USER = 20;
export const MAX_CONCURRENT_PHOTOS = 2;

@Injectable()
export class LicensesService {
  private activePhotos = 0;
  constructor(private readonly databaseService: DatabaseService) {}

  async create(
    dto: CreateLicenseDto,
    userId: string,
  ): Promise<LicenseResponse> {
    return this.databaseService.db.transaction(async (tx) => {
      // Serialize the quota check across processes as well as concurrent requests.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`licenses:${userId}`}, 0))`,
      );
      const [{ total }] = await tx
        .select({ total: count() })
        .from(taxiLicenses)
        .where(eq(taxiLicenses.ownerUserId, userId));
      if (total >= MAX_LICENSES_PER_USER) {
        throw new ForbiddenException(
          `An account may have at most ${MAX_LICENSES_PER_USER} licenses`,
        );
      }
      const data = await this.buildLicenseData(tx, dto);
      this.validateLicense(data);
      if (dto.vehicles?.some((vehicle) => vehicle.id)) {
        throw new BadRequestException('New vehicles must not include an id');
      }
      const [license] = await tx
        .insert(taxiLicenses)
        .values({
          ...data,
          taxiBaseId: data.taxiBaseId!,
          status: dto.status,
          ownerUserId: userId,
        })
        .returning();
      await this.saveVehicles(tx, license.id, dto.vehicles ?? []);
      return this.readOne(tx, license.id);
    });
  }

  async findAll(query: ListLicensesQueryDto, userId?: string) {
    const { page, limit } = query;
    if (query.location && query.taxiBase)
      throw new BadRequestException('Select one location or taxi seat');
    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    ) {
      throw new BadRequestException(
        'Minimum price cannot be greater than maximum price',
      );
    }
    const where = and(
      userId ? eq(taxiLicenses.ownerUserId, userId) : undefined,
      query.taxiBase ? eq(taxiBases.code, query.taxiBase) : undefined,
      locationFilter(query.location),
      query.status ? eq(taxiLicenses.status, query.status) : undefined,
      query.minPrice !== undefined
        ? gte(taxiLicenses.price, query.minPrice.toFixed(2))
        : undefined,
      query.maxPrice !== undefined
        ? lte(taxiLicenses.price, query.maxPrice.toFixed(2))
        : undefined,
    );
    // A snapshot keeps count and items consistent during concurrent edits.
    return this.databaseService.db.transaction(
      async (tx) => {
        const [{ total }] = await tx
          .select({ total: count() })
          .from(taxiLicenses)
          .innerJoin(taxiBases, eq(taxiBases.id, taxiLicenses.taxiBaseId))
          .where(where);
        const rows = await tx
          .select({
            license: taxiLicenses,
            taxiBase: this.displayName(query.lang),
            taxiBaseCode: taxiBases.code,
          })
          .from(taxiLicenses)
          .innerJoin(taxiBases, eq(taxiBases.id, taxiLicenses.taxiBaseId))
          .where(where)
          .orderBy(
            ...(query.sort === 'price_asc'
              ? [sql`${taxiLicenses.price} asc nulls last`]
              : query.sort === 'price_desc'
                ? [sql`${taxiLicenses.price} desc nulls last`]
                : []),
            desc(taxiLicenses.createdAt),
            desc(taxiLicenses.id),
          )
          .limit(limit)
          .offset((page - 1) * limit);
        return { items: await this.serialize(tx, rows), total, page, limit };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  findOne(id: string, lang: 'el' | 'en' | 'latin' = 'en') {
    return this.databaseService.db.transaction(
      (tx) => this.readOne(tx, id, lang),
      {
        isolationLevel: 'repeatable read',
        accessMode: 'read only',
      },
    );
  }

  async update(id: string, dto: UpdateLicenseDto, userId: string) {
    return this.databaseService.db.transaction(async (tx) => {
      const existing = await this.lockOwnedLicense(tx, id, userId);
      const data = await this.buildLicenseData(tx, dto);
      this.validateLicense({ ...existing, ...data });
      await tx
        .update(taxiLicenses)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(taxiLicenses.id, id));
      if (dto.vehicles !== undefined)
        await this.saveVehicles(tx, id, dto.vehicles);
      return this.readOne(tx, id);
    });
  }

  async remove(id: string, userId: string) {
    await this.databaseService.db.transaction(async (tx) => {
      await this.lockOwnedLicense(tx, id, userId);
      await tx.delete(taxiLicenses).where(eq(taxiLicenses.id, id));
    });
  }

  async putPhoto(
    licenseId: string,
    vehicleId: string,
    userId: string,
    input: unknown,
    slot = 0,
  ) {
    // Authorize before spending CPU decoding untrusted images.
    await this.assertOwnedVehicle(
      this.databaseService.db,
      licenseId,
      vehicleId,
      userId,
    );
    const image = await this.preparePhoto(input);
    const hash = createHash('sha256').update(image).digest('hex');
    await this.databaseService.db.transaction(async (tx) => {
      await this.lockOwnedLicense(tx, licenseId, userId);
      await this.assertOwnedVehicle(tx, licenseId, vehicleId, userId);
      await tx
        .insert(vehiclePhotos)
        .values({ vehicleId, slot, data: image, hash })
        .onConflictDoUpdate({
          target: [vehiclePhotos.vehicleId, vehiclePhotos.slot],
          set: { data: image, hash },
        });
      await tx
        .update(taxiLicenses)
        .set({ updatedAt: new Date() })
        .where(eq(taxiLicenses.id, licenseId));
    });
    return { photoUrl: this.photoUrl(licenseId, vehicleId, hash, slot) };
  }

  async removePhoto(
    licenseId: string,
    vehicleId: string,
    userId: string,
    slot = 0,
  ) {
    await this.databaseService.db.transaction(async (tx) => {
      await this.lockOwnedLicense(tx, licenseId, userId);
      await this.assertOwnedVehicle(tx, licenseId, vehicleId, userId);
      await tx
        .delete(vehiclePhotos)
        .where(
          and(
            eq(vehiclePhotos.vehicleId, vehicleId),
            eq(vehiclePhotos.slot, slot),
          ),
        );
      await tx
        .update(taxiLicenses)
        .set({ updatedAt: new Date() })
        .where(eq(taxiLicenses.id, licenseId));
    });
  }

  async getPhoto(licenseId: string, vehicleId: string, slot = 0) {
    const [photo] = await this.databaseService.db
      .select({ data: vehiclePhotos.data, hash: vehiclePhotos.hash })
      .from(vehiclePhotos)
      .innerJoin(
        licenseVehicles,
        eq(licenseVehicles.id, vehiclePhotos.vehicleId),
      )
      .where(
        and(
          eq(licenseVehicles.licenseId, licenseId),
          eq(licenseVehicles.id, vehicleId),
          eq(vehiclePhotos.slot, slot),
        ),
      )
      .limit(1);
    if (!photo) throw new NotFoundException('Vehicle photo not found');
    return photo;
  }

  async preparePhoto(input: unknown): Promise<Buffer> {
    if (this.activePhotos >= MAX_CONCURRENT_PHOTOS) {
      throw new ServiceUnavailableException(
        'Photo processing is busy; try again shortly',
      );
    }
    if (
      !Buffer.isBuffer(input) ||
      !input.length ||
      input.length > MAX_PHOTO_BYTES
    ) {
      throw new BadRequestException(
        'Upload a JPEG, PNG or WebP photo of at most 5 MiB',
      );
    }
    this.activePhotos++;
    try {
      const decoder = sharp(input, {
        limitInputPixels: 40_000_000,
        animated: false,
        failOn: 'warning',
      });
      const metadata = await decoder.metadata();
      if (
        !['jpeg', 'png', 'webp'].includes(metadata.format) ||
        (metadata.pages ?? 1) > 1
      ) {
        throw new Error('Unsupported image format');
      }
      // Decode/re-encode strips EXIF (including GPS) and rejects disguised non-images.
      const output = await decoder
        .timeout({ seconds: 10 })
        .rotate()
        .resize({
          width: 1600,
          height: 1600,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 82 })
        .toBuffer();
      if (output.length > MAX_STORED_PHOTO_BYTES) {
        throw new Error('Encoded photo exceeds storage limit');
      }
      return output;
    } catch {
      throw new BadRequestException(
        'Photo must be a valid, non-animated JPEG, PNG or WebP up to 40 megapixels and 1 MiB after conversion',
      );
    } finally {
      this.activePhotos--;
    }
  }

  private photoUrl(
    licenseId: string,
    vehicleId: string,
    hash: string,
    slot = 0,
  ) {
    return `/licenses/${licenseId}/vehicles/${vehicleId}/photo?v=${hash}${slot ? `&slot=${slot}` : ''}`;
  }

  private async lockOwnedLicense(tx: Transaction, id: string, userId: string) {
    const [license] = await tx
      .select()
      .from(taxiLicenses)
      .where(eq(taxiLicenses.id, id))
      .for('update');
    if (!license) throw new NotFoundException('License not found');
    if (license.ownerUserId !== userId)
      throw new ForbiddenException('You can only modify your own licenses');
    return license;
  }

  private async assertOwnedVehicle(
    db: Connection,
    licenseId: string,
    vehicleId: string,
    userId: string,
  ) {
    const [row] = await db
      .select({ ownerUserId: taxiLicenses.ownerUserId })
      .from(licenseVehicles)
      .innerJoin(taxiLicenses, eq(taxiLicenses.id, licenseVehicles.licenseId))
      .where(
        and(
          eq(licenseVehicles.id, vehicleId),
          eq(licenseVehicles.licenseId, licenseId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Vehicle not found');
    if (row.ownerUserId !== userId)
      throw new ForbiddenException('You can only modify your own vehicles');
  }

  private async saveVehicles(
    tx: Transaction,
    licenseId: string,
    vehicles: VehicleDto[],
  ) {
    const existing = await tx
      .select({ id: licenseVehicles.id })
      .from(licenseVehicles)
      .where(eq(licenseVehicles.licenseId, licenseId));
    const existingIds = new Set(existing.map(({ id }) => id));
    const kept = vehicles.flatMap(({ id }) => (id ? [id] : []));
    if (
      kept.length !== new Set(kept).size ||
      kept.some((id) => !existingIds.has(id))
    ) {
      throw new BadRequestException(
        'Vehicle ids must be unique and belong to this license',
      );
    }
    await tx
      .delete(licenseVehicles)
      .where(
        and(
          eq(licenseVehicles.licenseId, licenseId),
          kept.length ? notInArray(licenseVehicles.id, kept) : undefined,
        ),
      );
    // Vehicle writes use the same transaction as the license.
    for (const [position, vehicle] of vehicles.entries()) {
      const data = {
        plate: vehicle.plate ?? null,
        brand: vehicle.brand ?? null,
        price: vehicle.price == null ? null : vehicle.price.toFixed(2),
        priceIncludesTax:
          vehicle.price == null ? null : (vehicle.priceIncludesTax ?? null),
        mileage: vehicle.mileage ?? null,
        position,
      };
      if (vehicle.id) {
        await tx
          .update(licenseVehicles)
          .set(data)
          .where(
            and(
              eq(licenseVehicles.id, vehicle.id),
              eq(licenseVehicles.licenseId, licenseId),
            ),
          );
      } else {
        await tx.insert(licenseVehicles).values({ ...data, licenseId });
      }
    }
  }

  private async buildLicenseData(
    db: Connection,
    dto: CreateLicenseDto | UpdateLicenseDto,
  ): Promise<Partial<NewTaxiLicense>> {
    const data: Partial<NewTaxiLicense> = {};
    if (dto.taxiBaseCode !== undefined) {
      const [taxiBase] = await db
        .select({ id: taxiBases.id })
        .from(taxiBases)
        .where(eq(taxiBases.code, dto.taxiBaseCode))
        .limit(1);
      if (!taxiBase) throw new BadRequestException('Select a valid taxi base');
      data.taxiBaseId = taxiBase.id;
    }
    for (const field of contactFields)
      if (dto[field] !== undefined) data[field] = dto[field];
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.issueDate !== undefined) data.issueDate = dto.issueDate;
    if (dto.price !== undefined)
      data.price = dto.price === null ? null : dto.price.toFixed(2);
    if (dto.priceIncludesTax !== undefined)
      data.priceIncludesTax = dto.priceIncludesTax;
    if (dto.price === null) data.priceIncludesTax = null;
    if (dto.description !== undefined) data.description = dto.description;
    return data;
  }

  private validateLicense(data: Partial<NewTaxiLicense>) {
    if (!contactFields.some((field) => data[field]?.trim())) {
      throw new BadRequestException('Provide at least one contact method');
    }
    if (data.issueDate) {
      const parsed = new Date(`${data.issueDate}T00:00:00.000Z`);
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Athens',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      if (
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== data.issueDate ||
        data.issueDate > today
      ) {
        throw new BadRequestException(
          'Issue date must be a valid date and cannot be in the future',
        );
      }
    }
  }

  private displayName(lang: 'el' | 'en' | 'latin' = 'en') {
    const [display, original] =
      lang === 'el'
        ? [taxiBases.displayNameEl, taxiBases.nameEl]
        : lang === 'latin'
          ? [taxiBases.displayNameLatin, taxiBases.nameLatin]
          : [taxiBases.displayNameEn, taxiBases.nameEn];
    return sql<string>`coalesce(nullif(btrim(${display}), ''), ${original})`;
  }

  private async readOne(
    db: Connection,
    id: string,
    lang: 'el' | 'en' | 'latin' = 'en',
  ) {
    const rows = await db
      .select({
        license: taxiLicenses,
        taxiBase: this.displayName(lang),
        taxiBaseCode: taxiBases.code,
      })
      .from(taxiLicenses)
      .innerJoin(taxiBases, eq(taxiBases.id, taxiLicenses.taxiBaseId))
      .where(eq(taxiLicenses.id, id))
      .limit(1);
    if (!rows.length) throw new NotFoundException('License not found');
    return (await this.serialize(db, rows))[0];
  }

  private async serialize(
    db: Connection,
    rows: { license: TaxiLicense; taxiBase: string; taxiBaseCode: string }[],
  ): Promise<LicenseResponse[]> {
    if (!rows.length) return [];
    const vehicles = await db
      .select({
        id: licenseVehicles.id,
        licenseId: licenseVehicles.licenseId,
        plate: licenseVehicles.plate,
        brand: licenseVehicles.brand,
        price: licenseVehicles.price,
        priceIncludesTax: licenseVehicles.priceIncludesTax,
        mileage: licenseVehicles.mileage,
        hash: vehiclePhotos.hash,
        slot: vehiclePhotos.slot,
      })
      .from(licenseVehicles)
      .leftJoin(vehiclePhotos, eq(vehiclePhotos.vehicleId, licenseVehicles.id))
      .where(
        inArray(
          licenseVehicles.licenseId,
          rows.map(({ license }) => license.id),
        ),
      )
      .orderBy(
        asc(licenseVehicles.position),
        asc(licenseVehicles.id),
        asc(vehiclePhotos.slot),
      );
    const grouped = new Map<string, LicenseResponse['vehicles']>();
    for (const vehicle of vehicles) {
      const list = grouped.get(vehicle.licenseId) ?? [];
      const photos =
        vehicle.hash && vehicle.slot !== null
          ? [
              {
                slot: vehicle.slot,
                photoUrl: this.photoUrl(
                  vehicle.licenseId,
                  vehicle.id,
                  vehicle.hash,
                  vehicle.slot,
                ),
              },
            ]
          : [];
      const existing = list.find((item) => item.id === vehicle.id);
      if (existing) {
        existing.photos.push(...photos);
        continue;
      }
      list.push({
        id: vehicle.id,
        plate: vehicle.plate,
        brand: vehicle.brand,
        price: vehicle.price === null ? null : Number(vehicle.price),
        priceIncludesTax: vehicle.priceIncludesTax,
        mileage: vehicle.mileage,
        photos,
        photoUrl: photos[0]?.photoUrl ?? null,
      });
      grouped.set(vehicle.licenseId, list);
    }
    return rows.map(({ license, taxiBase, taxiBaseCode }) => ({
      ...license,
      taxiBase,
      taxiBaseCode,
      price: license.price === null ? null : Number(license.price),
      vehicles: grouped.get(license.id) ?? [],
    }));
  }
}
