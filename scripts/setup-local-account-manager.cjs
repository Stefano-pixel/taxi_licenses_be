// Provision only the local Docker Keycloak and save its separate worker secret
// in the ignored backend .env. No admin credentials or tokens are printed.
const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const { resolve } = require('node:path');
const { parse } = require('dotenv');

const envPath = resolve(__dirname, '../.env');
const contents = readFileSync(envPath, 'utf8');
const env = parse(contents);
const clientId = 'taxi-licenses-account-manager';
const secret = env.KEYCLOAK_ACCOUNT_CLIENT_SECRET || randomBytes(32).toString('hex');
const realm = env.KEYCLOAK_REALM || 'taxi-licenses';
if (!/^[a-zA-Z0-9_-]+$/.test(realm)) throw new Error('Unsupported local realm name');
const client = { clientId, name: 'Account deletion worker', enabled: true,
  protocol: 'openid-connect', publicClient: false, clientAuthenticatorType: 'client-secret', secret,
  standardFlowEnabled: false, implicitFlowEnabled: false, directAccessGrantsEnabled: false,
  serviceAccountsEnabled: true };
function docker(args, input) {
  return execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}
const directory = `/tmp/taxi-account-${randomBytes(8).toString('hex')}`;
try {
  docker(['exec', 'keycloak', 'mkdir', '-m', '700', directory]);
  docker(['exec', '-i', 'keycloak', 'sh', '-c', `umask 077; cat > ${directory}/client.json`], JSON.stringify(client));
  docker(['exec', '-i', 'keycloak', 'sh'], `set -eu
KCADM=/opt/keycloak/bin/kcadm.sh
CONFIG=${directory}/credentials
$KCADM config credentials --config "$CONFIG" --server http://127.0.0.1:8080 --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"
CLIENT=$($KCADM get clients --config "$CONFIG" -r ${realm} -q clientId=${clientId} --fields id --format csv --noquotes)
if [ -z "$CLIENT" ]; then
  $KCADM create clients --config "$CONFIG" -r ${realm} -f ${directory}/client.json
else
  $KCADM update "clients/$CLIENT" --config "$CONFIG" -r ${realm} -f ${directory}/client.json
fi
$KCADM add-roles --config "$CONFIG" -r ${realm} --uusername service-account-${clientId} --cclientid realm-management --rolename manage-users
$KCADM update authentication/required-actions/UPDATE_PROFILE --config "$CONFIG" -r ${realm} -s enabled=true
$KCADM update authentication/required-actions/UPDATE_PASSWORD --config "$CONFIG" -r ${realm} -s enabled=true
`);
  let updated = contents;
  for (const [key, value] of Object.entries({ KEYCLOAK_ACCOUNT_CLIENT_ID: clientId, KEYCLOAK_ACCOUNT_CLIENT_SECRET: secret })) {
    const line = `${key}=${value}`;
    updated = new RegExp(`^${key}=.*$`, 'm').test(updated) ? updated.replace(new RegExp(`^${key}=.*$`, 'm'), line) : `${updated.trimEnd()}\n${line}\n`;
  }
  writeFileSync(envPath, updated, { mode: 0o600 });
  console.log('Local account client configured; secret saved in backend .env. Recreate the backend to load it.');
} catch {
  console.error('Local setup failed. Check that Keycloak is healthy and its bootstrap administrator credentials are still valid. No credentials were printed.');
  process.exitCode = 1;
} finally {
  try { docker(['exec', 'keycloak', 'rm', '-f', `${directory}/credentials`, `${directory}/client.json`]); docker(['exec', 'keycloak', 'rmdir', directory]); } catch { /* Container may have stopped. */ }
}
