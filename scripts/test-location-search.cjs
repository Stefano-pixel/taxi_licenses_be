// Own disposable container only; never loads .env or touches Compose services.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const container='taxiagora-location-search-test',image='postgres:17.6-alpine';
const temp=path.join(root,'artifacts/location-search-test');
const report={project_database_access:false,production_database_access:false,image,results:[]};
let started=false,created=false;
const password=crypto.randomBytes(24).toString('hex');
const env={...process.env,NODE_ENV:'test',TEST_DATABASE_URL:`postgresql://postgres:${password}@127.0.0.1:55456/taxiagora_location_test`};
delete env.DATABASE_URL;
env.LOCATION_FRONTEND_DIST=path.resolve(process.argv[2] || path.join(root,'../taxi_licenses_fe/dist'));
function run(exe,args,label){const r=spawnSync(exe,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:20000000});const output=((r.stdout||'')+(r.stderr||'')).split(password).join('[REDACTED]');report.results.push({command:label,exit_code:r.status,output});console.log(label+': '+r.status);assert.equal(r.status,0,output.slice(-8000));}
async function main(){
 try{
  assert(!fs.existsSync(temp),'Test directory exists; inspect first');fs.mkdirSync(temp,{recursive:true});created=true;
  fs.writeFileSync(path.join(temp,'docker.env'),`POSTGRES_USER=postgres\nPOSTGRES_PASSWORD=${password}\nPOSTGRES_DB=taxiagora_location_test\n`);
  run('docker',['run','--name',container,'--env-file',path.join(temp,'docker.env'),'-p','127.0.0.1:55456:5432','-d',image],'start isolated PostgreSQL');started=true;
  let ready=false;for(let i=0;i<60;i++){if(spawnSync('docker',['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d','taxiagora_location_test'],{windowsHide:true}).status===0){ready=true;break;}await new Promise(r=>setTimeout(r,500));}assert(ready);
  const args=['node_modules/jest/bin/jest.js','--config','test/jest-location-db.json','--runInBand'];
  run(process.execPath,args,'location-search PostgreSQL integration tests');report.status='passed';
 }catch(e){report.status='failed';report.error=e.message.split(password).join('[REDACTED]');process.exitCode=1;}
 finally{
  if(started){report.container_removed=spawnSync('docker',['rm','-f','-v',container],{encoding:'utf8',windowsHide:true}).status===0;if(!report.container_removed){report.status='failed';process.exitCode=1;}}
  if(created){assert.equal(path.resolve(temp),path.join(root,'artifacts/location-search-test'));fs.rmSync(temp,{recursive:true,force:true});}
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});fs.writeFileSync(path.join(root,'artifacts/location-search-integration.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({status:report.status,container_removed:report.container_removed}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
