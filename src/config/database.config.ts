import { readFileSync } from 'node:fs';

export function databaseConfig(env: Record<string, string | undefined>) {
  const production = env.NODE_ENV === 'production';
  const required = (name: string, fallback: string) => {
    const value = env[name];
    if (production && !value?.trim())
      throw new Error(`${name} is required in production`);
    return value || fallback;
  };
  const host = required('DB_HOST', 'localhost');
  const user = required('DB_USER', 'postgres');
  const password = required('DB_PASSWORD', 'postgres');
  const database = required('DB_NAME', 'taxi_licenses');
  if (
    production &&
    (user.toLowerCase() === 'postgres' || password === 'postgres')
  ) {
    throw new Error(
      'Production requires a dedicated database role and non-default credentials',
    );
  }
  const port = Number(env.DB_PORT ?? '5432');
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Invalid DB_PORT');
  const mode = env.DB_SSL ?? (production ? 'true' : 'false');
  if (!['true', 'false'].includes(mode) || (production && mode !== 'true')) {
    throw new Error(
      'DB_SSL must be true in production, or true/false in development',
    );
  }
  return {
    host,
    port,
    user,
    password,
    database,
    ssl:
      mode === 'true'
        ? {
            rejectUnauthorized: true,
            ...(env.DB_SSL_CA_FILE
              ? { ca: readFileSync(env.DB_SSL_CA_FILE, 'utf8') }
              : {}),
          }
        : (false as const),
  };
}
