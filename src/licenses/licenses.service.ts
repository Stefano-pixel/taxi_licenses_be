import { Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import {
  cities,
  taxiLicenses,
  TaxiLicense,
  NewTaxiLicense,
} from '../database/schema';
import { eq } from 'drizzle-orm';
import { CreateLicenseDto, LicenseStatus } from './dto/create-license.dto';
import { UpdateLicenseDto } from './dto/update-license.dto';

@Injectable()
export class LicensesService {
  constructor(private readonly databaseService: DatabaseService) {}

  async create(createLicenseDto: CreateLicenseDto): Promise<TaxiLicense> {
    const cityId = await this.findCityIdByCode(createLicenseDto.cityCode);
    const newLicense: NewTaxiLicense = {
      cityId,
      email: createLicenseDto.email,
      phone: createLicenseDto.phone,
      facebook: createLicenseDto.facebook,
      instagram: createLicenseDto.instagram,
      telegram: createLicenseDto.telegram,
      x: createLicenseDto.x,
      status: this.mapStatus(createLicenseDto.status),
      issueDate: createLicenseDto.issueDate,
      price: createLicenseDto.price.toString(),
      description: createLicenseDto.description,
    };

    const [license] = await this.databaseService.db
      .insert(taxiLicenses)
      .values(newLicense)
      .returning();

    return license;
  }

  async findAll(): Promise<TaxiLicense[]> {
    return await this.databaseService.db.select().from(taxiLicenses);
  }

  async findOne(id: string): Promise<TaxiLicense> {
    const [license] = await this.databaseService.db
      .select()
      .from(taxiLicenses)
      .where(eq(taxiLicenses.id, id))
      .limit(1);

    if (!license) {
      throw new NotFoundException(`License with ID ${id} not found`);
    }

    return license;
  }

  async update(
    id: string,
    updateLicenseDto: UpdateLicenseDto,
  ): Promise<TaxiLicense> {
    await this.findOne(id);

    const updateData = await this.buildLicenseData(updateLicenseDto);

    const [updatedLicense] = await this.databaseService.db
      .update(taxiLicenses)
      .set(updateData)
      .where(eq(taxiLicenses.id, id))
      .returning();

    return updatedLicense;
  }

  async remove(id: string): Promise<void> {
    await this.findOne(id);

    await this.databaseService.db
      .delete(taxiLicenses)
      .where(eq(taxiLicenses.id, id));
  }

  private async buildLicenseData(
    licenseDto: CreateLicenseDto | UpdateLicenseDto,
  ): Promise<Partial<NewTaxiLicense>> {
    const data: Partial<NewTaxiLicense> = {};

    if (licenseDto.cityCode !== undefined) {
      data.cityId = await this.findCityIdByCode(licenseDto.cityCode);
    }

    if (licenseDto.email !== undefined) {
      data.email = licenseDto.email;
    }

    if (licenseDto.phone !== undefined) {
      data.phone = licenseDto.phone;
    }

    if (licenseDto.facebook !== undefined) {
      data.facebook = licenseDto.facebook;
    }

    if (licenseDto.instagram !== undefined) {
      data.instagram = licenseDto.instagram;
    }

    if (licenseDto.telegram !== undefined) {
      data.telegram = licenseDto.telegram;
    }

    if (licenseDto.x !== undefined) {
      data.x = licenseDto.x;
    }

    if (licenseDto.status !== undefined) {
      data.status = this.mapStatus(licenseDto.status);
    }

    if (licenseDto.issueDate !== undefined) {
      data.issueDate = licenseDto.issueDate;
    }

    if (licenseDto.price !== undefined) {
      data.price = licenseDto.price.toString();
    }

    if (licenseDto.description !== undefined) {
      data.description = licenseDto.description;
    }

    return data;
  }

  private async findCityIdByCode(cityCode: string): Promise<number> {
    const [city] = await this.databaseService.db
      .select({ id: cities.id })
      .from(cities)
      .where(eq(cities.code, cityCode))
      .limit(1);

    if (!city) {
      throw new NotFoundException(`City with code ${cityCode} not found`);
    }

    return city.id;
  }

  private mapStatus(status: LicenseStatus): NewTaxiLicense['status'] {
    switch (status) {
      case LicenseStatus.ACTIVE:
        return 'active';
      case LicenseStatus.SUSPENDED:
        return 'suspended';
      case LicenseStatus.TRANSFERRING:
        return 'transferring';
    }
  }
}
