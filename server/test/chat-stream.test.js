import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client } from './helpers.js';
let app, db, patient, doctor, chat, pid, did;
const ok = r => { assert.equal(r.status,200,JSON.stringify(r.json)); return r.json; };
const get = (c, q='sync=true') => c.get(`/api/app/chats/${chat}/messages?${q}`).then(ok);
const ack = (c, ids) => c.post(`/api/app/chats/${chat}/read`,{ids}).then(ok);
const add = async (count, time) => (await db.query(`INSERT INTO chat_messages(chat_id,sender_id,type,body,created_at)
 VALUES ($1,$2,'text','Синтетическое сообщение',$3) RETURNING id`,[chat,pid,time])).rows[0].id;
before(async()=>{
 ({app,db}=await setup());
 patient=new Client(app);doctor=new Client(app);
 ok(await patient.post('/api/app/auth/sms/verify',{phone:'+37499660001',code:'123456'}));
 ok(await doctor.post('/api/app/auth/sms/verify',{phone:'+37499660002',code:'123456',role:'doctor'}));
 pid=ok(await patient.get('/api/app/me')).id;did=ok(await doctor.get('/api/app/me')).id;
 chat=ok(await patient.post('/api/app/chats',{to:did})).id;
});
after(async()=>{await app.close();await db.end();});
test('курсор не пропускает даже одинаковые метки времени и 301 новое сообщение, read подтверждает только полученные',async()=>{
 const t=new Date('2026-03-01T10:00:00.123Z');
 const first=await add(1,t), page0=await get(doctor); assert.deepEqual(page0.messages.map(m=>m.id),[first]);
 assert.match(page0.cursor,/^\d+$/); await ack(doctor,[first]);
 const ids=[];for(let i=0;i<301;i++)ids.push(await add(1,t));
 const a=await get(doctor,`sync=true&cursor=${page0.cursor}`);assert.deepEqual(a.messages.map(m=>m.id),ids.slice(0,300));
 // Initial sync also must not jump over the earliest unread item.
 const reopen=await get(doctor);assert.deepEqual(reopen.messages.map(m=>m.id),ids.slice(0,300));
 assert.equal((await ack(doctor,a.messages.map(m=>m.id))).read,300);
 assert.equal((await db.query('SELECT count(*)::int AS n FROM chat_messages WHERE chat_id=$1 AND read_at IS NULL',[chat])).rows[0].n,1);
 const sender=await get(patient); assert.equal(sender.receipts.find(x=>x.id===ids[300]).read_at,null);
 const b=await get(doctor,`sync=true&cursor=${a.cursor}`);assert.deepEqual(b.messages.map(m=>m.id),ids.slice(300));await ack(doctor,[ids[300]]);
 assert.equal((await get(doctor,`sync=true&cursor=${b.cursor}`)).messages.length,0);
 assert.ok((await get(patient)).receipts.find(x=>x.id===ids[300]).read_at);
});
test('одновременные записи одного чата получают курсор строго после предыдущей транзакции',async()=>{
 const a=await db.connect(),b=await db.connect();
 try{
 await a.query('BEGIN');await b.query('BEGIN');
 const x=(await a.query("INSERT INTO chat_messages(chat_id,sender_id,type,body) VALUES($1,$2,'text','Тест A') RETURNING stream_seq",[chat,pid])).rows[0];
 let finished=false;const pending=b.query("INSERT INTO chat_messages(chat_id,sender_id,type,body) VALUES($1,$2,'text','Тест B') RETURNING stream_seq",[chat,pid]).then(r=>{finished=true;return r.rows[0]});
 await new Promise(r=>setTimeout(r,25));assert.equal(finished,false);await a.query('COMMIT');
 const y=await pending;await b.query('COMMIT');assert.ok(BigInt(y.stream_seq)>BigInt(x.stream_seq));
 }finally{await a.query('ROLLBACK').catch(()=>{});await b.query('ROLLBACK').catch(()=>{});a.release();b.release();}
});
