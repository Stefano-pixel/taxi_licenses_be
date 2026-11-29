import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

@Injectable()
export class SessionCrypto {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    this.key = Buffer.from(
      config.getOrThrow<string>('auth.session.encryptionKey'),
      'base64',
    );
    if (this.key.length !== 32) {
      throw new Error(
        'AUTH_SESSION_ENCRYPTION_KEY must be a base64-encoded 32-byte random key',
      );
    }
  }

  encrypt(value: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const encrypted = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final(),
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
      'base64url',
    );
  }

  decrypt(value: string, context: string): string {
    const data = Buffer.from(value, 'base64url');
    if (data.length < 29) throw new Error('Invalid encrypted session value');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.key,
      data.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString('utf8');
  }

  hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  csrfToken(sessionHash: string): string {
    return createHmac('sha256', this.key)
      .update(`csrf:${sessionHash}`)
      .digest('base64url');
  }

  equals(a: string, b: string): boolean {
    const first = Buffer.from(a);
    const second = Buffer.from(b);
    return first.length === second.length && timingSafeEqual(first, second);
  }
}
