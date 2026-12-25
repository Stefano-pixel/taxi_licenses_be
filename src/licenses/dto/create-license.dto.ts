import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export const LICENSE_STATUSES = ['active', 'inactive'] as const;
export type LicenseStatus = (typeof LICENSE_STATUSES)[number];
export const optionalText = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class VehicleDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsUUID()
  id?: string;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  plate?: string | null;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  brand?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  price?: number | null;

  @IsOptional()
  @IsBoolean()
  priceIncludesTax?: boolean | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  mileage?: number | null;
}

export class CreateLicenseDto {
  @Transform(optionalText)
  @IsOptional()
  @IsEmail()
  @MaxLength(320)
  email?: string | null;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9][0-9\s().-]{4,28}[0-9]$/, {
    message: 'phone must contain 6–30 characters with a valid phone format',
  })
  @MaxLength(30)
  phone?: string | null;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  facebook?: string | null;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  instagram?: string | null;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  telegram?: string | null;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  x?: string | null;

  @Transform(optionalText)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  taxiBaseCode!: string;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  issueDate?: string | null;

  @IsIn(LICENSE_STATUSES)
  status!: LicenseStatus;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(99999999.99)
  price?: number | null;

  @IsOptional()
  @IsBoolean()
  priceIncludesTax?: boolean | null;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(1)
  @ValidateNested({ each: true })
  @Type(() => VehicleDto)
  vehicles?: VehicleDto[];
}
