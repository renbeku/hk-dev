import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup, Client, Authenticator, cli, tokenFrom} from './helpers.js';
import {gate} from '../src/healkoin.js';

test('ordinary owner adjustment replay after spending the entire balance must be idempotent', async () => {
 const {app,db}=await setup();
 const good=r=>{ assert.equal(r.status,200,JSON.stringify(r.json));return r.json; };
 try {
  const owner=new Client(app), k=new Authenticator(), token=tokenFrom(cli('owner-init','Synthetic Owner'));
  await owner.enroll(token,k);await owner.enroll(token,new Authenticator());await owner.login(k);await owner.stepup(k);
  // Same synthetic feature gate fixture as existing healkoin.test.js; no change to deployed setting.
  gate.legal=true;
  good(await owner.put('/api/panel/healkoin',{enabled:true,inviter:100,invitee:50,holdHours:72,perDay:10,perMonth:50,reason:'Синтетическое тестирование'}));
  const person=new Client(app);
  good(await person.post('/api/app/auth/sms/verify',{phone:'+37499761001',code:'123456'}));
  const uid=good(await person.get('/api/app/me')).id;
  const url='/api/panel/healkoin/users/'+uid+'/adjust';
  good(await owner.post(url,{opId:randomUUID(),amount:100,reason:'Тестовое начисление'}));
  const payload={opId:randomUUID(),amount:-100,reason:'Тестовое списание'};
  const [first,second]=await Promise.all([owner.post(url,payload),owner.post(url,payload)]);
  const mismatch=await owner.post(url,{...payload,amount:100,reason:'Другая операция'});
  const data=await db.query('SELECT coalesce(sum(amount),0)::int balance,count(*)::int count FROM healkoin_ledger WHERE user_id=$1',[uid]);
  console.log(JSON.stringify({first:[first.status,first.json],retry:[second.status,second.json],mismatch:[mismatch.status,mismatch.json],ledger:data.rows[0]}));
  assert.equal(first.status,200);assert.equal(second.status,200,'same successfully committed debit must return success even at zero balance');
  assert.equal(mismatch.status,409,'same op ID with different amount must not report success');
  assert.deepEqual(data.rows[0],{balance:0,count:2});
 } finally { gate.legal=false;await app.close();await db.end(); }
});
