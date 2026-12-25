import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service';
import { accountDeletions, users, type User } from '../database/schema';
import { createHash } from 'node:crypto';

export type PublicUser = Pick<User, 'id' | 'email' | 'firstName' | 'lastName'>;

export class EmailVerificationRequiredException extends ForbiddenException {
  constructor() {
    super('Verify your email in Keycloak before signing in');
  }
}

export type OidcIdentity = {
  subject: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
};

@Injectable()
export class UsersService {
  constructor(private readonly databaseService: DatabaseService) {}

  async findById(id: string): Promise<User | null> {
    const [user] = await this.databaseService.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return user ?? null;
  }

  async upsertOidcUser(identity: OidcIdentity): Promise<User> {
    const email = identity.email.trim().toLowerCase();
    try {
      return await this.databaseService.db.transaction(async (tx) => {
        // Serialize parallel callbacks for the same identity across all instances.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${identity.subject}, 0))`,
        );
        const [deleted] = await tx
          .select()
          .from(accountDeletions)
          .where(
            eq(
              accountDeletions.subjectHash,
              createHash('sha256').update(identity.subject).digest('hex'),
            ),
          )
          .limit(1);
        if (deleted)
          throw new ForbiddenException('Account deletion has been requested');
        const [existing] = await tx
          .select()
          .from(users)
          .where(eq(users.keycloakSubject, identity.subject))
          .limit(1);
        const emailMatches = await tx
          .select()
          .from(users)
          .where(sql`lower(${users.email}) = ${email}`)
          .limit(2);
        if (
          emailMatches.length > 1 ||
          emailMatches.some(
            (user) => user.id !== existing?.id && user.keycloakSubject !== null,
          )
        ) {
          throw new ConflictException(
            'This email is already associated with another account',
          );
        }
        const profile = {
          email,
          firstName: identity.firstName,
          lastName: identity.lastName,
          updatedAt: new Date(),
        };
        if (existing) {
          if (emailMatches.some((user) => user.id !== existing.id)) {
            throw new ConflictException(
              'This email is already associated with another account',
            );
          }
          const [updated] = await tx
            .update(users)
            .set(profile)
            .where(eq(users.id, existing.id))
            .returning();
          return updated;
        }
        const legacyAccount = emailMatches[0];
        if (legacyAccount) {
          if (!identity.emailVerified) {
            throw new EmailVerificationRequiredException();
          }
          const [linked] = await tx
            .update(users)
            .set({ ...profile, keycloakSubject: identity.subject })
            .where(
              and(
                eq(users.id, legacyAccount.id),
                isNull(users.keycloakSubject),
              ),
            )
            .returning();
          if (!linked)
            throw new ConflictException('This account has already been linked');
          return linked;
        }
        const [created] = await tx
          .insert(users)
          .values({ ...profile, keycloakSubject: identity.subject })
          .onConflictDoNothing()
          .returning();
        if (!created)
          throw new ConflictException('This account has already been linked');
        return created;
      });
    } catch (error: unknown) {
      // Concurrent changes to a unique email remain a controlled conflict.
      const cause = error instanceof Error ? (error.cause ?? error) : error;
      if (
        typeof cause === 'object' &&
        cause !== null &&
        'code' in cause &&
        cause.code === '23505'
      ) {
        throw new ConflictException(
          'This email is already associated with another account',
        );
      }
      throw error;
    }
  }

  toPublicUser(user: User): PublicUser {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
    };
  }
}
