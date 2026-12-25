import { ValidationPipe } from '@nestjs/common';
import sharp from 'sharp';
import { DatabaseService } from '../database/database.service';
import { taxiBases } from '../database/schema';
import { CreateLicenseDto } from './dto/create-license.dto';
import { UpdateLicenseDto } from './dto/update-license.dto';
import { ListLicensesQueryDto } from './dto/list-licenses-query.dto';
import {
  LicensesService,
  MAX_PHOTO_BYTES,
  MAX_LICENSES_PER_USER,
} from './licenses.service';

describe('License input validation', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const create = (value: object) =>
    pipe.transform(value, { type: 'body', metatype: CreateLicenseDto });
  const update = (value: object) =>
    pipe.transform(value, { type: 'body', metatype: UpdateLicenseDto });

  it('allows vehicles and optional fields to be absent', async () => {
    await expect(
      create({
        taxiBaseCode: 'athens',
        status: 'active',
        email: 'test@example.com',
      }),
    ).resolves.toMatchObject({ taxiBaseCode: 'athens' });
  });

  it('allows clearing optional fields and keeps zero mileage/price', async () => {
    await expect(
      update({
        issueDate: null,
        description: '',
        price: 0,
        vehicles: [{ plate: null, mileage: 0 }],
      }),
    ).resolves.toMatchObject({
      issueDate: null,
      description: null,
      price: 0,
      vehicles: [{ plate: null, mileage: 0 }],
    });
  });

  it.each([
    { cityCode: 'legacy-city' },
    { cityId: 1 },
    { taxiBaseId: 1 },
    { taxiBaseCode: null },
    { status: null },
    { vehicles: null },
    { status: 'suspended' },
    { status: 'transferring' },
    { status: 'unknown' },
    { vehicles: [{ mileage: -1 }] },
    { vehicles: [{ mileage: 1.5 }] },
    { vehicles: [{ id: null }] },
    { vehicles: Array.from({ length: 11 }, () => ({})) },
    { price: 1.001 },
    { price: 100000000 },
  ])('rejects invalid patch %j', async (payload) => {
    await expect(update(payload)).rejects.toThrow();
  });

  it.each(['active', 'inactive'])(
    'accepts %s on create and update',
    async (status) => {
      await expect(
        create({ taxiBaseCode: 'athens', status, email: 'test@example.com' }),
      ).resolves.toMatchObject({ status });
      await expect(update({ status })).resolves.toMatchObject({ status });
    },
  );

  it.each(['suspended', 'transferring', 'unknown'])(
    'rejects %s on create',
    async (status) => {
      await expect(
        create({ taxiBaseCode: 'athens', status, email: 'test@example.com' }),
      ).rejects.toThrow();
    },
  );

  it('rejects mass assignment of ownership and nested image paths', async () => {
    await expect(update({ ownerUserId: 'someone-else' })).rejects.toThrow();
    await expect(
      update({ vehicles: [{ photoUrl: 'file:///etc/passwd' }] }),
    ).rejects.toThrow();
  });
});

