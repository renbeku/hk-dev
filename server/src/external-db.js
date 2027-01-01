// Explicit managed PostgreSQL mode. No role/database creation, no schema change,
// no credentials in arguments/logs; usable as a read-only preflight or pg_dump.
import { createHash } from 'node:crypto';
import { createReadStream,lstatSync } from 'node:fs';
import { makePool } from './db.js';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync, openSync, closeSync, fsyncSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const fail=code=>{throw new Error(code)};
const clean=s=>{if(!s||/[\x00\r\n]/.test(s))fail('invalid_db_connection');return s;};
export function parseManagedUrl(value){
  let u;
  try{u=new URL(value);}catch{fail('invalid_db_connection');}
  if(!['postgres:','postgresql:'].includes(u.protocol)||u.hash||!u.hostname||['localhost','127.0.0.1','[::1]'].includes(u.hostname))fail('invalid_db_connection');
  const keys=[...u.searchParams.keys()];
  if(keys.length!==new Set(keys).size||keys.some(k=>!['sslmode','sslrootcert'].includes(k))||u.searchParams.get('sslmode')!=='verify-full')fail('db_tls_verify_full_required');
  const ca=clean(u.searchParams.get('sslrootcert'));
  if(!isAbsolute(ca))fail('db_ca_path_required');
  let user,password,database;
  try{user=clean(decodeURIComponent(u.username));password=clean(decodeURIComponent(u.password));database=clean(decodeURIComponent(u.pathname.slice(1)));}catch{fail('invalid_db_connection');}
  const port=Number(u.port||5432);
  if(!/^[a-z_][a-z0-9_]*$/.test(user)||!/^[a-z_][a-z0-9_]*$/.test(database)||!Number.isInteger(port)||port<1||port>65535)fail('invalid_db_connection');
  return {host:u.hostname,port:String(port),database,user,password,ca};
}
export function managedConfig(env){
  if(env.HK_DB_MODE!=='external'||!/^\d{2}$/.test(env.HK_DB_EXPECTED_MAJOR||''))fail('db_external_mode_required');
  const app=parseManagedUrl(env.HK_DATABASE_URL),owner=parseManagedUrl(env.HK_MIGRATE_DATABASE_URL);
  if(app.host!==owner.host||app.port!==owner.port||app.database!==owner.database||app.ca!==owner.ca||app.user===owner.user||app.password===owner.password||app.user!==(env.HK_APP_DB_ROLE||'healkap_app'))fail('db_role_configuration_mismatch');
  return {app,owner,major:Number(env.HK_DB_EXPECTED_MAJOR),appUrl:env.HK_DATABASE_URL,ownerUrl:env.HK_MIGRATE_DATABASE_URL};
}
const roleQuery=`SELECT current_user AS role,current_database() AS database,
  current_setting('server_version_num')::int AS version,current_setting('server_encoding') AS encoding,
  (lower('Север')='север' AND lower('É')='é' AND lower('Ա')='ա') AS unicode_case,
  coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()),false) AS tls,
  r.rolsuper,r.rolcreaterole,r.rolcreatedb,r.rolbypassrls,
  has_schema_privilege(current_user,'public','CREATE') AS schema_create,
  has_database_privilege(current_user,current_database(),'CREATE') AS database_create,
  pg_has_role(current_user,$1,'MEMBER') AS owner_member,
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m') AND c.relowner<>r.oid) AS other_objects
 FROM pg_roles r WHERE r.rolname=current_user`;
