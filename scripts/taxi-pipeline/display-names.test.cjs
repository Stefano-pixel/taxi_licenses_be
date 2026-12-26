const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApproved, validateNames, normalize } = require('./display-names.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { hash } = require('./display-names.cjs');
test('all approved labels match the dedicated hashed dataset', () => {
  const { names } = loadApproved();
  assert.equal(validateNames(names).codes, 3180);
  assert.equal(names['taxi-base-0526'].display_name_en, 'Perni');
  assert.equal(names['taxi-base-39105'].display_name_el, 'Άγιος Χαράλαμπος (Ηλεία)');
});
test('normalization covers accents, case, punctuation, spaces and final sigma', () => {
  assert.equal(normalize('  ΆΓΙΟΣ, Χαράλαμπος! '), normalize('αγιοσ χαραλαμποσ'));
});
test('normalization rejects a duplicate in each language', () => {
  for (const l of ['el', 'en', 'latin']) {
    const { names } = loadApproved(), [a, b] = Object.keys(names);
    names[b]['display_name_' + l] = names[a]['display_name_' + l].normalize('NFD').replace(/\p{M}/gu, '').toUpperCase() + '!!';
    assert.throws(() => validateNames(names), /collision/);
  }
});
test('missing, blank and invalid names fail before any database connection', () => {
  for (const value of ['', ' ', '?', '\uFFFD', 'x'.repeat(256)]) {
    const { names } = loadApproved(); names[Object.keys(names)[0]].display_name_en = value;
    assert.throws(() => validateNames(names));
  }
});
test('a missing or invalid code fails before any database connection', () => {
  const { names } = loadApproved(); const [first] = Object.keys(names);
  names.bad = names[first]; delete names[first];
  assert.throws(() => validateNames(names), /Invalid base code/);
  delete names.bad; assert.throws(() => validateNames(names), /3180/);
});
test('hash tampering and an unapproved but unique label are rejected', () => {
  const parent = path.resolve('data/taxi-bases/work');
  const temp = fs.mkdtempSync(path.join(parent, 'display-names-validation-'));
  try {
    const { manifest } = loadApproved();
    for (const p of ['data/taxi-bases/display-names/manifest.json', manifest.dataset, manifest.approved_proposals, ...(manifest.amendment ? [manifest.amendment] : []), ...(manifest.national_amendment ? [manifest.national_amendment] : [])]) {
      const dest = path.join(temp, p); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(p, dest);
    }
    const file = path.join(temp, manifest.dataset), names = JSON.parse(fs.readFileSync(file, 'utf8'));
    names['taxi-base-0526'].display_name_en = 'Unapproved unique label';
    fs.writeFileSync(file, JSON.stringify(names));
    assert.throws(() => loadApproved(temp), /Dataset hash mismatch/);
    manifest.dataset_sha256 = hash(fs.readFileSync(file));
    fs.writeFileSync(path.join(temp, 'data/taxi-bases/display-names/manifest.json'), JSON.stringify(manifest));
    assert.throws(() => loadApproved(temp), /Unapproved name/);
  } finally {
    assert.equal(path.dirname(temp), parent); assert(path.basename(temp).startsWith('display-names-validation-'));
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('national abbreviations preserve each source ordinal', () => {
  const { names, manifest } = loadApproved();
  const amendment = JSON.parse(fs.readFileSync(manifest.national_amendment, 'utf8'));
  assert.equal(amendment.changes.length, 121);
  for (const c of amendment.changes) {
    const ordinal = c.source_name_el.match(/^(\d+)/)[1];
    assert(names[c.code].display_name_en.endsWith('Taxi unit ' + ordinal));
    assert.deepEqual(names[c.code], c.after);
  }
});
