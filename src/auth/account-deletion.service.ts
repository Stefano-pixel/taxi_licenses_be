import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service';
import { accountDeletions, users } from '../database/schema';
import { SessionCrypto } from './session-crypto';
import type { AuthenticatedUser } from './auth.types';

@Injectable()
export class AccountDeletionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AccountDeletionService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
    private readonly crypto: SessionCrypto,
  ) {}

  get available(): boolean {
    return Boolean(
      this.config.get<string>('auth.keycloak.accountClientSecret'),
    );
  }

  onModuleInit() {
    if (!this.available) return;
    this.timer = setInterval(() => {
      void this.processPending();
    }, 30_000);
    this.timer.unref();
    void this.processPending();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async request(user: AuthenticatedUser): Promise<void> {
    if (!this.available)
      throw new ServiceUnavailableException(
        'Account deletion is temporarily unavailable',
      );
    // Validate provider credentials before accepting an irreversible request.
    const token = await this.adminToken();
    const check = await this.providerFetch(
      `${this.base}/admin/realms/${this.realm}/users/${encodeURIComponent(user.keycloakSubject)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    if (check.status !== 200 && check.status !== 404)
      throw new ServiceUnavailableException(
        'Account service is temporarily unavailable',
      );
    const subjectHash = createHash('sha256')
      .update(user.keycloakSubject)
      .digest('hex');
    await this.database.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${user.keycloakSubject}, 0))`,
      );
      await tx
        .insert(accountDeletions)
        .values({
          subjectHash,
          subjectEncrypted: this.crypto.encrypt(
            user.keycloakSubject,
            `delete:${subjectHash}`,
          ),
        })
        .onConflictDoNothing();
      // FK cascades remove every session, listing, vehicle and stored photo.
      await tx.delete(users).where(eq(users.id, user.id));
    });
    void this.processPending();
  }

  private async providerFetch(url: string, init: RequestInit) {
    try {
      return await fetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ServiceUnavailableException(
        'Account service is temporarily unavailable',
      );
    }
  }

  private get base() {
    return (
      this.config.get<string>('auth.keycloak.internalKeycloakBaseUrl') ??
      this.config.getOrThrow<string>('auth.keycloak.keycloakBaseUrl')
    );
  }
  private get realm() {
    return encodeURIComponent(
      this.config.getOrThrow<string>('auth.keycloak.realm'),
    );
  }

  private async adminToken(): Promise<string> {
    const response = await this.providerFetch(
      `${this.base}/realms/${this.realm}/protocol/openid-connect/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: this.config.getOrThrow<string>(
            'auth.keycloak.accountClientId',
          ),
          client_secret: this.config.getOrThrow<string>(
            'auth.keycloak.accountClientSecret',
          ),
        }),
      },
    );
    const body: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      !body ||
      typeof body !== 'object' ||
      !('access_token' in body) ||
      typeof body.access_token !== 'string'
    ) {
      throw new ServiceUnavailableException(
        'Account service is temporarily unavailable',
      );
    }
    return body.access_token;
  }

  async processPending(): Promise<void> {
    if (this.running || !this.available) return;
    this.running = true;
    try {
      const pending = await this.database.db
        .select()
        .from(accountDeletions)
        .where(isNull(accountDeletions.completedAt))
        .limit(20);
      if (!pending.length) return;
      const token = await this.adminToken();
      for (const job of pending) {
        if (!job.subjectEncrypted) continue;
        const subject = this.crypto.decrypt(
          job.subjectEncrypted,
          `delete:${job.subjectHash}`,
        );
        const response = await this.providerFetch(
          `${this.base}/admin/realms/${this.realm}/users/${encodeURIComponent(subject)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        // A retry after a lost response must also succeed when already deleted.
        if (response.status !== 204 && response.status !== 404)
          throw new Error('Provider deletion failed');
        await this.database.db
          .update(accountDeletions)
          .set({ subjectEncrypted: null, completedAt: new Date() })
          .where(eq(accountDeletions.subjectHash, job.subjectHash));
      }
    } catch {
      this.logger.error('Account deletion pending; automatic retry scheduled');
    } finally {
      this.running = false;
    }
  }
}
