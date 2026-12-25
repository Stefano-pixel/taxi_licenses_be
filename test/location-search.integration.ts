import 'reflect-metadata';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DatabaseService } from '../src/database/database.service';
import { ensureReferenceData } from '../src/database/reference-data';
import * as schema from '../src/database/schema';
import { LocationsService } from '../src/taxi-bases/locations.service';
import { LocationsController } from '../src/taxi-bases/locations.controller';
import { LicensesController } from '../src/licenses/licenses.controller';
import { LicensesService } from '../src/licenses/licenses.service';
import { AuthService } from '../src/auth/auth.service';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { TaxiBasesController } from '../src/taxi-bases/taxi-bases.controller';
import { TaxiBasesService } from '../src/taxi-bases/taxi-bases.service';
import { testLocationBrowser } from '../scripts/test-location-browser.cjs';

describe('Location search on isolated national PostgreSQL data', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let locations: LocationsService;
  const get = async <T = Awaited<ReturnType<LicensesService['findAll']>>>(
    url: string,
  ): Promise<T> => {
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(200);
    return response.json<T>();
  };
  beforeAll(async () => {
    const url = new URL(process.env.TEST_DATABASE_URL ?? 'http://invalid');
    if (
      url.hostname !== '127.0.0.1' ||
      url.port !== '55456' ||
      url.pathname !== '/taxiagora_location_test'
    )
      throw new Error(
        'Use scripts/test-location-search.cjs with its isolated database',
      );
    pool = new Pool({ connectionString: url.toString() });
    await pool.query(
      readFileSync(join(__dirname, '../database-schema.sql'), 'utf8'),
    );
    await ensureReferenceData(
      pool,
      join(__dirname, '../data/reference-data'),
      'test',
    );
    await pool.query(
      "INSERT INTO taxi_licenses(taxi_base_id,status,phone,price) SELECT id,'active','12345678',CASE WHEN id%3=0 THEN NULL ELSE id*100 END FROM taxi_bases",
    );
    const module = await Test.createTestingModule({
      controllers: [
        LocationsController,
        LicensesController,
        TaxiBasesController,
      ],
      providers: [
        LocationsService,
        TaxiBasesService,
        LicensesService,
        {
          provide: DatabaseService,
          useValue: { db: drizzle(pool, { schema }) },
        },
        { provide: AuthService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    locations = app.get(LocationsService);
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });
  it('finds and resolves Perni from Greek or Latin and returns localized listing names', async () => {
    for (const q of ['ΠΕΡΝΗ', 'Πέρνη', 'Perni']) {
      const result = await get<Awaited<ReturnType<LocationsService['search']>>>(
        `/locations/search?${new URLSearchParams({ q, lang: 'el' })}`,
      );
      expect(
        result.some((r: { id: string }) => r.id === 'seat:taxi-base-0526'),
      ).toBe(true);
      expect(result.map((r) => r.id)).not.toContain('community:05020110');
      expect(result.map((r) => r.id)).not.toContain('settlement:0502011001');
    }
    const resolved = await get<
      Awaited<ReturnType<LocationsService['resolve']>>
    >('/locations/settlement:0502011001?lang=el');
    expect(resolved.seats).toEqual([{ code: 'taxi-base-0526', name: 'Πέρνη' }]);
    const result = await get(
      '/licenses?location=settlement:0502011001&lang=el',
    );
    expect(result.total).toBe(1);
    expect(result.items[0].taxiBase).toBe('Πέρνη');
    const detail = await get<Awaited<ReturnType<LicensesService['findOne']>>>(
      `/licenses/${result.items[0].id}?lang=en`,
    );
    expect(detail.taxiBase).toBe('Perni');
  });
  it('matches discovery seat counts to SQL listing filters for every region', async () => {
    const areas = await locations.areas(undefined, 'en');
    expect(areas).toHaveLength(13);
    for (const area of areas) {
      const resolved = await locations.resolve(area.id, 'en');
      const listings = await get(
        `/licenses?${new URLSearchParams({ location: area.id, limit: '100' })}`,
      );
      expect(listings.total).toBe(resolved.seats.length);
      expect(
        new Set(listings.items.map((r: { id: string }) => r.id)).size,
      ).toBe(listings.items.length);
    }
  });
  it('keeps Athens unified across all seven units', async () => {
    for (const unit of ['45', '46', '47', '48', '49', '50', '51']) {
      const result = await get(`/licenses?location=regional_unit:${unit}`);
      expect(result.total).toBe(1);
      expect(result.items[0].taxiBaseCode).toBe('taxi-base-45001');
    }
  });
  it('resolves split communities by exact settlement and leaves Dramesi unassigned', async () => {
    const first = await locations.resolve('settlement:1901030201', 'en');
    const second = await locations.resolve('settlement:1901030202', 'en');
    expect(first.seats).not.toEqual(second.seats);
    for (const place of [first, second]) {
      const result = await get(`/licenses?location=${place.id}`);
      expect(
        result.items
          .map((r: { taxiBaseCode: string }) => r.taxiBaseCode)
          .sort(),
      ).toEqual(place.seats.map((s) => s.code).sort());
    }
    expect(await locations.resolve('community:20010303', 'en')).toMatchObject({
      status: 'unresolved',
      seats: [],
    });
    expect((await get('/licenses?location=community:20010303')).total).toBe(0);
  });
  it('returns explicit territory levels and supports price sorting/pagination', async () => {
    const territories = await get<
      Awaited<ReturnType<LocationsService['territories']>>
    >('/locations/seats/taxi-base-0526/territories?lang=el');
    expect(territories.communities[0]).toMatchObject({
      wholeCommunity: true,
      settlements: [{ id: 'settlement:0502011001' }],
    });
    const first = await get('/licenses?sort=price_asc&limit=5&minPrice=100');
    const second = await get(
      '/licenses?sort=price_asc&limit=5&minPrice=100&page=2',
    );
    expect(
      first.items.every((r: { price: number | null }) => r.price !== null),
    ).toBe(true);
    expect(first.items[4].price).toBeLessThanOrEqual(second.items[0].price);
    expect(
      new Set(
        [...first.items, ...second.items].map((r: { id: string }) => r.id),
      ).size,
    ).toBe(10);
    const last = await get('/licenses?sort=price_desc&limit=1&page=3180');
    expect(last.items[0].price).toBeNull();
  });
  it('rejects malformed or contradictory filters rather than broadening silently', async () => {
    for (const url of [
      '/licenses?location=garbage',
      '/licenses?location=region:11&taxiBase=taxi-base-0526',
      '/licenses?sort=invalid',
      '/locations/search?q[]=x',
      '/locations/areas?parent=community:05020110',
    ])
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/locations/settlement:0000000000',
        })
      ).statusCode,
    ).toBe(404);
  });
  it('supports the actual frontend in headless Chrome on desktop and mobile', async () => {
    const directory = resolve(
      process.env.LOCATION_FRONTEND_DIST ??
        join(__dirname, '../../taxi_licenses_fe/dist'),
    );
    const submittedLicenses: unknown[] = [];
    const server = createServer((request, response) => {
      const url = new URL(request.url!, 'http://127.0.0.1');
      if (url.pathname === '/api/auth/me') {
        // Browser-only session fixture; no real authentication or project DB.
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify({
            user: {
              id: '00000000-0000-4000-8000-000000000001',
              email: 'browser@example.test',
              firstName: 'Browser',
              lastName: 'Test',
            },
            csrfToken: 'browser-test-token',
          }),
        );
        return;
      }
      if (url.pathname === '/__test/license-submissions') {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(submittedLicenses));
        return;
      }
      if (url.pathname === '/api/licenses' && request.method === 'POST') {
        let body = '';
        request.on('data', (chunk: Buffer) => {
          body += chunk.toString();
        });
        request.on('end', () => {
          submittedLicenses.push(JSON.parse(body) as unknown);
          response.writeHead(400, { 'Content-Type': 'application/json' });
          response.end(
            '{"message":"Browser test: payload captured without saving"}',
          );
        });
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        void app
          .inject({ method: 'GET', url: url.pathname.slice(4) + url.search })
          .then((reply) => {
            response.writeHead(reply.statusCode, {
              'Content-Type': 'application/json',
            });
            response.end(reply.body);
          });
        return;
      }
      const candidate = resolve(directory, '.' + url.pathname);
      const filename =
        extname(candidate) && existsSync(candidate)
          ? candidate
          : join(directory, 'index.html');
      if (!filename.startsWith(directory + sep)) {
        response.writeHead(404);
        response.end();
        return;
      }
      try {
        response.writeHead(200, {
          'Content-Type':
            extname(filename) === '.js'
              ? 'text/javascript'
              : extname(filename) === '.svg'
                ? 'image/svg+xml'
                : extname(filename) === '.png'
                  ? 'image/png'
                  : extname(filename) === '.css'
                    ? 'text/css'
                    : 'text/html',
        });
        response.end(readFileSync(filename));
      } catch {
        response.writeHead(404);
        response.end();
      }
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('No test port');
      const checks = await testLocationBrowser(
        `http://127.0.0.1:${address.port}`,
      );
      expect(checks.length).toBeGreaterThanOrEqual(7);
    } finally {
      await new Promise<void>((done, reject) =>
        server.close((error) => (error ? reject(error) : done())),
      );
    }
  });
});
