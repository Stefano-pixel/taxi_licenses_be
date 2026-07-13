import {
  IsEmail,
  IsNotEmpty,
  IsPhoneNumber,
  IsDateString,
  IsOptional,
  IsEnum,
  IsNumber,
  Min,
  MaxLength,
  IsString,
} from 'class-validator';

export enum LicenseStatus {
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
  TRANSFERRING = 'TRANSFERRING',
}

export class CreateLicenseDto {
  @IsEmail()
  @IsOptional()
  email: string;

  @IsPhoneNumber()
  @IsOptional()
  phone: string;

  @IsString()
  @IsOptional()
  facebook: string;

  @IsString()
  @IsOptional()
  instagram: string;

  @IsString()
  @IsOptional()
  telegram: string;

  @IsString()
  @IsOptional()
  x: string;

  @IsString()
  @IsNotEmpty()
  cityCode: string;

  @IsOptional()
  @IsDateString()
  issueDate: string;

  @IsEnum(LicenseStatus)
  @IsNotEmpty()
  status: LicenseStatus;

  @IsString()
  @IsOptional()
  @MaxLength(5000)
  description: string;

  @IsNumber()
  @IsOptional()
  @Min(0)
  price: number;
}
