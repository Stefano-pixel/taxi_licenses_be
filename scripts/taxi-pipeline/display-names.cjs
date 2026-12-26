// Explicit offline population only. Never imported by the application runtime.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const H = 'data/taxi-bases/';
const languages = ['el', 'en', 'latin'];
const schemaFile = 'database-schema.sql';
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const jsonHash = value => hash(JSON.stringify(value));
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const save = (p, value) => fs.writeFileSync(p, JSON.stringify(value, null, 2) + '\n');
const normalize = s => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ').replace(/[^\p{L}\p{N}]/gu, '');
function validateNames(names) {
  assert.equal(Object.keys(names).length, 3180, 'Expected exactly 3180 codes');
  const seen = Object.fromEntries(languages.map(l => [l, new Map()]));
  for (const [code, row] of Object.entries(names)) {
    assert(/^taxi-base-\d+$/.test(code), 'Invalid base code');
    assert.deepEqual(Object.keys(row).sort(), languages.map(l => 'display_name_' + l).sort());
    for (const lang of languages) {
      const name = row['display_name_' + lang];
      assert(typeof name === 'string' && name.trim() === name && name.length && [...name].length <= 255, 'Empty, untrimmed or oversized display name');
      assert(!/[?\uFFFD\p{Cc}]/u.test(name), 'Invalid display-name character');
      const key = normalize(name);
      assert(key, 'Empty normalized name');
      assert(!seen[lang].has(key), `Normalized ${lang} collision: ${seen[lang].get(key)} / ${code}`);
      seen[lang].set(key, code);
    }
  }
  return { codes: Object.keys(names).length, normalized_unique: { el: true, en: true, latin: true } };
}
function loadApproved(root = process.cwd()) {
  const manifest = read(path.join(root, H, 'display-names/manifest.json'));
  assert.equal(manifest.scope, 'local_development');
  assert.equal(manifest.approval_status, 'user_approved_for_local_development');
  assert.equal(manifest.approved_by, 'user');
  assert.equal(manifest.dataset, H + 'display-names/national.json');
  assert.equal(manifest.approved_proposals, H + 'reports/national-taxi-base-naming-proposals.json');
  const bytes = fs.readFileSync(path.join(root, manifest.dataset));
  assert.equal(hash(bytes), manifest.dataset_sha256, 'Dataset hash mismatch');
  const proposalBytes = fs.readFileSync(path.join(root, manifest.approved_proposals));
  assert.equal(hash(proposalBytes), manifest.approved_proposals_sha256, 'Approved proposals hash mismatch');
  const names = JSON.parse(bytes), proposals = JSON.parse(proposalBytes).proposals;
  validateNames(names);
  assert.equal(proposals.length, 3180);
  assert.equal(new Set(proposals.map(p => p.code)).size, 3180);
  if (manifest.amendment) {
    assert.equal(manifest.amendment, H + 'display-names/xanthi-amendment.json');
    const amendmentBytes = fs.readFileSync(path.join(root, manifest.amendment));
    assert.equal(hash(amendmentBytes), manifest.amendment_sha256, 'Amendment hash mismatch');
    const amendment = JSON.parse(amendmentBytes);
    assert.equal(amendment.scope, 'local_development');
    assert.equal(amendment.approved_by, 'user');
    assert.equal(amendment.changes.length, 10);
    const codes = amendment.changes.map(c => c.code);
    assert.equal(new Set(codes).size, 10);
    assert(codes.every(code => /^taxi-base-06(0[1-9]|10)$/.test(code)), 'Only Xanthi naming changes are approved');
    for (const change of amendment.changes) {
      const proposal = proposals.find(p => p.code === change.code);
      assert(proposal, 'Missing amended code');
      for (const lang of languages) {
        assert.equal(change.before['display_name_' + lang], proposal.proposed[lang], 'Amendment baseline mismatch');
        proposal.proposed[lang] = change.after['display_name_' + lang];
      }
    }
  }
  if (manifest.national_amendment) {
    assert.equal(manifest.national_amendment, H + 'display-names/national-abbreviation-amendment.json');
    const bytes = fs.readFileSync(path.join(root, manifest.national_amendment));
    assert.equal(hash(bytes), manifest.national_amendment_sha256, 'National amendment hash mismatch');
    const amendment = JSON.parse(bytes);
    assert.equal(amendment.scope, 'local_development');
    assert.equal(amendment.approved_by, 'user');
    assert.equal(new Set(amendment.changes.map(c => c.code)).size, amendment.changes.length);
    for (const change of amendment.changes) {
      const p = proposals.find(p => p.code === change.code);
      assert(p, 'Missing amended code');
      assert.equal(change.source_name_el, p.original.el);
      const ordinal = p.original.el.match(/^(\d+)[Ηη] /)?.[1];
      assert(ordinal && p.original.el.includes('ΜΟΝΑΔΑ'), 'Expected source administrative unit');
      const expected = {
        el: p.proposed.el.replace(/ – Έδρα \d+$/, ' · ' + ordinal + 'η μονάδα Ε.Δ.Χ.'),
        en: p.proposed.en.replace(/ – Seat \d+$/, ' · Taxi unit ' + ordinal),
        latin: p.proposed.latin.replace(/ – Edra \d+$/, ' · Monada E.D.CH. ' + ordinal),
      };
      for (const lang of languages) {
        assert.equal(change.before['display_name_' + lang], p.proposed[lang], 'National amendment baseline mismatch');
        assert.notEqual(expected[lang], p.proposed[lang], 'Expected generic numbered label');
        assert.equal(change.after['display_name_' + lang], expected[lang], 'Invalid source-derived abbreviation');
        p.proposed[lang] = expected[lang];
      }
    }
  }
  for (const p of proposals) {
    assert(names[p.code], 'Unknown/missing approved code');
    for (const lang of languages) assert.equal(names[p.code]['display_name_' + lang], p.proposed[lang], 'Unapproved name');
  }
  return { manifest, names, proposals, root };
}
function protectedFiles() {
  const before = read(H + 'work/national-naming-implementation/protected-before.json');
  for (const [p, digest] of Object.entries(before)) assert.equal(hash(fs.readFileSync(p)), digest, 'Protected file changed: ' + p);
  return { count: Object.keys(before).length, changed: [] };
}
function implementationHashes() {
  const paths = [schemaFile, 'src/database/schema/taxi-bases.schema.ts', 'src/taxi-bases/taxi-bases.service.ts', 'src/taxi-bases/taxi-bases.controller.ts', 'src/taxi-bases/taxi-bases.service.spec.ts', H + 'display-names/national.json', H + 'display-names/manifest.json', H + 'reports/national-taxi-base-naming-proposals.json', ...fs.readdirSync('scripts/taxi-pipeline').filter(p => /^(display-names|run-display-names|test-display-names)/.test(p)).map(p => 'scripts/taxi-pipeline/' + p)];
  const manifest = read(H + 'display-names/manifest.json');
  if (manifest.amendment) paths.push(manifest.amendment);
  if (manifest.national_amendment) paths.push(manifest.national_amendment);
  return Object.fromEntries(paths.sort().map(p => [p, hash(fs.readFileSync(p))]));
}
const quote = name => '"' + name.replace(/"/g, '""') + '"';
async function tableNames(client) {
  return (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r => r.tablename);
}
async function protectedSnapshot(client) {
  // PostgreSQL serializes exact timestamps, including microseconds; Node Date would lose precision.
  // No personal data is saved: only row counts and a SHA-256 per complete table.
  const result = {};
  for (const table of await tableNames(client)) {
    const value = table === 'taxi_bases' ? "to_jsonb(t) - 'display_name_el' - 'display_name_en' - 'display_name_latin'" : 'to_jsonb(t)';
    const rows = (await client.query(`SELECT (${value})::text AS value FROM public.${quote(table)} t ORDER BY (${value})::text COLLATE "C"`)).rows;
    result[table] = { count: rows.length, sha256: jsonHash(rows.map(r => r.value)) };
  }
  return result;
}
async function displaySnapshot(client) {
  const rows = (await client.query('SELECT code,display_name_el,display_name_en,display_name_latin FROM public.taxi_bases ORDER BY code')).rows;
  return { count: rows.length, sha256: jsonHash(rows) };
}
async function territorialIntegrity(client) {
  const checks = {};
  const queries = {
    duplicate_base_codes: 'SELECT code FROM taxi_bases GROUP BY code HAVING count(*)>1',
    duplicate_community_assignments: 'SELECT municipal_community_id FROM taxi_base_municipal_communities GROUP BY municipal_community_id HAVING count(*)>1',
    duplicate_settlement_assignments: 'SELECT settlement_id FROM taxi_base_settlements GROUP BY settlement_id HAVING count(*)>1',
    community_settlement_overlap: 'SELECT s.id FROM taxi_base_settlements l JOIN settlements s ON s.id=l.settlement_id JOIN taxi_base_municipal_communities c ON c.municipal_community_id=s.municipal_community_id',
    invalid_community_links: 'SELECT l.taxi_base_id FROM taxi_base_municipal_communities l LEFT JOIN taxi_bases b ON b.id=l.taxi_base_id LEFT JOIN municipal_communities c ON c.id=l.municipal_community_id WHERE b.id IS NULL OR c.id IS NULL',
    invalid_settlement_links: 'SELECT l.taxi_base_id FROM taxi_base_settlements l LEFT JOIN taxi_bases b ON b.id=l.taxi_base_id LEFT JOIN settlements s ON s.id=l.settlement_id WHERE b.id IS NULL OR s.id IS NULL',
    unassociated_bases: 'SELECT b.id FROM taxi_bases b WHERE NOT EXISTS(SELECT 1 FROM taxi_base_municipal_communities l WHERE l.taxi_base_id=b.id) AND NOT EXISTS(SELECT 1 FROM taxi_base_settlements l WHERE l.taxi_base_id=b.id)',
  };
  for (const [k, q] of Object.entries(queries)) { checks[k] = (await client.query(q)).rowCount; assert.equal(checks[k], 0, k); }
  return checks;
}
async function populate(client, approved, { allowedCodes } = {}) {
  // The caller must verify the container/destination before opening this connection.
  const { names, proposals, root } = approved;
  validateNames(names);
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL lock_timeout='10s'");
    await client.query("SET LOCAL statement_timeout='60s'");
    await client.query('SELECT pg_advisory_xact_lock(76124025,3180)');
    // Freeze all application rows while proving that only the three new columns change.
    const tables = await tableNames(client);
    await client.query('LOCK TABLE ' + tables.map(t => 'public.' + quote(t)).join(',') + ' IN SHARE ROW EXCLUSIVE MODE');
    const before = await protectedSnapshot(client);
    if (allowedCodes) {
      const current = (await client.query('SELECT code,display_name_el,display_name_en,display_name_latin FROM public.taxi_bases')).rows;
      for (const { code, ...value } of current)
        if (!allowedCodes.includes(code)) assert.deepEqual(value, names[code], 'Display-name drift outside authorized scope: ' + code);
    }
    const db = (await client.query('SELECT id,code,name_el,name_en,name_latin FROM public.taxi_bases ORDER BY code')).rows;
    assert.equal(db.length, 3180, 'Database base count mismatch');
    const expected = new Map(proposals.map(p => [p.code, p]));
    for (const row of db) {
      const p = expected.get(row.code);
      assert(p, 'Unexpected database base code');
      assert.equal(row.id, p.id, 'Original ID changed');
      for (const lang of languages) assert.equal(row['name_' + lang], p.original[lang], 'Original name changed');
    }
    const columns = (await client.query("SELECT column_name,data_type,character_maximum_length,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='taxi_bases' AND column_name LIKE 'display_name_%' ORDER BY column_name")).rows;
    assert.equal(columns.length, 3);
    for (const c of columns) { assert.equal(c.data_type, 'character varying'); assert.equal(c.character_maximum_length, 255); assert.equal(c.is_nullable, 'YES'); }
    const records = Object.entries(names).map(([code, n]) => ({ code, ...n }));
    const updated = await client.query(`UPDATE public.taxi_bases AS b SET display_name_el=n.display_name_el, display_name_en=n.display_name_en, display_name_latin=n.display_name_latin
      FROM jsonb_to_recordset($1::jsonb) AS n(code text,display_name_el text,display_name_en text,display_name_latin text)
      WHERE b.code=n.code AND (b.display_name_el,b.display_name_en,b.display_name_latin) IS DISTINCT FROM (n.display_name_el,n.display_name_en,n.display_name_latin)`, [JSON.stringify(records)]);
    const actual = (await client.query('SELECT code,display_name_el,display_name_en,display_name_latin FROM public.taxi_bases')).rows;
    const mapped = Object.fromEntries(actual.map(({ code, ...rest }) => [code, rest]));
    validateNames(mapped);
    assert.deepEqual(mapped, names, 'Stored display names differ from approved dataset');
    const after = await protectedSnapshot(client);
    assert.deepEqual(after, before, 'Protected data, IDs or timestamps changed');
    const display = await displaySnapshot(client);
    await client.query('COMMIT');
    return { status: 'passed', transaction_committed: true, updated_rows: updated.rowCount, bases: actual.length, protected_before: before, protected_after: after, protected_unchanged: true, display, columns };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}
module.exports = { hash, jsonHash, read, save, normalize, validateNames, loadApproved, protectedFiles, implementationHashes, protectedSnapshot, displaySnapshot, territorialIntegrity, populate, schemaFile, languages };
