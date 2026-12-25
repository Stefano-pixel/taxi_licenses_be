import type { LicenseStatus } from './dto/create-license.dto';

export type LicenseResponse = {
  id: string;
  ownerUserId: string | null;
  taxiBaseId: number;
  taxiBaseCode: string;
  taxiBase: string;
  email: string | null;
  phone: string | null;
  facebook: string | null;
  instagram: string | null;
  telegram: string | null;
  x: string | null;
  status: LicenseStatus;
  issueDate: string | null;
  price: number | null;
  priceIncludesTax: boolean | null;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
  vehicles: {
    id: string;
    plate: string | null;
    brand: string | null;
    price: number | null;
    priceIncludesTax: boolean | null;
    mileage: number | null;
    photoUrl: string | null;
    photos: { slot: number; photoUrl: string }[];
  }[];
};
