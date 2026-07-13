import { registerAs } from '@nestjs/config';

function normalizePem(value: string | undefined): string | undefined {
  if (!value) return undefined;
  // Support env var values where newlines are encoded as "\n"
  return value.replace(/\\n/g, '\n');
}

export default registerAs('auth', () => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const isProd = nodeEnv === 'production';

  return {
    nodeEnv,
    isProd,

    // SPA origin(s) for CORS (comma-separated allowed)
    frontendOrigin: process.env.FRONTEND_ORIGIN,

    // Set to "true" when behind a proxy that terminates TLS (nginx, cloud LB)
    trustProxy: process.env.TRUST_PROXY === 'true',

    jwt: {
      issuer: process.env.JWT_ISSUER ?? 'taxi-licenses-api',
      audience: process.env.JWT_AUDIENCE ?? 'taxi-licenses-spa',
      publicKey: normalizePem(process.env.JWT_PUBLIC_KEY),
      privateKey: normalizePem(process.env.JWT_PRIVATE_KEY),
      accessTtlSeconds: Number(
        process.env.AUTH_ACCESS_TOKEN_TTL_SECONDS ?? 900,
      ),
      refreshTtlSeconds: Number(
        process.env.AUTH_REFRESH_TOKEN_TTL_SECONDS ?? 60 * 60 * 24 * 30,
      ),
    },

    cookies: {
      refreshCookieName:
        process.env.AUTH_REFRESH_COOKIE_NAME ?? 'refresh_token',
      csrfCookieName: process.env.AUTH_CSRF_COOKIE_NAME ?? 'csrf_token',
      oidcStateCookieName:
        process.env.AUTH_OIDC_STATE_COOKIE_NAME ?? 'oidc_state',
      oidcCodeVerifierCookieName:
        process.env.AUTH_OIDC_CODE_VERIFIER_COOKIE_NAME ?? 'oidc_code_verifier',
      domain: process.env.AUTH_COOKIE_DOMAIN || undefined,
      // We use SameSite=Lax by default: works for most SPAs on same-site subdomains,
      // and blocks most cross-site POST CSRF attempts.
      sameSite: (process.env.AUTH_COOKIE_SAMESITE ?? 'lax') as
        | 'lax'
        | 'strict'
        | 'none',
      // Path "/auth" so the cookie is sent to /auth/refresh AND /auth/logout for revocation.
      path: process.env.AUTH_REFRESH_COOKIE_PATH ?? '/auth',
      secure: process.env.AUTH_COOKIE_SECURE
        ? process.env.AUTH_COOKIE_SECURE === 'true'
        : isProd,
    },

    keycloak: {
      frontendOrigin: process.env.FRONTEND_ORIGIN,
      realm: process.env.KEYCLOAK_REALM,
      clientId: process.env.KEYCLOAK_CLIENT_ID,
      clientSecret: process.env.KEYCLOAK_CLIENT_SECRET,
      redirectUri: `${process.env.BACKEND_ORIGIN}/${process.env.KEYCLOAK_REDIRECT_URI}`,
      keycloakBaseUrl: process.env.KEYCLOAK_BASE_URL,
    },
  };
});
