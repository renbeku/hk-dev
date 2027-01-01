import test, {before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,cli,tokenFrom,Authenticator,Client} from './helpers.js';
import {localDay} from '../src/zone.js';
const A='/clinic/api/app/clinic', T='Asia/Yerevan';
let app,db,c,main,person,other,clinic;
const good=r=>{ assert.equal(r.status,200,JSON.stringify(r.json)); return r.json; };
before(async()=>{
 ({app,db}=await setup());
 const k1=new Authenticator(), k2=new Authenticator(), token=tokenFrom(cli('owner-init','Синтетический владелец'));
 const hk=new Client(app); good(await hk.enroll(token,k1)); good(await hk.enroll(token,k2)); good(await hk.login(k1)); good(await hk.stepup(k1));
 clinic=good(await hk.post('/api/panel/clinics',{legalName:'Audit Clinic',name:'Audit Clinic',city:'Ереван',email:'audit@example.invalid',timezone:T,currency:'AMD',owner:{name:'Audit Owner',phone:'+37499111111'}})).id;
 const owner=good(await hk.get('/api/panel/clinics/'+clinic)).members[0].id;
 const key=good(await hk.post(`/api/panel/clinics/${clinic}/members/${owner}/key`,{identity:'document'})).code;
 c=new Client(app); const k=new Authenticator(), s=good(await c.post(A+'/activate',{key}));
 good(await c.post(A+'/activate/finish',{ticket:s.ticket,response:k.create(s.options),device:'Audit device',terms:true,phone:'+37477123456'}));
 const o=good(await c.post(A+'/unlock/options')); good(await c.post(A+'/unlock',{challengeId:o.challengeId,response:k.get(o.options)}));
 main=good(await c.get(A+'/branches'))[0].id;
 person=good(await c.post(A+'/people',{name:'Audit Person',position:'Test',branchIds:[main]})).key;
 other=good(await c.post(A+'/people',{name:'Other Person',position:'Test',branchIds:[main]})).key;
});
after(async()=>{ await app?.close(); await db?.end(); });
test('повтор выплаты с тем же номером операции: точный повтор идемпотентен, изменённая сумма или получатель не подтверждаются',async()=>{
 const body={op:randomUUID(),key:person,branchId:main,kind:'payout',month:localDay(new Date(),T).slice(0,7),amount:1000,note:'synthetic'};
 const first=await c.post(A+'/pay/entries',body), retry=await c.post(A+'/pay/entries',body), changed=await c.post(A+'/pay/entries',{...body,amount:2000}), wrong=await c.post(A+'/pay/entries',{...body,key:other});
 const p=good(await c.get(A+'/pay/person/'+person)), p2=good(await c.get(A+'/pay/person/'+other));
 const rows=(await db.query('SELECT count(*)::int AS n FROM clinic_pay WHERE clinic_id=$1 AND op=$2',[clinic,body.op])).rows[0].n;
 console.log(JSON.stringify({first:first.status,retry:retry.status,changed:changed.status,wrong:wrong.status,rows,amounts:p.entries.map(x=>x.amount),other:p2.entries.length}));
 assert.equal(first.status,200); assert.equal(retry.status,200); assert.equal(rows,1); assert.deepEqual(p.entries.map(x=>x.amount),[1000]); assert.equal(p2.entries.length,0); assert.equal(changed.status,409); assert.equal(wrong.status,409);
});
test('повтор после обрыва и два одновременных запроса: одна запись, новая операция разрешена',async()=>{
 const body={op:randomUUID(),key:other,branchId:main,kind:'bonus',month:localDay(new Date(),T).slice(0,7),amount:300,note:''};
 const pair=await Promise.all([c.post(A+'/pay/entries',body),c.post(A+'/pay/entries',body)]);
 assert.deepEqual(pair.map(r=>r.status),[200,200]);
 for (const change of [{kind:'deduction'},{note:'different'}]) {const r=await c.post(A+'/pay/entries',{...body,...change}); assert.equal(r.status,409); assert.equal(r.json.error,'pay_changed');}
 good(await c.post(A+'/pay/entries',{...body,op:randomUUID()}));
 const entries=good(await c.get(A+'/pay/person/'+other)).entries;
 assert.deepEqual(entries.map(e=>e.amount),[300,300]);
});
