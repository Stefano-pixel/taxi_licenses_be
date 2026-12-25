// Creates its own disposable PostgreSQL and repository copy. Never reads project .env.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),{Client}=require('pg');
const root=path.resolve(__dirname,'..'),work=path.join(root,'data/taxi-bases/work');
const temp=path.join(work,'initial-schema-test-repo'),container='taxiagora-initial-schema-test';
const database='taxiagora_initial_schema_test',port=55454,image='postgres:17.6-alpine';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
async function worker(){
 assert.equal(path.basename(process.cwd()),'initial-schema-test-repo');assert.equal(process.env.DB_HOST,'127.0.0.1');assert.equal(+process.env.DB_PORT,port);assert.equal(process.env.DB_NAME,database);
 const client=new Client({host:'127.0.0.1',port,database,user:'postgres',password:process.env.DB_PASSWORD,ssl:false});await client.connect();
 const checks=[];
 const init=(expected=0)=>{const r=spawnSync(process.execPath,['scripts/init-db.cjs'],{encoding:'utf8',windowsHide:true,timeout:60000});assert.equal(r.status,expected,(r.stdout||'')+(r.stderr||''));return {exit_code:r.status,output:(r.stdout||'')+(r.stderr||'')};};
 const snapshot=async()=>{const out={};for(const {tablename:t}of(await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows)out[t]=hash(JSON.stringify((await client.query(`SELECT to_jsonb(t)::text AS row FROM "${t}" t ORDER BY to_jsonb(t)::text COLLATE "C"`)).rows));return out;};
 const compatible=()=>require('./database-schema.cjs').assertCompatible(client);
 async function reject(sql){await client.query('SAVEPOINT invalid');await assert.rejects(()=>client.query(sql));await client.query('ROLLBACK TO invalid');}
 try{
  checks.push({name:'fresh_database_init',...init()});checks.push({name:'Drizzle_schema_alignment',...await compatible()});
  assert.equal((await client.query('SELECT count(*)::int n FROM taxi_bases')).rows[0].n,0);
  await client.query("INSERT INTO regions(id,code,elstat_code,name_el,name_en,name_latin) VALUES(1,'fixture','99','fixture','fixture','fixture'); INSERT INTO regional_units(id,region_id,code,elstat_code,name_el,name_en,name_latin) VALUES(1,1,'fixture','99','fixture','fixture','fixture'); INSERT INTO municipalities(id,regional_unit_id,code,elstat_code,name_el,name_en,name_latin) VALUES(1,1,'fixture','9999','fixture','fixture','fixture'); INSERT INTO municipal_units(id,municipality_id,code,elstat_code,name_el,name_en,name_latin) VALUES(1,1,'fixture','999999','fixture','fixture','fixture'); INSERT INTO municipal_communities(id,municipal_unit_id,code,elstat_code,name_el,name_en,name_latin) VALUES(1,1,'fixture','99999999','fixture','fixture','fixture'); INSERT INTO settlements(id,municipal_community_id,code,elstat_code,name_el,name_en,name_latin) VALUES(1,1,'fixture','9999999901','fixture','fixture','fixture'); INSERT INTO taxi_bases(id,code,name_el,name_en,name_latin,display_name_el,display_name_en,display_name_latin) VALUES(1,'fixture1','original','original','original','display','display','display'),(2,'fixture2','other','other','other',null,null,null)");
  const before=await snapshot();checks.push({name:'repeat_init_preserves_data_ids_and_timestamps',...init()});assert.deepEqual(await snapshot(),before);
  await client.query('BEGIN');
  await client.query('INSERT INTO taxi_base_municipal_communities(taxi_base_id,municipal_community_id) VALUES(1,1)');
  await reject('INSERT INTO taxi_base_settlements(taxi_base_id,settlement_id) VALUES(2,1)');await client.query('ROLLBACK');checks.push({name:'whole_community_blocks_settlement',passed:true});
  await client.query('BEGIN');await client.query('INSERT INTO taxi_base_settlements(taxi_base_id,settlement_id) VALUES(1,1)');
  await reject('INSERT INTO taxi_base_municipal_communities(taxi_base_id,municipal_community_id) VALUES(2,1)');
  await reject('INSERT INTO taxi_base_settlements(taxi_base_id,settlement_id) VALUES(2,1)');
  await reject('INSERT INTO taxi_base_settlements(taxi_base_id,settlement_id) VALUES(999,999)');await client.query('ROLLBACK');checks.push({name:'settlement_blocks_community_and_duplicate_and_invalid_FK',passed:true});
  await client.query('ALTER TABLE taxi_base_settlements DISABLE TRIGGER taxi_base_settlements_no_community_overlap');checks.push({name:'disabled_trigger_rejected_without_repair',...init(1)});assert.deepEqual(await snapshot(),before);await client.query('ALTER TABLE taxi_base_settlements ENABLE TRIGGER taxi_base_settlements_no_community_overlap');
  await client.query('ALTER TABLE taxi_bases DROP COLUMN display_name_latin');checks.push({name:'missing_column_rejected_without_repair',...init(1)});assert(!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_name='taxi_bases' AND column_name='display_name_latin'")).rowCount);
  await client.query('ALTER TABLE taxi_bases ADD COLUMN display_name_latin varchar(255)');
  await client.query('BEGIN');await client.query('ALTER TABLE taxi_bases ALTER COLUMN display_name_latin TYPE text');await assert.rejects(compatible,/incompatible/);await client.query('ROLLBACK');checks.push({name:'wrong_column_type_rejected',passed:true});
  // A separate database verifies the refusal to initialize over unrelated existing data.
  await client.query('CREATE DATABASE taxiagora_partial_schema_test');
  const partial=new Client({host:'127.0.0.1',port,database:'taxiagora_partial_schema_test',user:'postgres',password:process.env.DB_PASSWORD});await partial.connect();
  try{await partial.query('CREATE TABLE sentinel(value text); INSERT INTO sentinel VALUES (\'keep\')');const r=spawnSync(process.execPath,['scripts/init-db.cjs'],{env:{...process.env,DB_NAME:'taxiagora_partial_schema_test'},encoding:'utf8',windowsHide:true});assert.equal(r.status,1);assert.deepEqual((await partial.query('SELECT * FROM sentinel')).rows,[{value:'keep'}]);assert.equal((await partial.query("SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'")).rows[0].n,1);checks.push({name:'partial_schema_rejected_and_sentinel_preserved',passed:true});}finally{await partial.end();}
  fs.writeFileSync('initial-schema-worker.json',JSON.stringify({status:'passed',checks},null,2));
 }finally{await client.end();}
}
async function main(){
 const password=crypto.randomBytes(24).toString('hex');const env={...process.env,NODE_ENV:'development',DB_HOST:'127.0.0.1',DB_PORT:String(port),DB_NAME:database,DB_USER:'postgres',DB_PASSWORD:password,DB_SSL:'false'};delete env.DATABASE_URL;delete env.TEST_DATABASE_URL;delete env.DB_SSL_CA_FILE;
 const report={project_database_access:false,production_database_access:false,image,database,port,steps:[],status:'running',schema_sha256:hash(fs.readFileSync('database-schema.sql'))};let created=false,started=false;
 const run=(exe,args,command,timeout=240000)=>{const r=spawnSync(exe,args,{cwd:temp,env,encoding:'utf8',windowsHide:true,timeout,maxBuffer:40*1024*1024});const output=((r.stdout||'')+(r.stderr||'')).split(password).join('[REDACTED]');report.steps.push({command,exit_code:r.status,output});console.log(command+': '+r.status);assert.equal(r.status,0,output.slice(-4000));};
 try{
  assert(!fs.existsSync(temp),'Temporary path exists; inspect first');fs.mkdirSync(temp,{recursive:true});created=true;
  for(const p of ['src','test','package.json','tsconfig.json','database-schema.sql','scripts/init-db.cjs','scripts/database-schema.cjs','scripts/test-initial-schema.cjs']){const to=path.join(temp,p);fs.mkdirSync(path.dirname(to),{recursive:true});fs.cpSync(path.join(root,p),to,{recursive:true});}
  fs.symlinkSync(path.join(root,'node_modules'),path.join(temp,'node_modules'),'junction');fs.writeFileSync(path.join(temp,'.docker.env'),`POSTGRES_USER=postgres\nPOSTGRES_PASSWORD=${password}\nPOSTGRES_DB=${database}\n`);
  run('docker',['run','--name',container,'--env-file',path.join(temp,'.docker.env'),'-p',`127.0.0.1:${port}:5432`,'-d',image],'start owned temporary PostgreSQL');started=true;
  let ready=false;for(let i=0;i<60;i++){if(spawnSync('docker',['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d',database],{windowsHide:true}).status===0){ready=true;break;}await new Promise(r=>setTimeout(r,500));}assert(ready);
  run(process.execPath,['scripts/test-initial-schema.cjs','--worker'],'initial schema, repeat initialization, rejection and territorial constraint tests');report.checks=JSON.parse(fs.readFileSync(path.join(temp,'initial-schema-worker.json'),'utf8')).checks;
  run('docker',['exec',container,'createdb','-U','postgres','taxiagora_schema_persistence_test'],'create separate persistence test database');env.TEST_DATABASE_URL=`postgresql://postgres:${password}@127.0.0.1:${port}/taxiagora_schema_persistence_test`;
  run('cmd.exe',['/d','/s','/c','npm run test:db'],'npm run test:db (isolated)');report.status='passed';
 }catch(e){report.status='failed';report.error=e.message.split(password).join('[REDACTED]');process.exitCode=1;}
 finally{
  if(started){const r=spawnSync('docker',['rm','-f','-v',container],{encoding:'utf8',windowsHide:true});report.container_removed=r.status===0;if(r.status!==0){report.status='failed';process.exitCode=1;}}
  if(created){assert.equal(path.dirname(path.resolve(temp)),path.resolve(work));assert.equal(path.basename(temp),'initial-schema-test-repo');const link=path.join(temp,'node_modules');if(fs.existsSync(link)){assert(fs.lstatSync(link).isSymbolicLink());fs.unlinkSync(link);}fs.rmSync(temp,{recursive:true,force:true});report.copy_removed=!fs.existsSync(temp);}
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});fs.writeFileSync(path.join(root,'artifacts/initial-schema-tests.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({status:report.status,error:report.error,cleanup:report.container_removed}));
 }
}
(process.argv[2]==='--worker'?worker():main()).catch(e=>{console.error(e);process.exitCode=1;});
