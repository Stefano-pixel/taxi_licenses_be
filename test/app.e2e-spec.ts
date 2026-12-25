import {
  ForbiddenException,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import sharp from 'sharp';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { AccountDeletionService } from '../src/auth/account-deletion.service';
import type { AuthSession } from '../src/auth/auth.types';
import { BffAuthGuard } from '../src/auth/guards/bff-auth.guard';
import { SessionCrypto } from '../src/auth/session-crypto';
import { TaxiBasesController } from '../src/taxi-bases/taxi-bases.controller';
import { TaxiBasesService } from '../src/taxi-bases/taxi-bases.service';
import { DatabaseService } from '../src/database/database.service';
import { LicensesController } from '../src/licenses/licenses.controller';
import { LicensesService } from '../src/licenses/licenses.service';
import {
  configureApp,
  createHttpAdapter,
  MAX_IMAGE_BODY_BYTES,
  MAX_JSON_BODY_BYTES,
} from '../src/main';
import { UsersService } from '../src/users/users.service';

const FRONTEND_ORIGIN = 'http://localhost:5173';
const USER_ID = '45534ff7-3181-4463-8062-c3cc22bbc112';
const LICENSE_ID = 'b9c3640d-65f1-44d8-9099-8beb7ebbf4d0';
const VEHICLE_ID = '6d4bbcc8-7073-4788-9a71-f7ec1ae61c84';
const SESSION_SECRET = 's'.repeat(43);
const PHOTO_PATH = `/licenses/${LICENSE_ID}/vehicles/${VEHICLE_ID}/photo`;
const session: AuthSession = {
  id: 'd77ba925-4342-482b-9976-a5aee011783b',
  user: {
    id: USER_ID,
    email: 'owner@example.com',
    firstName: 'Taxi',
    lastName: 'Owner',
    keycloakSubject: 'provider-subject',
  },
  csrfToken: 'test-csrf-token',
};
const mutationHeaders = {
  origin: FRONTEND_ORIGIN,
  cookie: `taxi_session=${SESSION_SECRET}`,
  'x-csrf-token': session.csrfToken,
};
const minimalLicense = {
  taxiBaseCode: 'ATH',
  status: 'active',
  email: 'owner@example.com',
};

describe('Fastify HTTP contract', () => {
  let app: NestFastifyApplication;
  let http: FastifyInstance;
  let authenticate: jest.SpyInstance;
  let completeLogin: jest.SpyInstance;
  let png: Buffer;
  // Real controllers, validation, BFF guard, origin/CSRF checks and image
  // decoder; PostgreSQL persistence is covered by the separate test:db suite.
  const licenses = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    putPhoto: jest.fn(),
    getPhoto: jest.fn(),
    removePhoto: jest.fn(),
  };
  const taxiBases = { findAll: jest.fn() };
  const photoProcessor = new LicensesService({} as DatabaseService);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      controllers: [AuthController, LicensesController, TaxiBasesController],
      providers: [
        AuthService,
        SessionCrypto,
        BffAuthGuard,
        {
          provide: AccountDeletionService,
          useValue: { available: true, request: jest.fn() },
        },
        {
          provide: ConfigService,
          useValue: new ConfigService({
            auth: {
              frontendOrigin: FRONTEND_ORIGIN,
              session: {
                encryptionKey: Buffer.alloc(32, 7).toString('base64'),
                ttlSeconds: 3600,
              },
              cookies: {
                sessionCookieName: 'taxi_session',
                oidcCookieName: 'taxi_oidc',
                sameSite: 'lax',
                secure: false,
                path: '/',
              },
              keycloak: {
                keycloakBaseUrl: 'http://localhost:8080',
                realm: 'taxi-licenses',
                clientId: 'taxi-licenses-bff',
                clientSecret: 'test-client-secret',
                redirectUri: 'http://localhost:3000/auth/oidc/redirect',
              },
            },
          }),
        },
        { provide: UsersService, useValue: {} },
        { provide: DatabaseService, useValue: {} },
        { provide: LicensesService, useValue: licenses },
        { provide: TaxiBasesService, useValue: taxiBases },
      ],
    }).compile();
    const auth = moduleFixture.get(AuthService);
    authenticate = jest.spyOn(auth, 'authenticate');
    completeLogin = jest.spyOn(auth, 'completeLogin');
    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      createHttpAdapter(),
      { logger: false },
    );
    await configureApp(app);
    await app.init();
    http = app.getHttpAdapter().getInstance();
    await http.ready();
    // Above the JSON cap: catches accidental application-wide upload limits.
    png = await sharp(randomBytes(400 * 400 * 3), {
      raw: { width: 400, height: 400, channels: 3 },
    })
      .png()
      .toBuffer();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    authenticate.mockImplementation((request: FastifyRequest) => {
      if (request.cookies.taxi_session !== SESSION_SECRET)
        return Promise.reject(new UnauthorizedException());
      return Promise.resolve(session);
    });
    completeLogin.mockResolvedValue(undefined);
    licenses.findAll.mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      limit: 12,
    });
    licenses.findOne.mockResolvedValue({ id: LICENSE_ID, vehicles: [] });
    licenses.create.mockResolvedValue({ id: LICENSE_ID });
    licenses.update.mockResolvedValue({ id: LICENSE_ID });
    licenses.putPhoto.mockImplementation(
      async (
        _licenseId: string,
        _vehicleId: string,
        _userId: string,
        body: unknown,
      ) => {
        await photoProcessor.preparePhoto(body);
        return { photoUrl: `${PHOTO_PATH}?v=photo-hash` };
      },
    );
    licenses.getPhoto.mockResolvedValue({
      data: Buffer.from('photo'),
      hash: 'photo-hash',
    });
    taxiBases.findAll.mockResolvedValue([{ code: 'ATH', name: 'Athens' }]);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('serves public listings, details and taxiBases without a session', async () => {
    const responses = await Promise.all([
      http.inject({ method: 'GET', url: '/licenses?page=2&limit=5' }),
      http.inject({ method: 'GET', url: `/licenses/${LICENSE_ID}` }),
      http.inject({ method: 'GET', url: '/taxi-bases?lang=el' }),
    ]);
    expect(responses.map((response) => response.statusCode)).toEqual([
      200, 200, 200,
    ]);
    expect(licenses.findAll).toHaveBeenCalledWith(
      { page: 2, limit: 5 },
      undefined,
    );
    expect(taxiBases.findAll).toHaveBeenCalledWith('el', {
      region_elstat_code: undefined,
      regional_unit_elstat_code: undefined,
      municipal_community_elstat_code: undefined,
    });
    expect(authenticate).not.toHaveBeenCalled();
    expect(responses[0].headers['x-content-type-options']).toBe('nosniff');
  });

  it('passes geographic taxi base filters to the service', async () => {
    const response = await http.inject({
      method: 'GET',
      url: '/taxi-bases?lang=en&region_elstat_code=51&regional_unit_elstat_code=45&municipal_community_elstat_code=45010000',
    });

    expect(response.statusCode).toBe(200);
    expect(taxiBases.findAll).toHaveBeenCalledWith('en', {
      region_elstat_code: '51',
      regional_unit_elstat_code: '45',
      municipal_community_elstat_code: '45010000',
    });
    expect(authenticate).not.toHaveBeenCalled();
  });

  it.each([
    '/licenses?page=0',
    '/licenses?limit=101',
    '/licenses?mine=yes',
    '/licenses?ownerUserId=other',
    '/taxi-bases?lang=it',
    '/licenses/not-a-uuid',
  ])('rejects invalid query or identifier: %s', async (url) => {
    expect((await http.inject({ method: 'GET', url })).statusCode).toBe(400);
  });

  it('requires a session for my listings and scopes them to its owner', async () => {
    expect(
      (await http.inject({ method: 'GET', url: '/licenses?mine=true' }))
        .statusCode,
    ).toBe(401);
    const response = await http.inject({
      method: 'GET',
      url: '/licenses?mine=true',
      headers: mutationHeaders,
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(licenses.findAll).toHaveBeenCalledWith(
      { page: 1, limit: 12, mine: 'true' },
      USER_ID,
    );
  });

  it.each([
    ['POST', '/licenses'],
    ['PATCH', `/licenses/${LICENSE_ID}`],
    ['DELETE', `/licenses/${LICENSE_ID}`],
    ['PUT', PHOTO_PATH],
    ['DELETE', PHOTO_PATH],
  ] as const)('protects %s %s without a session', async (method, url) => {
    expect(
      (await http.inject({ method, url, headers: { origin: FRONTEND_ORIGIN } }))
        .statusCode,
    ).toBe(401);
  });

  it.each([
    { ...mutationHeaders, origin: 'https://other.example' },
    { cookie: mutationHeaders.cookie, 'x-csrf-token': session.csrfToken },
    { origin: FRONTEND_ORIGIN, cookie: mutationHeaders.cookie },
    { ...mutationHeaders, 'x-csrf-token': 'wrong-token' },
  ])(
    'rejects mutation with an invalid origin or CSRF token',
    async (headers) => {
      const response = await http.inject({
        method: 'POST',
        url: '/licenses',
        headers,
        payload: minimalLicense,
      });
      expect(response.statusCode).toBe(403);
      expect(licenses.create).not.toHaveBeenCalled();
    },
  );

  it('creates a license with optional fields omitted and uses the session owner', async () => {
    const response = await http.inject({
      method: 'POST',
      url: '/licenses',
      headers: mutationHeaders,
      payload: minimalLicense,
    });
    expect(response.statusCode).toBe(201);
    expect(licenses.create).toHaveBeenCalledWith(minimalLicense, USER_ID);
  });

  it('accepts optional vehicles, zero mileage and clearing nullable fields', async () => {
    const payload = {
      description: null,
      price: null,
      issueDate: null,
      vehicles: [
        {
          id: VEHICLE_ID,
          plate: '  ABC 123  ',
          brand: '  Toyota  ',
          price: 12500.5,
          mileage: 0,
        },
      ],
    };
    const response = await http.inject({
      method: 'PATCH',
      url: `/licenses/${LICENSE_ID}`,
      headers: mutationHeaders,
      payload,
    });
    expect(response.statusCode).toBe(200);
    expect(licenses.update).toHaveBeenCalledWith(
      LICENSE_ID,
      {
        ...payload,
        vehicles: [
          {
            id: VEHICLE_ID,
            plate: 'ABC 123',
            brand: 'Toyota',
            price: 12500.5,
            mileage: 0,
          },
        ],
      },
      USER_ID,
    );
  });

  it('allows removing the associated vehicle', async () => {
    const response = await http.inject({
      method: 'PATCH',
      url: '/licenses/' + LICENSE_ID,
      headers: mutationHeaders,
      payload: { vehicles: [] },
    });
    expect(response.statusCode).toBe(200);
    expect(licenses.update).toHaveBeenCalledWith(
      LICENSE_ID,
      { vehicles: [] },
      USER_ID,
    );
  });

  it.each([true, false, null])(
    'accepts independent tax choices: %s',
    async (included) => {
      const payload = {
        price: 50000,
        priceIncludesTax: included,
        vehicles: [
          {
            price: 15000,
            priceIncludesTax: included === null ? null : !included,
          },
        ],
      };
      const response = await http.inject({
        method: 'POST',
        url: '/licenses',
        headers: mutationHeaders,
        payload: { ...minimalLicense, ...payload },
      });
      expect(response.statusCode).toBe(201);
      expect(licenses.create).toHaveBeenCalledWith(
        { ...minimalLicense, ...payload },
        USER_ID,
      );
    },
  );

  it.each([
    { priceIncludesTax: 'false' },
    { priceIncludesTax: 1 },
    { vehicles: [{ priceIncludesTax: 'true' }] },
    { ownerUserId: USER_ID },
    { taxiBaseId: USER_ID },
    { price: -1 },
    { price: 1.001 },
    { status: null },
    { taxiBaseCode: null },
    { vehicles: null },
    { vehicles: [{ mileage: -1 }] },
    { vehicles: [{ mileage: 1.5 }] },
    { vehicles: [{ mileage: '100' }] },
    { vehicles: [{ plate: 'A'.repeat(21) }] },
    { vehicles: [{ brand: 'A'.repeat(101) }] },
    { vehicles: [{ brand: 123 }] },
    { vehicles: [{ price: -1 }] },
    { vehicles: [{ price: 1.001 }] },
    { vehicles: [{ price: 100000000 }] },
    { vehicles: [{ price: '100' }] },
    { vehicles: [{ photoUrl: 'https://other.example/photo' }] },
    { vehicles: Array.from({ length: 2 }, () => ({})) },
  ])('rejects invalid updates and mass assignment: %j', async (payload) => {
    const response = await http.inject({
      method: 'PATCH',
      url: `/licenses/${LICENSE_ID}`,
      headers: mutationHeaders,
      payload,
    });
    expect(response.statusCode).toBe(400);
    expect(licenses.update).not.toHaveBeenCalled();
  });

  it('preserves ownership errors as HTTP 403', async () => {
    licenses.update.mockRejectedValueOnce(
      new ForbiddenException('You can only modify your own licenses'),
    );
    const response = await http.inject({
      method: 'PATCH',
      url: `/licenses/${LICENSE_ID}`,
      headers: mutationHeaders,
      payload: { description: 'Updated' },
    });
    expect(response.statusCode).toBe(403);
  });

  it.each(['-1', '10', '1.5', 'abc'])(
    'rejects invalid photo slot %s',
    async (slot) => {
      for (const method of ['GET', 'PUT', 'DELETE'] as const) {
        const response = await http.inject({
          method,
          url: PHOTO_PATH + '?slot=' + slot,
          headers: mutationHeaders,
        });
        expect(response.statusCode).toBe(400);
      }
    },
  );

  it('reads and removes the requested photo slot', async () => {
    const response = await http.inject({
      method: 'GET',
      url: PHOTO_PATH + '?slot=4&v=hash',
    });
    expect(response.statusCode).toBe(200);
    expect(licenses.getPhoto).toHaveBeenCalledWith(LICENSE_ID, VEHICLE_ID, 4);
    const removed = await http.inject({
      method: 'DELETE',
      url: PHOTO_PATH + '?slot=4',
      headers: mutationHeaders,
    });
    expect(removed.statusCode).toBe(204);
    expect(licenses.removePhoto).toHaveBeenCalledWith(
      LICENSE_ID,
      VEHICLE_ID,
      USER_ID,
      4,
    );
  });

  it('deletes licenses and photos with empty 204 responses', async () => {
    const responses = await Promise.all([
      http.inject({
        method: 'DELETE',
        url: `/licenses/${LICENSE_ID}`,
        headers: mutationHeaders,
      }),
      http.inject({
        method: 'DELETE',
        url: PHOTO_PATH,
        headers: mutationHeaders,
      }),
    ]);
    expect(responses.map((response) => response.statusCode)).toEqual([
      204, 204,
    ]);
    expect(responses.map((response) => response.body)).toEqual(['', '']);
    expect(licenses.remove).toHaveBeenCalledWith(LICENSE_ID, USER_ID);
    expect(licenses.removePhoto).toHaveBeenCalledWith(
      LICENSE_ID,
      VEHICLE_ID,
      USER_ID,
    );
  });

  it('accepts raw image bytes above the smaller JSON limit', async () => {
    expect(png.length).toBeGreaterThan(MAX_JSON_BODY_BYTES);
    const response = await http.inject({
      method: 'PUT',
      url: PHOTO_PATH,
      headers: { ...mutationHeaders, 'content-type': 'image/png' },
      payload: png,
    });
    expect(response.statusCode).toBe(200);
    expect(licenses.putPhoto).toHaveBeenCalledWith(
      LICENSE_ID,
      VEHICLE_ID,
      USER_ID,
      png,
    );
  });

  it('rejects images over 5 MiB before invoking the service', async () => {
    const response = await http.inject({
      method: 'PUT',
      url: PHOTO_PATH,
      headers: { ...mutationHeaders, 'content-type': 'image/png' },
      payload: Buffer.alloc(MAX_IMAGE_BODY_BYTES + 1),
    });
    expect(response.statusCode).toBe(413);
    expect(licenses.putPhoto).not.toHaveBeenCalled();
  });

  it('keeps JSON request bodies capped at 256 KiB', async () => {
    const response = await http.inject({
      method: 'POST',
      url: '/licenses',
      headers: mutationHeaders,
      payload: {
        ...minimalLicense,
        description: 'x'.repeat(MAX_JSON_BODY_BYTES),
      },
    });
    expect(response.statusCode).toBe(413);
    expect(licenses.create).not.toHaveBeenCalled();
  });

  it.each(['image/gif', 'image/svg+xml', 'application/octet-stream'])(
    'rejects unsupported photo MIME %s',
    async (contentType) => {
      const response = await http.inject({
        method: 'PUT',
        url: PHOTO_PATH,
        headers: { ...mutationHeaders, 'content-type': contentType },
        payload: png,
      });
      expect(response.statusCode).toBe(415);
      expect(licenses.putPhoto).not.toHaveBeenCalled();
    },
  );

  it.each(['image/jpeg', 'image/png', 'image/webp'])(
    'rejects SVG disguised as %s',
    async (contentType) => {
      const response = await http.inject({
        method: 'PUT',
        url: PHOTO_PATH,
        headers: { ...mutationHeaders, 'content-type': contentType },
        payload: Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>',
        ),
      });
      expect(response.statusCode).toBe(400);
    },
  );

  it('rejects disguised non-images and JSON uploads', async () => {
    const responses = await Promise.all([
      http.inject({
        method: 'PUT',
        url: PHOTO_PATH,
        headers: { ...mutationHeaders, 'content-type': 'image/png' },
        payload: Buffer.from('<script>invalid</script>'),
      }),
      http.inject({
        method: 'PUT',
        url: PHOTO_PATH,
        headers: mutationHeaders,
        payload: { image: 'invalid' },
      }),
    ]);
    expect(responses.map((response) => response.statusCode)).toEqual([
      400, 400,
    ]);
  });

  it('serves public WebP photos with conditional cache validation', async () => {
    const response = await http.inject({ method: 'GET', url: PHOTO_PATH });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/webp');
    expect(response.headers.etag).toBe('"photo-hash"');
    expect(response.headers['cache-control']).toBe('public, no-cache');
    const cached = await http.inject({
      method: 'GET',
      url: PHOTO_PATH,
      headers: { 'if-none-match': '"photo-hash"' },
    });
    expect(cached.statusCode).toBe(304);
    expect(cached.body).toBe('');
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('allows credentialed CORS preflight for the configured frontend', async () => {
    const response = await http.inject({
      method: 'OPTIONS',
      url: PHOTO_PATH,
      headers: {
        origin: FRONTEND_ORIGIN,
        'access-control-request-method': 'PUT',
        'access-control-request-headers': 'content-type,x-csrf-token',
      },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(
      FRONTEND_ORIGIN,
    );
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['access-control-allow-headers']).toContain(
      'X-CSRF-Token',
    );
  });

  it('does not grant credentialed CORS access to other origins', async () => {
    const response = await http.inject({
      method: 'GET',
      url: '/licenses',
      headers: { origin: 'https://other.example' },
    });
    expect(response.headers['access-control-allow-origin']).not.toBe(
      'https://other.example',
    );
  });

  it('starts PKCE login with an HttpOnly cookie and no provider tokens', async () => {
    const response = await http.inject({
      method: 'GET',
      url: '/auth/login?locale=el',
      headers: { origin: FRONTEND_ORIGIN },
    });
    expect(response.statusCode).toBe(200);
    const payload = response.json<{ loginUrl: string }>();
    expect(Object.keys(payload)).toEqual(['loginUrl']);
    const loginUrl = new URL(payload.loginUrl);
    expect(loginUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(loginUrl.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3000/auth/oidc/redirect',
    );
    expect(loginUrl.searchParams.get('ui_locales')).toBe('el');
    expect(response.cookies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'taxi_oidc',
          httpOnly: true,
          sameSite: 'Lax',
          path: '/',
        }),
      ]),
    );
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).not.toContain('test-client-secret');
  });

  it('returns only a public profile and CSRF token from the session endpoint', async () => {
    const response = await http.inject({
      method: 'GET',
      url: '/auth/me',
      headers: mutationHeaders,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({
      user: {
        id: USER_ID,
        email: 'owner@example.com',
        firstName: 'Taxi',
        lastName: 'Owner',
      },
      csrfToken: session.csrfToken,
    });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('protects account actions with authentication, origin, CSRF and validated actions', async () => {
    const anonymous = await http.inject({
      method: 'POST',
      url: '/auth/account/action',
      headers: { origin: FRONTEND_ORIGIN },
      payload: { action: 'profile' },
    });
    expect(anonymous.statusCode).toBe(401);
    const noCsrf = await http.inject({
      method: 'POST',
      url: '/auth/account/action',
      headers: { origin: FRONTEND_ORIGIN, cookie: mutationHeaders.cookie },
      payload: { action: 'profile' },
    });
    expect(noCsrf.statusCode).toBe(403);
    const invalid = await http.inject({
      method: 'POST',
      url: '/auth/account/action',
      headers: mutationHeaders,
      payload: { action: 'delete_account', subject: 'another-user' },
    });
    expect(invalid.statusCode).toBe(400);
    const valid = await http.inject({
      method: 'POST',
      url: '/auth/account/action',
      headers: mutationHeaders,
      payload: { action: 'profile', locale: 'el' },
    });
    expect(valid.statusCode).toBe(201);
    const destination = new URL(valid.json<{ loginUrl: string }>().loginUrl);
    expect(destination.searchParams.get('kc_action')).toBe('UPDATE_PROFILE');
    expect(destination.searchParams.get('ui_locales')).toBe('el');
  });

  it('refuses deletion without a fresh identity proof or explicit confirmation', async () => {
    const unconfirmed = await http.inject({
      method: 'DELETE',
      url: '/auth/account',
      headers: mutationHeaders,
      payload: {},
    });
    expect(unconfirmed.statusCode).toBe(400);
    const stale = await http.inject({
      method: 'DELETE',
      url: '/auth/account',
      headers: mutationHeaders,
      payload: { confirmation: 'DELETE' },
    });
    expect(stale.statusCode).toBe(403);
  });

  it('sets no-store on authentication and origin failures', async () => {
    const responses = await Promise.all([
      http.inject({ method: 'GET', url: '/auth/me' }),
      http.inject({
        method: 'GET',
        url: '/auth/login',
        headers: { origin: 'https://other.example' },
      }),
    ]);
    expect(responses.map((response) => response.statusCode)).toEqual([
      401, 403,
    ]);
    for (const response of responses) {
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
    }
  });

  it('redirects successful callbacks without exposing the authorization code', async () => {
    const response = await http.inject({
      method: 'GET',
      url: '/auth/oidc/redirect?code=provider-code&state=state',
    });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(`${FRONTEND_ORIGIN}/auth/callback`);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
  });

  it('redirects failed callbacks to a fixed error without provider details', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    completeLogin.mockRejectedValueOnce(
      new Error('sensitive-provider-response'),
    );
    const response = await http.inject({
      method: 'GET',
      url: '/auth/oidc/redirect?error=access_denied',
    });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(
      `${FRONTEND_ORIGIN}/auth/callback?error=login_failed`,
    );
    expect(response.body).not.toContain('sensitive-provider-response');
    expect(warn).toHaveBeenCalledWith('OIDC callback failed');
    warn.mockRestore();
  });

  it('clears cookies for idempotent logout without an active session', async () => {
    const response = await http.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { origin: FRONTEND_ORIGIN },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<unknown>()).toEqual({ success: true });
    expect(response.cookies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'taxi_session', value: '' }),
      ]),
    );
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
