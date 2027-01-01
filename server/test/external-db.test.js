import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, existsSync, readFileSync, writeFileSync, writeSync, rmSync } from 'node:fs';
import {createHash} from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseManagedUrl,managedConfig,validateRole,checkManaged,dumpEnvironment,dumpPasswordLine,dumpManaged,assertEmptyManaged,restoreManaged } from '../src/external-db.js';
const uri=(user,pw)=>'postgresql://'+user+':'+encodeURIComponent(pw)+'@db.example.test:5432/healkap?sslmode=verify-full&sslrootcert=%2Fetc%2Fhealkap%2Fca.crt';
const env={HK_DB_MODE:'external',HK_DB_EXPECTED_MAJOR:'18',HK_APP_DB_ROLE:'healkap_app',HK_DATABASE_URL:uri('healkap_app','A:synthetic'),HK_MIGRATE_DATABASE_URL:uri('healkap_owner','B\\synthetic')};
const base={database:'healkap',version:180001,encoding:'UTF8',unicode_case:true,tls:true,rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolbypassrls:false,schema_create:false,database_create:false,owner_member:false,other_objects:12};
test('external URL rejects weak/no TLS, overrides, local host and same role',()=>{
 const c=managedConfig(env);
 assert.equal(c.major,18);
 assert.equal(c.owner.user,'healkap_owner');
 for(const u of [env.HK_DATABASE_URL.replace('verify-full','require'),env.HK_DATABASE_URL.replace('&sslrootcert=%2Fetc%2Fhealkap%2Fca.crt',''),env.HK_DATABASE_URL+'&host=attacker.test',env.HK_DATABASE_URL.replace('db.example.test','localhost')])assert.throws(()=>parseManagedUrl(u));
 assert.throws(()=>managedConfig({...env,HK_MIGRATE_DATABASE_URL:env.HK_DATABASE_URL}));
 assert.throws(()=>managedConfig({...env,HK_DB_MODE:'local'}));
});
test('role checks require encrypted connections, exact major, owner and limited app',async()=>{
 const c=managedConfig(env);
 validateRole({...base,role:c.app.user},c.app,{major:18});
 validateRole({...base,role:c.owner.user,schema_create:true,owner_member:true,other_objects:0},c.owner,{major:18,owner:true});
 for(const bad of [{tls:false},{version:170000},{encoding:'SQL_ASCII'},{unicode_case:false},{rolsuper:true},{schema_create:true},{owner_member:true},{database_create:true}])assert.throws(()=>validateRole({...base,...bad,role:c.app.user},c.app,{major:18}));
 assert.throws(()=>validateRole({...base,role:c.owner.user,schema_create:true},c.owner,{major:18,owner:true}));
 let closed=0;
 const poolFactory=url=>({query:async()=>({rows:[url===c.appUrl?{...base,role:c.app.user}:{...base,role:c.owner.user,schema_create:true,other_objects:0}]}),end:async()=>{closed++;}});
 await checkManaged(env,{poolFactory});assert.equal(closed,2);
});
test('dump uses private passfile and no secrets in subprocess arguments; failures remove partial file',async()=>{
 const c=managedConfig(env),d=mkdtempSync(join(tmpdir(),'hk-dump-test-'));
 try{
  const out=join(d,'dump');
  const e=dumpEnvironment(c.owner,'/safe/pgpass',{PGPASSWORD:'LEAK',PGHOSTADDR:'wrong',HK_HMAC_KEY:'secret',OPENAI_API_KEY:'secret',PATH:'/bin'});
  assert.equal(e.PGHOST,'db.example.test');assert.equal(e.PGSSLMODE,'verify-full');assert.equal(e.PGPASSWORD,undefined);assert.equal(e.HK_HMAC_KEY,undefined);assert.equal(e.OPENAI_API_KEY,undefined);
  assert.match(dumpPasswordLine(c.app),/A\\:synthetic/);
  let passFile;
  const spawn=(cmd,args,opts)=>{
    assert.equal(cmd,'pg_dump');
    if(args[0]==='--version')return {status:0,stdout:'pg_dump (PostgreSQL) 18.1'};
    assert.deepEqual(args,['--format=custom']);
    passFile=opts.env.PGPASSFILE;assert.equal(statSync(passFile).mode&0o777,0o600);assert.equal(readFileSync(passFile,'utf8'),dumpPasswordLine(c.owner));assert.equal(opts.env.PGPASSWORD,undefined);
    writeSync(opts.stdio[1],Buffer.from('synthetic dump'));
    return {status:0};
  };
  await dumpManaged(env,out,{spawn,check:async()=>c});
  assert.equal(readFileSync(out,'utf8'),'synthetic dump');assert.equal(statSync(out).mode&0o777,0o600);assert.equal(existsSync(passFile),false);
  await assert.rejects(()=>dumpManaged(env,out,{spawn,check:async()=>c}),/dump_path/);
  const bad=join(d,'failed');
  await assert.rejects(()=>dumpManaged(env,bad,{check:async()=>c,spawn:(cmd,args,opts)=>{if(args[0]==='--version')return {status:0,stdout:'pg_dump (PostgreSQL) 18.1'};writeSync(opts.stdio[1],Buffer.from('partial'));return {status:1};}}),/external_dump_failed/);
  assert.equal(existsSync(bad),false);
  await assert.rejects(()=>dumpManaged(env,join(d,'older'),{check:async()=>c,spawn:()=>({status:0,stdout:'pg_dump (PostgreSQL) 16.1'})}),/version_too_old/);
 }finally{rmSync(d,{recursive:true,force:true});}
});

test('managed restore requires explicit empty target, verified digest, no destructive flags',async()=>{
 const c=managedConfig(env),d=mkdtempSync(join(tmpdir(),'hk-restore-test-')),f=join(d,'verified.dump');
 try{
  const b=Buffer.from('synthetic authenticated dump');writeFileSync(f,b,{mode:0o600});
  const options={targetHost:c.owner.host,targetDatabase:c.owner.database,expectedSha:createHash('sha256').update(b).digest('hex'),confirmed:true};
  let emptyCalled=0,restored=0,pass;
  const deps={check:async()=>c,empty:async()=>{emptyCalled++;},spawn:(cmd,args,opts)=>{
    assert.equal(cmd,'pg_restore');
    if(args[0]==='--version')return {status:0,stdout:'pg_restore (PostgreSQL) 18.1'};
    assert.equal(emptyCalled,1);
    assert.deepEqual(args,['--single-transaction','--exit-on-error','--no-owner','--no-privileges','--dbname=healkap',f]);
    pass=opts.env.PGPASSFILE;assert.equal(statSync(pass).mode&0o777,0o600);restored++;return {status:0};
  }};
  for(const bad of [{confirmed:false},{targetDatabase:'wrong'},{expectedSha:'0'.repeat(64)}])await assert.rejects(()=>restoreManaged(env,f,{...options,...bad},deps));
  await assert.rejects(()=>restoreManaged(env,f,options,{...deps,empty:async()=>{throw Error('occupied')}}),/occupied/);
  assert.equal(restored,0);
  await restoreManaged(env,f,options,deps);
  assert.equal(restored,1);assert.equal(existsSync(pass),false);
  await assert.rejects(()=>assertEmptyManaged(c,{poolFactory:()=>({query:async()=>({rows:[{occupied:true}]}),end:async()=>{}})}),/not_empty/);
 }finally{rmSync(d,{recursive:true,force:true});}
});