describe('License filter validation', () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const query = (value: object) =>
    pipe.transform(value, { type: 'query', metatype: ListLicensesQueryDto });

  it('accepts and converts supported filters', async () => {
    await expect(
      query({
        taxiBase: 'ATH',
        status: 'active',
        minPrice: '100',
        maxPrice: '250.50',
      }),
    ).resolves.toMatchObject({
      taxiBase: 'ATH',
      status: 'active',
      minPrice: 100,
      maxPrice: 250.5,
    });
  });

  it.each([
    { city: 'legacy-city' },
    { taxiBase: '../ATH' },
    { status: 'unknown' },
    { minPrice: '-1' },
    { maxPrice: '100000000' },
    { minPrice: '1.001' },
  ])('rejects invalid filters %j', async (payload) => {
    await expect(query(payload)).rejects.toThrow();
  });

  it('rejects a reversed price range before querying the database', async () => {
    const transaction = jest.fn();
    const service = new LicensesService({
      db: { transaction },
    } as unknown as DatabaseService);
    await expect(
      service.findAll({ page: 1, limit: 12, minPrice: 200, maxPrice: 100 }),
    ).rejects.toThrow('Minimum price cannot be greater');
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('Vehicle photo processing', () => {
  const service = new LicensesService({} as DatabaseService);

  it('bounds concurrent decoding and releases capacity after completion', async () => {
    const source = await sharp({
      create: { width: 10, height: 10, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    const first = service.preparePhoto(source);
    const second = service.preparePhoto(source);
    await expect(service.preparePhoto(source)).rejects.toThrow('busy');
    await Promise.all([first, second]);
    await expect(service.preparePhoto(source)).resolves.toBeInstanceOf(Buffer);
  });

  it('releases decoding capacity after malformed uploads', async () => {
    for (let i = 0; i < 3; i++) {
      await expect(
        service.preparePhoto(Buffer.from('invalid')),
      ).rejects.toThrow('Photo must');
    }
  });

  it('blocks SVG in the native loader before metadata can be read', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>',
    );
    await expect(sharp(svg).metadata()).rejects.toThrow();
    await expect(service.preparePhoto(svg)).rejects.toThrow(
      'Photo must be a valid, non-animated JPEG, PNG or WebP',
    );
  });

  it.each(['jpeg', 'png', 'webp'] as const)(
    'continues to accept %s photos with SVG loading disabled',
    async (format) => {
      const source = await sharp({
        create: { width: 10, height: 10, channels: 3, background: 'blue' },
      })
        .toFormat(format)
        .toBuffer();
      const result = await service.preparePhoto(source);
      await expect(sharp(result).metadata()).resolves.toMatchObject({
        format: 'webp',
        width: 10,
        height: 10,
      });
    },
  );

  it('decodes real images, bounds dimensions and strips metadata', async () => {
    const source = await sharp({
      create: { width: 2000, height: 1000, channels: 3, background: 'blue' },
    })
      .withMetadata()
      .jpeg()
      .toBuffer();
    const result = await service.preparePhoto(source);
    const metadata = await sharp(result).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.width).toBe(1600);
    expect(metadata.height).toBe(800);
    expect(metadata.exif).toBeUndefined();
  });

  it.each([
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    Buffer.from('not an image'),
    Buffer.alloc(0),
    Buffer.alloc(MAX_PHOTO_BYTES + 1),
  ])('rejects invalid, empty and oversized files', async (input) => {
    await expect(service.preparePhoto(input)).rejects.toThrow();
  });
});

describe('License storage quota', () => {
  it('locks the account and refuses creation at the quota before inserting anything', async () => {
    const execute = jest.fn().mockResolvedValue(undefined);
    const where = jest
      .fn()
      .mockResolvedValue([{ total: MAX_LICENSES_PER_USER }]);
    const insert = jest.fn();
    const tx = { execute, select: () => ({ from: () => ({ where }) }), insert };
    const service = new LicensesService({
      db: { transaction: (run: (connection: typeof tx) => unknown) => run(tx) },
    } as unknown as DatabaseService);
    await expect(
      service.create(
        { taxiBaseCode: 'ATH', status: 'active', email: 'test@example.test' },
        'owner',
      ),
    ).rejects.toThrow('at most');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.invocationCallOrder[0]).toBeLessThan(
      where.mock.invocationCallOrder[0],
    );
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('Taxi base resolution', () => {
  it('rejects unknown taxi base codes without inserting a license', async () => {
    const from = jest
      .fn()
      .mockReturnValue({ where: () => ({ limit: () => Promise.resolve([]) }) });
    const insert = jest.fn();
    const tx = {
      execute: jest.fn(),
      select: jest
        .fn()
        .mockReturnValueOnce({
          from: () => ({ where: () => Promise.resolve([{ total: 0 }]) }),
        })
        .mockReturnValue({ from }),
      insert,
    };
    const service = new LicensesService({
      db: { transaction: (run: (connection: typeof tx) => unknown) => run(tx) },
    } as unknown as DatabaseService);
    await expect(
      service.create(
        {
          taxiBaseCode: 'missing-base',
          status: 'active',
          email: 'test@example.test',
        },
        'owner',
      ),
    ).rejects.toThrow('Select a valid taxi base');
    expect(from).toHaveBeenCalledWith(taxiBases);
    expect(insert).not.toHaveBeenCalled();
  });
});