export function validateRole(r,expected,{major,owner=false}){
  if(!r||r.role!==expected.user||r.database!==expected.database||Math.floor(r.version/10000)!==major||r.tls!==true)fail('db_role_or_tls_verification_failed');
  if(r.encoding!=='UTF8'||r.unicode_case!==true)fail('db_unicode_locale_required');
  if(r.rolsuper||r.rolcreaterole||r.rolcreatedb||r.rolbypassrls)fail('db_role_overprivileged');
  if(owner&&(!r.schema_create||r.other_objects!==0))fail('db_owner_cannot_migrate');
  if(!owner&&(r.schema_create||r.database_create||r.owner_member))fail('db_app_overprivileged');
}
export async function checkManaged(env,{poolFactory=makePool}={}){
  const c=managedConfig(env);
  const app=poolFactory(c.appUrl),owner=poolFactory(c.ownerUrl);
  try{
    const a=(await app.query(roleQuery,[c.owner.user])).rows[0],o=(await owner.query(roleQuery,[c.owner.user])).rows[0];
    validateRole(a,c.app,{major:c.major});validateRole(o,c.owner,{major:c.major,owner:true});
    return c;
  }finally{await Promise.allSettled([app.end(),owner.end()]);}
}
const passwordField=s=>String(s).replace(/[\\:]/g,'\\$&');
export function dumpEnvironment(conf,passfile,env=process.env){
  // Strip inherited libpq overrides (PGSERVICE, PGPASSWORD, PGHOSTADDR, etc.).
  const safe=Object.fromEntries(Object.entries(env).filter(([k])=>['PATH','LANG','LC_ALL','TZ'].includes(k)));
  return {...safe,PGHOST:conf.host,PGPORT:conf.port,PGDATABASE:conf.database,PGUSER:conf.user,PGSSLMODE:'verify-full',PGSSLROOTCERT:conf.ca,PGPASSFILE:passfile,PGCONNECT_TIMEOUT:'15'};
}
export function dumpPasswordLine(conf){return [conf.host,conf.port,conf.database,conf.user,conf.password].map(passwordField).join(':')+'\n';}
export function clientMajor(spawn=spawnSync,tool='pg_dump'){
  if(!['pg_dump','pg_restore'].includes(tool))fail('invalid_client_tool');
  const r=spawn(tool,['--version'],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
  const m=/\bPostgreSQL\)?\s+(\d+)\./.exec(r.stdout||'');
  if(r.status!==0||!m)fail('postgres_client_unavailable');
  return Number(m[1]);
}
export async function dumpManaged(env,out,{spawn=spawnSync,check=checkManaged,snapshot=null}={}){
  if(!isAbsolute(out)||existsSync(out))fail('dump_path_must_be_new_absolute_file');
  if(snapshot!==null&&!/^[0-9A-F]{8}-[0-9A-F]{8}-[0-9]+$/i.test(snapshot))fail('invalid_pg_snapshot');
  const c=await check(env);
  if(clientMajor(spawn)<c.major)fail('pg_dump_version_too_old');
  const d=mkdtempSync(join(tmpdir(),'hk-pgpass-')),pass=join(d,'pgpass');
  try{
    writeFileSync(pass,dumpPasswordLine(c.owner),{mode:0o600,flag:'wx'});
    const fd=openSync(out,'wx',0o600);
    let success=false;
    try{
      const r=spawn('pg_dump',['--format=custom',...(snapshot?['--snapshot='+snapshot]:[])],{env:dumpEnvironment(c.owner,pass),stdio:['ignore',fd,'ignore']});
      if(r.status!==0)fail('external_dump_failed');
      fsyncSync(fd);success=true;
    }finally{closeSync(fd);if(!success)rmSync(out,{force:true});}
  }finally{rmSync(d,{recursive:true,force:true});}
}
// The old instance must not be restored over. These checks are deliberately
// conservative: an empty target with no user-defined objects is required.
export async function assertEmptyManaged(c,{poolFactory=makePool}={}){
  const pool=poolFactory(c.ownerUrl);
  try{
    const r=(await pool.query(`SELECT
      EXISTS(SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema') AND nspname !~ '^pg_') OR
      EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public') OR
      EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') OR
      EXISTS(SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public') AS occupied`)).rows[0];
    if(r?.occupied!==false)fail('target_database_not_empty');
  }finally{await pool.end();}
}
async function fileDigest(path){
  const h=createHash('sha256');
  for await(const chunk of createReadStream(path))h.update(chunk);
  return h.digest('hex');
}
export async function restoreManaged(env,input,{targetHost,targetDatabase,expectedSha,confirmed=false}={},deps={}){
  const {spawn=spawnSync,check=checkManaged,empty=assertEmptyManaged,hash=fileDigest}=deps;
  // No destructive restore mode. The expected checksum must be independently
  // recorded after a successful archive authentication/decryption.
  if(!confirmed||!isAbsolute(input)||!lstatSync(input).isFile()||!/^[a-f0-9]{64}$/.test(expectedSha||''))fail('restore_confirmation_required');
  const c=await check(env);
  if(targetHost!==c.owner.host||targetDatabase!==c.owner.database)fail('restore_target_mismatch');
  if(clientMajor(spawn,'pg_restore')<c.major)fail('pg_restore_version_too_old');
  if(await hash(input)!==expectedSha)fail('restore_checksum_mismatch');
  await empty(c);
  const d=mkdtempSync(join(tmpdir(),'hk-pgpass-')),pass=join(d,'pgpass');
  try{
    writeFileSync(pass,dumpPasswordLine(c.owner),{mode:0o600,flag:'wx'});
    // No --clean, --create, remote DDL outside a single transaction, or retry
    // against an occupied target. Keep API and other writers stopped.
    const r=spawn('pg_restore',['--single-transaction','--exit-on-error','--no-owner','--no-privileges','--dbname='+c.owner.database,input],{env:dumpEnvironment(c.owner,pass),stdio:'ignore'});
    if(r.status!==0)fail('external_restore_failed');
  }finally{rmSync(d,{recursive:true,force:true});}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    const [command,out,host,database,sha,confirm,...extra]=process.argv.slice(2);
    if(extra.length)fail('invalid_arguments');
    if(command==='check'&&!out){const c=await checkManaged(process.env);if(clientMajor()<c.major)fail('pg_dump_version_too_old');console.log('Managed PostgreSQL preflight OK');}
    else if(command==='dump'&&out&&!host){await dumpManaged(process.env,out);console.log('Managed database dump created');}
    else if(command==='restore-empty'&&out&&host&&database&&sha&&confirm==='--confirm-empty'){await restoreManaged(process.env,out,{targetHost:host,targetDatabase:database,expectedSha:sha,confirmed:true});console.log('Managed empty-target restore completed; keep API stopped until validation.');}
    else fail('usage: external-db.js check | dump ABSOLUTE_NEW_FILE | restore-empty DUMP HOST DB SHA --confirm-empty');
  }catch(e){const safe=new Set(['invalid_db_connection','db_tls_verify_full_required','db_ca_path_required','db_external_mode_required','db_role_configuration_mismatch','db_role_or_tls_verification_failed','db_unicode_locale_required','db_role_overprivileged','db_owner_cannot_migrate','db_app_overprivileged','postgres_client_unavailable','pg_dump_version_too_old','pg_restore_version_too_old','target_database_not_empty','restore_checksum_mismatch','external_dump_failed','external_restore_failed']);console.error('Managed PostgreSQL operation failed: '+(safe.has(e.message)?e.message:'configuration_or_operation'));process.exitCode=1;}
}
