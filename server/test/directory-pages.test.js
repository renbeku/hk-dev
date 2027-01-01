import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,Client} from './helpers.js';
test('ranked directory pages return every eligible profile beyond 2000, with stable tied names',async()=>{
 const {app,db}=await setup();
 const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
 try{
  const c=new Client(app);good(await c.post('/api/app/auth/sms/verify',{phone:'+37499761202',code:'123456'}));
  const ids=(await db.query("INSERT INTO users(role,status,login,display_name,city) SELECT 'doctor','active','auditpg'||lpad(n::text,5,'0'),CASE WHEN n<=7 THEN 'A tied synthetic name' ELSE 'A Synthetic Doctor '||lpad(n::text,5,'0') END,'Yerevan' FROM generate_series(1,2120)n RETURNING id")).rows.map(x=>x.id);
  const last=(await db.query("INSERT INTO users(role,status,login,display_name,city) VALUES('doctor','active','auditpg_last','ZZZ Synthetic Doctor Unique','Yerevan') RETURNING id")).rows[0].id;
  const blocked=(await db.query("INSERT INTO users(role,status,login,display_name,city) VALUES('doctor','suspended','auditpg_blocked','Blocked Doctor','Yerevan') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO profiles(user_id,kind,published,specialty) SELECT x,'doctor',true,'Терапевт' FROM unnest($1::uuid[])x",[[...ids,last,blocked]]);
  const legacy=good(await c.get('/api/app/directory'));assert.equal(legacy.length,2000);assert.ok(!legacy.some(x=>x.id===last));
  const seen=[]; let cursor=null;
  for(let guard=0;guard<10;guard++){
   const page=good(await c.get('/api/app/directory?paged=true&limit=700'+(cursor?'&cursor='+encodeURIComponent(cursor):'')));
   assert.ok(Array.isArray(page.items),'paged envelope required');assert.ok(page.items.length<=700);seen.push(...page.items);
   cursor=page.next;if(!cursor)break;
  }
  assert.equal(seen.length,2121);assert.equal(new Set(seen.map(x=>x.id)).size,2121);
  assert.deepEqual(new Set(seen.map(x=>x.id)),new Set([...ids,last]));
  assert.deepEqual(seen.slice(0,2000).map(x=>x.id),legacy.map(x=>x.id));
  assert.equal(seen.at(-1).id,last);assert.ok(!seen.some(x=>x.id===blocked));
  assert.equal((await c.get('/api/app/profiles/'+last+'/page')).status,200);
  assert.equal((await c.get('/api/app/directory?paged=true&cursor=invalid')).status,400);
 }finally{await app.close();await db.end();}
});
