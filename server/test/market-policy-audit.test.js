import test from 'node:test';
import assert from 'node:assert/strict';
import {setup, Client, Authenticator, cli, tokenFrom, decide} from './helpers.js';
const A='/clinic/api/app/clinic', M='/clinic/api/app/market';
const PNG=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(64,1)]);
test('synthetic pharmacy listing cannot offer clinic checkups under current owner policy',async()=>{
 const {app,db}=await setup(),good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
 try{
  const owner=new Client(app),k=new Authenticator(),token=tokenFrom(cli('owner-init','Synthetic Owner'));
  await owner.enroll(token,k);await owner.enroll(token,new Authenticator());await owner.login(k);await owner.stepup(k);
  const id=good(await owner.post('/api/panel/clinics',{kind:'pharmacy',legalName:'Synthetic Pharmacy',name:'Synthetic Pharmacy',city:'Yerevan',email:'synthetic-pharmacy@example.test',timezone:'Asia/Yerevan',currency:'AMD',licenseNo:'SYNTHETIC',licenseUntil:'2030-01-01',owner:{name:'Synthetic Owner',phone:'+37499111111'}})).id;
  const mid=good(await owner.get('/api/panel/clinics/'+id)).members[0].id,key=good(await owner.post('/api/panel/clinics/'+id+'/members/'+mid+'/key',{identity:'document'})).code;
  const c=new Client(app),a=new Authenticator(),s=good(await c.post(A+'/activate',{key}));
  good(await c.post(A+'/activate/finish',{ticket:s.ticket,response:a.create(s.options),device:'Синтетическое устройство',terms:true,phone:'+37477123456'}));
  const opt=good(await c.post(A+'/unlock/options'));good(await c.post(A+'/unlock',{challengeId:opt.challengeId,response:a.get(opt.options)}));
  good(await owner.post('/api/panel/clinics/'+id+'/status',{status:'active',reason:'Синтетическая проверка'}));
  await db.query("INSERT INTO subscriptions(user_id,plan_id,effective_at) VALUES($1,'pro',now()-interval '1 minute')",[id]);
  const my=good(await c.get(M+'/my'));
  const r=await c.post(M+'/products',{kind:'checkup',title:'Синтетический чекап',category:'Чекапы',price:45,photos:[good(await c.upload(M+'/photos',PNG)).id]});
  console.log(JSON.stringify({kind:'pharmacy',sellerRules:my.rules,submissionStatus:r.status,submission:r.json,checkupControl:my.checkups}));
  // Owner policy: pharmacies permitted physical goods only, checkups from labs or clinics.
  assert.equal(r.status,400);assert.equal(r.json.error,'pharmacy_checkup');
  assert.equal(my.canCheckups,false);
  assert.ok(my.rules.some(x=>x.includes('Продажа любых лекарственных препаратов выключена')));
  const physical=good(await c.post(M+'/products',{kind:'product',title:'Синтетическая ортопедическая подушка',category:'Ортопедия',price:45,photos:[good(await c.upload(M+'/photos',PNG)).id]}));
  assert.equal(physical.status,'pending');
  // Simulate older published/pending records that predate the new policy, without creating real sales.
  const legacy=await db.query("INSERT INTO products(seller_id,kind,title,category,price,status,published_at) VALUES($1,'checkup','Старый синтетический чекап','Чекапы',45,'published',now()),($1,'checkup','Синтетический ожидающий чекап','Чекапы',45,'pending',null) RETURNING id,status",[id]);
  const published=legacy.rows.find(x=>x.status==='published').id,pending=legacy.rows.find(x=>x.status==='pending').id;
  assert.ok(!good(await new Client(app).get('/api/public/market')).products.some(x=>x.id===published));
  assert.ok(good(await c.get(M+'/my')).products.find(x=>x.id===published).policyBlocked);
  const review=await decide(owner,'market',pending,'approve');assert.equal(review.status,400);assert.equal(review.json.error,'pharmacy_checkup');
  assert.equal((await db.query('SELECT status FROM products WHERE id=$1',[pending])).rows[0].status,'pending');

 }finally{await app.close();await db.end();}
});
