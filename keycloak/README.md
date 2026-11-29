# Taxi Licenses Keycloak theme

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
