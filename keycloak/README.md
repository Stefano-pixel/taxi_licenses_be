# Taxi Licenses Keycloak theme

## Account management

The frontend `/account` page starts authenticated, CSRF-protected actions via
`POST /auth/account/action`. Name/email and password edits use Keycloak's
`UPDATE_PROFILE` and `UPDATE_PASSWORD` application-initiated actions, with
`prompt=login`, PKCE, language selection and a callback bound to the current
user/session. The callback refreshes the local profile from userinfo. Keep both
required actions enabled. Username editing remains disabled; email verification
keeps the existing realm policy. No passwords pass through the application.

Deletion requires a new sign-in to the same account, then an explicit confirmation
within five minutes. `DELETE /auth/account` checks origin, CSRF, confirmation and
the encrypted HttpOnly proof bound to that session. Migration `0001` adds the
durable deletion queue and cascades user deletion to listings, vehicles, photos
and BFF sessions. Apply it before deploying the new backend.

The worker retries Keycloak deletion every 30 seconds, including after restarts.
Provider 404 means deletion already succeeded. Failures are logged without tokens
or personal details. Local data is removed transactionally with enqueueing, and
the UI reports an accepted request, not completion at Keycloak. Monitor pending
rows in `account_deletions` and worker errors. On completion the encrypted subject
is erased; only a subject digest and timestamps remain to prevent stale callbacks
from recreating a deleted identity. Existing backups follow their retention policy.

Use a **separate confidential service client** `taxi-licenses-account-manager`,
with service accounts enabled, browser/direct grants disabled, and only the
`realm-management/manage-users` role assigned to its service account. Never assign
this role to the BFF client or ordinary users. Set its secret as
`KEYCLOAK_ACCOUNT_CLIENT_SECRET` in the backend and Keycloak production environment.
The production realm import provisions this client for a new realm. Existing
realms require provisioning separately; startup import does not update them.
Keep Keycloak's independent `delete-account` action disabled so all deletions go
through the application cleanup flow.

For the local Docker stack, run from the backend directory:

```powershell
node scripts/setup-local-account-manager.cjs
docker compose build backend-migrate
docker compose run --rm backend-migrate
docker compose up -d --force-recreate backend
```

The setup script uses the local container's bootstrap administrator, configures
the service client and required actions, and saves the secret only in the ignored
backend `.env`. It neither prints credentials nor edits existing user data. If
those administrator credentials have changed, provision the client in the admin
console instead. The production Compose template requires a separate worker
secret in the deployment `.env`; do not commit that file.

The `taxi-licenses` login theme inherits Keycloak's maintained templates and
only overrides presentation. It therefore covers login, registration, password
reset, OTP and error pages without copying version-sensitive FreeMarker files.

The root `docker-compose.yml` mounts this directory into `/opt/keycloak/themes`.
After starting Keycloak, select the `taxi-licenses` realm, then open **Realm
settings → Themes**, choose `taxi-licenses` as **Login theme**, and save.

## Production image

`Dockerfile` builds an optimized Keycloak image with the theme and the
sanitized `taxi-licenses` realm bundled into it. On the first start,
`--import-realm` creates the realm and its confidential BFF client. Realm
placeholders are resolved from `PUBLIC_APP_ORIGIN` and
`KEYCLOAK_CLIENT_SECRET`; no credential is stored in the image.

Keycloak never overwrites an existing realm during startup import. Subsequent
configuration changes therefore require an explicit migration or a controlled
realm replacement rather than silently changing a live identity system.

Keycloak `start-dev` disables theme and template caching. For production, package
the theme as a trusted theme archive or mount it read-only while keeping the
production cache enabled.
