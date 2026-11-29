import authConfig from './auth.config';

describe('BFF authentication configuration', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      NODE_ENV: 'test',
      FRONTEND_ORIGIN: 'http://localhost:5173',
      BACKEND_ORIGIN: 'http://localhost:3000',
      KEYCLOAK_BASE_URL: 'http://localhost:8080',
      KEYCLOAK_REALM: 'taxi',
      KEYCLOAK_CLIENT_ID: 'taxi-bff',
      KEYCLOAK_CLIENT_SECRET: 'test-secret',
      AUTH_SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64'),
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('never logs configuration values or credentials during startup', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(authConfig().cookies.sessionCookieName).toBe('taxi_session');
    expect(log).not.toHaveBeenCalled();
  });

  it('requires HTTPS origins and secure cookies in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() => authConfig()).toThrow('HTTPS');
    process.env.FRONTEND_ORIGIN = 'https://taxi.example.com';
    process.env.BACKEND_ORIGIN = 'https://api.example.com';
    process.env.KEYCLOAK_BASE_URL = 'https://identity.example.com';
    expect(authConfig().cookies).toEqual(
      expect.objectContaining({
        secure: true,
        sessionCookieName: '__Host-taxi_session',
      }),
    );
    process.env.AUTH_COOKIE_SECURE = 'false';
    expect(() => authConfig()).toThrow('Secure cookies');
  });

  it('keeps the direct backend callback as the development default', () => {
    expect(authConfig().keycloak.redirectUri).toBe(
      'http://localhost:3000/auth/oidc/redirect',
    );
  });

  it('supports a separate internal Keycloak URL for container networking', () => {
    process.env.KEYCLOAK_INTERNAL_BASE_URL = 'http://keycloak:8080';
    expect(authConfig().keycloak).toEqual(
      expect.objectContaining({
        keycloakBaseUrl: 'http://localhost:8080',
        internalKeycloakBaseUrl: 'http://keycloak:8080',
      }),
    );
  });

  it('uses the public Keycloak URL for server calls by default', () => {
    expect(authConfig().keycloak.internalKeycloakBaseUrl).toBe(
      'http://localhost:8080',
    );
  });

  it.each([
    'keycloak:8080',
    'http://user:password@keycloak:8080',
    'http://keycloak:8080/path',
  ])('rejects an invalid internal Keycloak URL: %s', (url) => {
    process.env.KEYCLOAK_INTERNAL_BASE_URL = url;
    expect(() => authConfig()).toThrow('KEYCLOAK_INTERNAL_BASE_URL');
  });

  it.each([
    '/api/auth/oidc/redirect',
    'https://taxi.example.com/api/auth/oidc/redirect',
  ])(
    'supports the public callback behind a same-origin API proxy: %s',
    (uri) => {
      process.env.NODE_ENV = 'production';
      process.env.FRONTEND_ORIGIN = 'https://taxi.example.com';
      process.env.BACKEND_ORIGIN = 'https://taxi.example.com';
      process.env.KEYCLOAK_BASE_URL = 'https://identity.example.com';
      process.env.KEYCLOAK_REDIRECT_URI = uri;
      expect(authConfig().keycloak.redirectUri).toBe(
        'https://taxi.example.com/api/auth/oidc/redirect',
      );
    },
  );

  it('rejects SameSite=None without secure cookies', () => {
    process.env.AUTH_COOKIE_SAMESITE = 'none';
    expect(() => authConfig()).toThrow('Secure cookies');
  });

  it('rejects a misspelled secure flag instead of silently disabling it', () => {
    process.env.AUTH_COOKIE_SECURE = 'ture';
    expect(() => authConfig()).toThrow(
      'AUTH_COOKIE_SECURE must be true or false',
    );
  });

  it.each([
    '',
    'invalid name',
    'taxi_oidc',
    '__Host-taxi_session',
    '__Secure-taxi_session',
  ])('rejects an incompatible session cookie name: %s', (name) => {
    process.env.AUTH_SESSION_COOKIE_NAME = name;
    expect(() => authConfig()).toThrow('AUTH_SESSION_COOKIE_NAME');
  });

  it.each([
    'http://evil.test/auth/oidc/redirect',
    'http://user:password@localhost:3000/auth/oidc/redirect',
    'http://evil.test/api/auth/oidc/redirect',
    'http://user:password@localhost:3000/api/auth/oidc/redirect',
    '/other-callback',
    '/auth/oidc/redirect?x=1',
    '/api/auth/oidc/redirect?x=1',
    '/api/auth/oidc/redirect#fragment',
  ])('rejects an invalid callback URI: %s', (uri) => {
    process.env.KEYCLOAK_REDIRECT_URI = uri;
    expect(() => authConfig()).toThrow('KEYCLOAK_REDIRECT_URI');
  });
});
