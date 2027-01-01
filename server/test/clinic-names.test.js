import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';
let app, db, main; const C = {};
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan';
const good = r => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const unlock = async c => { const o=good(await c.post(A+'/unlock/options')); good(await c.post(A+'/unlock',{challengeId:o.challengeId,response:c.k.get(o.options)})); };
before(async () => {
  ({app,db}=await setup());
  const hk=new Client(app), k=new Authenticator(), token=tokenFrom(cli('owner-init','Synthetic Owner'));
  await hk.enroll(token,k); await hk.enroll(token,new Authenticator()); await hk.login(k); await hk.stepup(k);
  const clinic=good(await hk.post('/api/panel/clinics',{legalName:'Synthetic Clinic',name:'Synthetic Clinic',city:'Yerevan',email:'synthetic@example.test',timezone:T,currency:'AMD',owner:{name:'Synthetic Owner',phone:'+37499111111'}})).id;
  const mid=good(await hk.get('/api/panel/clinics/'+clinic)).members[0].id;
  const key=good(await hk.post('/api/panel/clinics/'+clinic+'/members/'+mid+'/key',{identity:'document'})).code;
  const c=new Client(app), auth=new Authenticator(), start=good(await c.post(A+'/activate',{key}));
  good(await c.post(A+'/activate/finish',{ticket:start.ticket,response:auth.create(start.options),device:'Синтетическое устройство',terms:true,phone:'+37477123456'})); c.k=auth; C.owner=c;
  await unlock(c); main=good(await c.get(A+'/branches'))[0].id;
});
after(async()=>{await app.close();await db.end();});

test('required clinic names and positions cannot be empty after trim', async () => {
  const c = C.owner;
  await unlock(c);
  const dev = good(await c.get(A + '/devices')).find(x => x.current);
  const role = good(await c.post(A + '/roles', { name: 'Проверка роли', permissions: ['orders'] })).id;
  const member = good(await c.post(A + '/members', { name: 'Проверка сотрудника', post: 'other', position: 'Помощник', branchIds: [main] })).id;
  const person = good(await c.post(A + '/people', { name: 'Проверка персонала', position: 'Помощник', branchIds: [main] })).key.slice(2);
  const results = [];
  results.push(await c.patch(A + '/devices/' + dev.id, { name: '   ' }));
  results.push(await c.post(A + '/roles', { name: '   ', permissions: ['orders'] }));
  results.push(await c.put(A + '/roles/' + role, { name: '  ', permissions: ['orders'] }));
  results.push(await c.post(A + '/members', { name: '   ', post: 'other', branchIds: [main] }));
  results.push(await c.patch(A + '/members/' + member, { name: '   ' }));
  results.push(await c.post(A + '/people', { name: '   ', position: 'Помощник', branchIds: [main] }));
  results.push(await c.post(A + '/people', { name: 'Проверка', position: '   ', branchIds: [main] }));
  results.push(await c.patch(A + '/people/' + person, { name: '   ' }));
  results.push(await c.patch(A + '/people/' + person, { position: '   ' }));
  assert.deepEqual(results.map(r => r.status), Array(9).fill(400), JSON.stringify(results.map(r => [r.status,r.json?.error])));
  assert.equal((await db.query('SELECT name FROM clinic_devices WHERE id=$1',[dev.id])).rows[0].name,dev.name);
  assert.equal((await db.query('SELECT name FROM clinic_roles WHERE id=$1',[role])).rows[0].name,'Проверка роли');
  assert.equal((await db.query('SELECT full_name FROM clinic_members WHERE id=$1',[member])).rows[0].full_name,'Проверка сотрудника');
  assert.deepEqual((await db.query('SELECT full_name,position FROM clinic_people WHERE id=$1',[person])).rows[0],{full_name:'Проверка персонала',position:'Помощник'});
  good(await c.patch(A + '/members/' + member, { name:'  Имя Тест  ',position:'  ' })); // optional position remains optional
  assert.equal((await db.query('SELECT full_name FROM clinic_members WHERE id=$1',[member])).rows[0].full_name,'Имя Тест');
});
