// Offline, deterministic packaging. No database or documentary extraction.
require('ts-node/register/transpile-only');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { geography, referenceTables, digest, validateReferenceData } = require('../src/database/reference-data');
const naming = require('./taxi-pipeline/display-names.cjs');
const root = path.resolve(__dirname, '..');
const read = p => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8').replace(/^\uFEFF/, ''));
const hash = p => digest(fs.readFileSync(path.join(root, p)));
const provenance = {};
const data = Object.fromEntries(referenceTables.map(t => [t, []]));
for (const [table] of geography) {
  const p = `data/elstat/${table}.json`;
  data[table] = read(p);
  provenance[p] = hash(p);
}
const covered = new Set();
const owners = [];
for (const file of fs.readdirSync(path.join(root, 'data/taxi-bases/manifests')).filter(f => /^\d{2}\.json$/.test(f)).sort()) {
  const mp = 'data/taxi-bases/manifests/' + file;
  const ap = 'data/taxi-bases/approvals/' + file;
  const m = read(mp), a = read(ap);
  assert.equal(a.purpose, 'local_development', `Unapproved scope ${file}`);
  assert(a.approved_by && a.approved_at, `Missing approval ${file}`);
  assert.equal(a.regional_unit, m.regional_unit);
  assert.equal(a.hashes[mp], hash(mp), `Unapproved manifest ${file}`);
  provenance[mp] = hash(mp); provenance[ap] = hash(ap);
  for (const [table] of geography) {
    const p = `data/elstat/${table}.json`;
    // Older community-only approvals did not include settlements; subsequent
    // approvals must attest the same nationwide geographic snapshot.
    if (a.hashes[p]) assert.equal(a.hashes[p], hash(p), `Stale ELSTAT approval ${file}: ${p}`);
  }
  for (const code of m.scope) { assert(!covered.has(code), `Overlapping owner scope ${code}`); covered.add(code); }
  for (const [field, table] of [['bases','taxi_bases'],['associations','taxi_base_municipal_communities'],['settlement_associations','taxi_base_settlements']]) {
    const p = m[field];
    if (!p) { assert.equal(field, 'settlement_associations'); continue; }
    assert.equal(a.hashes[p], hash(p), `Unapproved dataset ${p}`);
    assert.equal(m.dataset_hashes[p], hash(p), `Manifest hash mismatch ${p}`);
    provenance[p] = hash(p);
    const rows = read(p);
    if (field !== 'bases') for (const r of rows) {
      const code = r.municipal_community_elstat_code ?? r.settlement_elstat_code;
      assert(m.scope.includes(code.slice(0,2)), `Wrong owner scope ${p}: ${code}`);
    }
    data[table].push(...rows);
  }
  owners.push({regional_unit:m.regional_unit, scope:m.scope, approval:ap, limitations:a.limitations});
}
assert.deepEqual([...covered].sort(), data.regional_units.map(r=>r.elstat_code).sort(), 'Missing regional ownership');
const { names, manifest: namingManifest } = naming.loadApproved(root);
if (namingManifest.amendment) provenance[namingManifest.amendment]=hash(namingManifest.amendment);
if (namingManifest.national_amendment) provenance[namingManifest.national_amendment]=hash(namingManifest.national_amendment);
for (const row of data.taxi_bases) { assert(names[row.code]); Object.assign(row, names[row.code]); }
assert.equal(data.taxi_bases.length, Object.keys(names).length);
for (const p of ['data/taxi-bases/display-names/manifest.json','data/taxi-bases/display-names/national.json','data/taxi-bases/reports/national-taxi-base-naming-proposals.json']) provenance[p]=hash(p);
for (const table of referenceTables) data[table].sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b),'en'));
validateReferenceData(data);
const bytes=JSON.stringify(data)+'\n';
const manifest={format:1,version:digest(bytes),sha256:digest(bytes),approval_scope:'local_development',documentary_status:'pending_review',counts:Object.fromEntries(referenceTables.map(t=>[t,data[t].length])),provenance,owners};
const target=path.join(root,'data/reference-data');
const outputs={'national.json':bytes,'manifest.json':JSON.stringify(manifest,null,2)+'\n'};
const check=process.argv.includes('--check');
assert(process.argv.slice(2).every(a=>a==='--check'),'Unknown argument');
if(!check) fs.mkdirSync(target,{recursive:true});
for(const [file,contents]of Object.entries(outputs)) {
  if(check) assert.equal(fs.readFileSync(path.join(target,file),'utf8'),contents,`Stale runtime package: ${file}`);
  else fs.writeFileSync(path.join(target,file),contents);
}
console.log(JSON.stringify({status:'passed',mode:check?'check':'build',version:manifest.version,counts:manifest.counts,database_access:false},null,2));
