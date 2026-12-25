// Read-only compatibility checks shared by db:init and isolated schema tests.
require('ts-node/register/transpile-only');
const { is, getTableName } = require('drizzle-orm');
const { PgTable, getTableConfig } = require('drizzle-orm/pg-core');
const schema = require('../src/database/schema');
const configs = Object.values(schema).filter(v => is(v, PgTable)).map(getTableConfig);
const canonicalType = s => s.replace(/^serial$/, 'integer').replace(/^varchar/, 'character varying').replace(/^timestamp$/, 'timestamp without time zone').replace(/^timestamp with time zone$/, 'timestamp with time zone').replace(/\s+/g, ' ').replace(/,\s+/g, ',');
async function assertCompatible(client) {
  const rows = (await client.query(`SELECT c.relname AS table_name,a.attname AS name,
    format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS not_null,
    a.atthasdef AS has_default FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
    AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped`)).rows;
  const constraints = (await client.query(`SELECT c.relname AS table_name,k.contype,k.convalidated,
    ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY AS x(num,ord)
      JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.num ORDER BY x.ord) AS columns,
    f.relname AS foreign_table,
    ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY AS x(num,ord)
      JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.num ORDER BY x.ord) AS foreign_columns,
    k.confdeltype,k.confupdtype FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_class f ON f.oid=k.confrelid
    WHERE n.nspname='public'`)).rows;
  const errors = [];
  const eq = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  const action = { 'no action': 'a', cascade: 'c', restrict: 'r', 'set null': 'n', 'set default': 'd' };
  for (const config of configs) {
    const actual = rows.filter(r => r.table_name === config.name);
    if (actual.length !== config.columns.length) errors.push(config.name + ': column count differs');
    for (const c of config.columns) {
      const a = actual.find(r => r.name === c.name);
      if (!a || a.type !== canonicalType(c.getSQLType()) || a.not_null !== c.notNull || a.has_default !== c.hasDefault)
        errors.push(config.name + '.' + c.name + ': missing/incompatible type, nullability or default');
    }
    const cs = constraints.filter(c => c.table_name === config.name);
    const required = [
      ...config.columns.filter(c => c.primary).map(c => ({ type:'p', columns:[c.name] })),
      ...config.primaryKeys.map(k => ({ type:'p', columns:k.columns.map(c=>c.name) })),
      ...config.columns.filter(c => c.isUnique).map(c => ({ type:'u', columns:[c.name] })),
      ...config.uniqueConstraints.map(k => ({ type:'u', columns:k.columns.map(c=>c.name) })),
    ];
    for (const r of required) if (!cs.some(c => c.contype===r.type && eq(c.columns,r.columns) && c.convalidated)) errors.push(config.name + ': missing primary/unique constraint on ' + r.columns.join(','));
    for (const fk of config.foreignKeys) {
      const r=fk.reference();
      if (!cs.some(c => c.contype==='f' && c.convalidated && eq(c.columns,r.columns.map(c=>c.name)) && c.foreign_table===getTableName(r.foreignTable) && eq(c.foreign_columns,r.foreignColumns.map(c=>c.name)) && c.confdeltype===action[fk.onDelete || 'no action'] && c.confupdtype===action[fk.onUpdate || 'no action'])) errors.push(config.name + ': missing/incompatible foreign key');
    }
  }
  const triggers = (await client.query(`SELECT c.relname AS table_name,t.tgname,t.tgenabled,t.tgtype,p.proname
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_proc p ON p.oid=t.tgfoid WHERE n.nspname='public' AND NOT t.tgisinternal`)).rows;
  for (const [table,name] of [['taxi_base_settlements','taxi_base_settlements_no_community_overlap'],['taxi_base_municipal_communities','taxi_base_communities_no_settlement_overlap']]) {
    if (!triggers.some(t=>t.table_name===table && t.tgname===name && ['O','A'].includes(t.tgenabled) && t.tgtype===23 && t.proname==='prevent_taxi_territory_overlap')) errors.push(table + ': missing/disabled overlap trigger');
  }
  if (errors.length) throw Error('Schema incompatible; no changes made: ' + errors.join('; '));
  return { tables: configs.length, columns: rows.filter(r=>configs.some(c=>c.name===r.table_name)).length, overlap_triggers: 2 };
}
module.exports = { assertCompatible };
