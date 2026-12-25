import { registerAs } from '@nestjs/config';
import { trustedProxies } from './proxy.config';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for BFF authentication`);
  return value;
}

function httpUrl(name: string, isProduction: boolean): URL {
  let url: URL;
  try {
    url = new URL(required(name));
  } catch {
    throw new Error(`${name} must be an absolute HTTP(S) URL`);
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (isProduction && url.protocol !== 'https:')
  ) {
    throw new Error(
      `${name} must be a valid ${isProduction ? 'HTTPS' : 'HTTP(S)'} URL without credentials, query or fragment`,
    );
  }
  return url;
}

function internalHttpUrl(name: string, fallback: URL): URL {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute HTTP(S) URL`);
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error(
      `${name} must be an HTTP(S) origin without credentials, path, query or fragment`,
    );
  }
  return url;
}

export default registerAs('auth', () => {
  const isProd = process.env.NODE_ENV === 'production';
  const frontend = httpUrl('FRONTEND_ORIGIN', isProd);
  const backend = httpUrl('BACKEND_ORIGIN', isProd);
  if (frontend.pathname !== '/' || backend.pathname !== '/') {
    throw new Error(
      'FRONTEND_ORIGIN and BACKEND_ORIGIN must contain only an origin',
    );
  }
  // The development URL may use 127.0.0.1 when Docker only exposes IPv4.
  const provider = httpUrl('KEYCLOAK_BASE_URL', isProd);
  const internalProvider = internalHttpUrl(
    'KEYCLOAK_INTERNAL_BASE_URL',
    provider,
  );
  const encryptionKey = required('AUTH_SESSION_ENCRYPTION_KEY');
  if (
    !/^[A-Za-z0-9+/]{43}=$/.test(encryptionKey) ||
    Buffer.from(encryptionKey, 'base64').length !== 32
  ) {
    throw new Error(
      'AUTH_SESSION_ENCRYPTION_KEY must be a base64-encoded 32-byte random key',
    );
  }
  const sessionTtlSeconds = Number(
    process.env.AUTH_SESSION_TTL_SECONDS ?? 2_592_000,
  );
  if (
    !Number.isSafeInteger(sessionTtlSeconds) ||
    sessionTtlSeconds < 60 ||
    sessionTtlSeconds > 31_536_000
  ) {
    throw new Error(
      'AUTH_SESSION_TTL_SECONDS must be an integer between 60 and 31536000',
    );
  }
  const sameSite = process.env.AUTH_COOKIE_SAMESITE ?? 'lax';
  if (!['lax', 'strict', 'none'].includes(sameSite)) {
    throw new Error('AUTH_COOKIE_SAMESITE must be lax, strict or none');
  }
  if (
    process.env.AUTH_COOKIE_SECURE !== undefined &&
    !['true', 'false'].includes(process.env.AUTH_COOKIE_SECURE)
  ) {
    throw new Error('AUTH_COOKIE_SECURE must be true or false');
  }
  const secure =
    process.env.AUTH_COOKIE_SECURE === undefined
      ? isProd
      : process.env.AUTH_COOKIE_SECURE === 'true';
  if ((isProd || sameSite === 'none') && !secure) {
    throw new Error(
      'Secure cookies are required in production and with SameSite=None',
    );
  }
  const redirectUri = new URL(
    process.env.KEYCLOAK_REDIRECT_URI ?? '/auth/oidc/redirect',
    backend,
  );
  if (
    redirectUri.origin !== backend.origin ||
    !['/auth/oidc/redirect', '/api/auth/oidc/redirect'].includes(
      redirectUri.pathname,
    ) ||
    redirectUri.username ||
    redirectUri.password ||
    redirectUri.search ||
    redirectUri.hash
  ) {
    throw new Error(
      'KEYCLOAK_REDIRECT_URI must use BACKEND_ORIGIN with /auth/oidc/redirect or /api/auth/oidc/redirect and no credentials, query or fragment',
    );
  }

  const sessionCookieName =
    process.env.AUTH_SESSION_COOKIE_NAME ??
    (secure ? '__Host-taxi_session' : 'taxi_session');
  const oidcCookieName = secure ? '__Host-taxi_oidc' : 'taxi_oidc';
  if (
    !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(sessionCookieName) ||
    sessionCookieName === oidcCookieName ||
    ['taxi_delete', '__Host-taxi_delete'].includes(sessionCookieName) ||
    (!secure && /^__(?:Host|Secure)-/.test(sessionCookieName))
  ) {
    throw new Error(
      'AUTH_SESSION_COOKIE_NAME must be a valid, distinct cookie name with a prefix compatible with AUTH_COOKIE_SECURE',
    );
  }

  return {
    isProd,
    frontendOrigin: frontend.origin,
    backendOrigin: backend.origin,
    trustProxy: trustedProxies(),
    session: { encryptionKey, ttlSeconds: sessionTtlSeconds },
    cookies: {
      sessionCookieName,
      oidcCookieName,
      sameSite: sameSite as 'lax' | 'strict' | 'none',
      secure,
      path: '/',
    },
    keycloak: {
      accountClientId:
        process.env.KEYCLOAK_ACCOUNT_CLIENT_ID ??
        'taxi-licenses-account-manager',
      accountClientSecret: process.env.KEYCLOAK_ACCOUNT_CLIENT_SECRET,
      keycloakBaseUrl: provider.toString().replace(/\/$/, ''),
      internalKeycloakBaseUrl: internalProvider.toString().replace(/\/$/, ''),
      realm: required('KEYCLOAK_REALM'),
      clientId: required('KEYCLOAK_CLIENT_ID'),
      clientSecret: required('KEYCLOAK_CLIENT_SECRET'),
      redirectUri: redirectUri.toString(),
    },
  };
});
