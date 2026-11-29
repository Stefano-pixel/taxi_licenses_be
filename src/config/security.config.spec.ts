import Fastify from 'fastify';
import { databaseConfig } from './database.config';
import { trustedProxies } from './proxy.config';

describe('Production database security', () => {
  const production = {
    NODE_ENV: 'production',
    DB_HOST: 'db.example.test',
    DB_USER: 'taxi_app',
    DB_PASSWORD: 'test-only-password',
    DB_NAME: 'taxi',
  };
  it('requires verified TLS in production for runtime and migrations', () => {
    expect(databaseConfig(production).ssl).toEqual({
      rejectUnauthorized: true,
    });
    expect(() => databaseConfig({ ...production, DB_SSL: 'false' })).toThrow(
      'DB_SSL',
    );
    expect(() =>
      databaseConfig({ ...production, DB_SSL: 'no-verify' }),
    ).toThrow('DB_SSL');
  });
  it.each(['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'])(
    'rejects missing %s in production',
    (key) => {
      expect(() => databaseConfig({ ...production, [key]: '' })).toThrow(key);
    },
  );
  it('rejects default credentials and the postgres administrative role', () => {
    expect(() =>
      databaseConfig({ ...production, DB_USER: 'postgres' }),
    ).toThrow('dedicated');
    expect(() =>
      databaseConfig({ ...production, DB_PASSWORD: 'postgres' }),
    ).toThrow('dedicated');
  });
  it('retains explicit development defaults', () => {
    expect(databaseConfig({ NODE_ENV: 'test' })).toMatchObject({
      host: 'localhost',
      ssl: false,
    });
  });
});

describe('Trusted proxy boundaries', () => {
  it.each([
    'true',
    '',
    '0.0.0.0/0',
    '::/0',
    '127.0.0.1/33',
    '::1/129',
    '*',
    'localhost',
  ])('rejects unsafe or invalid proxy configuration %s', (value) => {
    expect(() => trustedProxies(value)).toThrow('TRUST_PROXY');
  });
  it('does not accept spoofed forwarding headers from an untrusted connection', async () => {
    const app = Fastify({ trustProxy: trustedProxies('192.0.2.10') });
    app.get('/', (request) => ({ ip: request.ip }));
    try {
      const response = await app.inject({
        url: '/',
        remoteAddress: '198.51.100.20',
        headers: { 'x-forwarded-for': '203.0.113.1' },
      });
      expect(response.json()).toEqual({ ip: '198.51.100.20' });
    } finally {
      await app.close();
    }
  });
  it('stops at the first untrusted address behind a trusted proxy', async () => {
    const app = Fastify({ trustProxy: trustedProxies('192.0.2.10') });
    app.get('/', (request) => ({ ip: request.ip }));
    try {
      const response = await app.inject({
        url: '/',
        remoteAddress: '192.0.2.10',
        headers: { 'x-forwarded-for': '203.0.113.1, 198.51.100.20' },
      });
      expect(response.json()).toEqual({ ip: '198.51.100.20' });
    } finally {
      await app.close();
    }
  });
});
