import { ConfigService } from '@nestjs/config';
import { SessionCrypto } from './session-crypto';

describe('SessionCrypto', () => {
  const crypto = new SessionCrypto(
    new ConfigService({
      auth: {
        session: { encryptionKey: Buffer.alloc(32, 1).toString('base64') },
      },
    }),
  );

  it('uses a fresh nonce while keeping provider tokens readable only with the correct context', () => {
    const first = crypto.encrypt(
      'provider-refresh-token',
      'session-one:refresh',
    );
    const second = crypto.encrypt(
      'provider-refresh-token',
      'session-one:refresh',
    );
    expect(first).not.toBe(second);
    expect(crypto.decrypt(first, 'session-one:refresh')).toBe(
      'provider-refresh-token',
    );
    expect(() => crypto.decrypt(first, 'session-two:refresh')).toThrow();
    expect(() => crypto.decrypt(first, 'session-one:access')).toThrow();
  });

  it('rejects tampering and truncated ciphertext', () => {
    const encrypted = Buffer.from(
      crypto.encrypt('secret', 'context'),
      'base64url',
    );
    encrypted[encrypted.length - 1] ^= 1;
    expect(() =>
      crypto.decrypt(encrypted.toString('base64url'), 'context'),
    ).toThrow();
    expect(() => crypto.decrypt('broken', 'context')).toThrow();
  });

  it('binds a deterministic CSRF token to exactly one session', () => {
    const token = crypto.csrfToken(crypto.hash('session-one'));
    expect(token).toBe(crypto.csrfToken(crypto.hash('session-one')));
    expect(token).not.toBe(crypto.csrfToken(crypto.hash('session-two')));
    expect(crypto.equals(token, token)).toBe(true);
    expect(crypto.equals(token, `${token}x`)).toBe(false);
    expect(crypto.equals(token, 'x'.repeat(token.length))).toBe(false);
  });

  it('rejects an invalid encryption key at startup', () => {
    expect(
      () =>
        new SessionCrypto(
          new ConfigService({
            auth: {
              session: { encryptionKey: Buffer.alloc(16).toString('base64') },
            },
          }),
        ),
    ).toThrow('32-byte');
  });
});
