import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {setup,Client,Authenticator,cli,tokenFrom,ENV} from './helpers.js';
import {hmac} from '../src/crypto.js';
let app,db,owner,k,doctor,doctorId;
const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
const PNG=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(64,1)]);
before(async()=>{({app,db}=await setup());owner=new Client(app);k=new Authenticator();const t=tokenFrom(cli('owner-init','Synthetic Owner'));good(await owner.enroll(t,k));good(await owner.enroll(t,new Authenticator()));good(await owner.login(k));good(await owner.stepup(k));doctor=new Client(app);const phone='+37499700501';good(await doctor.post('/api/app/auth/sms/verify',{phone,code:'123456',role:'doctor',name:'Synthetic Doctor'}));doctorId=(await db.query('SELECT id FROM users WHERE phone_hash=$1',[hmac(ENV.HK_HMAC_KEY,phone)])).rows[0].id;await db.query("INSERT INTO subscriptions(user_id,plan_id,effective_at) VALUES($1,'pro',now())",[doctorId]);});
after(async()=>{await app.close();await db.end();});
test('откат визуальных настроек не меняет валюту подписок отдельно от цен',async()=>{
 const set=(currency,amount)=>owner.put('/api/panel/billing/self',{trialOn:true,trialDays:3,currency,prices:[{plan:'pro',months:1,branches:0,amount}],reason:'Synthetic price'});
 good(await set('USD',11));const at=(await db.query('SELECT clock_timestamp() AS t')).rows[0].t.toISOString();await new Promise(r=>setTimeout(r,25));good(await set('EUR',22));
 good(await owner.put('/api/panel/settings/disabled-features',{features:['booking'],reason:'Synthetic change'}));
 const pv=good(await owner.get('/api/panel/emergency/rollback/preview?at='+encodeURIComponent(at)));
 good(await owner.post('/api/panel/emergency/rollback',{at,confirm:true,reason:'Synthetic settings rollback'}));
 const p=good(await owner.get('/api/panel/billing/plans'));const off=(await db.query("SELECT value FROM platform_settings WHERE key='disabled_features'")).rows[0].value;
 console.log(JSON.stringify({rollback:pv.changes.map(x=>x.key),currency:p.self.currency,prices:p.prices,off}));
 assert.equal(p.self.currency,'EUR');assert.equal(p.prices[0].amount,22);assert.deepEqual(off,[]);assert.ok(!pv.changes.some(x=>x.key==='self_subscription'));
});
test('одновременные настройки двух панелей сохраняются независимо',async()=>{
 const url='/api/panel/settings/look';let misses=0;
 for(let i=0;i<5;i++){
  good(await owner.put(url,{target:'panel',blur:2}));good(await owner.put(url,{target:'admins',dim:20}));
  const rs=await Promise.all([owner.put(url,{target:'panel',blur:11+i}),owner.put(url,{target:'admins',dim:61+i})]);rs.forEach(good);
  const x=(await db.query("SELECT value FROM platform_settings WHERE key='panel_look'")).rows[0].value;
  const valid=x.panel.blur===11+i&&x.admins.dim===61+i; if(!valid)misses++;console.log(JSON.stringify({i,valid,value:x}));
 } assert.equal(misses,0);
});
test('сохранение образования не снимает опубликованный профиль',async()=>{
 const url='/api/panel/profiles/'+doctorId+'/page';
 good(await owner.put(url,{nick:'synthetic-doctor'.replace('-','_'),published:true,reason:'Synthetic publish'}));
 const before=good(await owner.get(url));assert.equal(before.published,true);
 good(await owner.put(url,{education:[{title:'Synthetic certificate'}],reason:'Synthetic education update'}));
 const p=good(await owner.get(url));const publicPage=await owner.get('/api/public/profile/'+before.nick);
 console.log(JSON.stringify({before:before.published,after:p.published,nick:p.nick,publicPage:publicPage.status}));
 assert.equal(p.published,true);assert.equal(p.nick,before.nick);assert.equal(publicPage.status,200);
});
test('черновики фото постов никогда не превышают установленный предел 30',async()=>{
 await db.query("INSERT INTO user_post_photos(owner_id,mime,data) SELECT $1,'image/png',$2 FROM generate_series(1,29)",[doctorId,PNG]);
 const rs=await Promise.all(Array.from({length:6},()=>doctor.upload('/api/app/posts/photos',PNG)));
 const n=(await db.query("SELECT count(*)::int AS n FROM user_post_photos WHERE owner_id=$1 AND post_id IS NULL",[doctorId])).rows[0].n;
 console.log(JSON.stringify({postPhotos:n,statuses:rs.map(x=>x.status)}));assert.equal(n,30);assert.equal(rs.filter(x=>x.status===200).length,1);assert.equal(rs.filter(x=>x.status===429).length,5);
});
test('повторная отправка отклонённого поста учитывает предел пяти ожидающих',async()=>{
 const x=(await db.query("INSERT INTO user_posts(author_id,body,status) VALUES($1,'Synthetic rejected','rejected') RETURNING id",[doctorId])).rows[0].id;
 await db.query("INSERT INTO user_posts(author_id,body) SELECT $1,'Synthetic pending '||n FROM generate_series(1,5)n",[doctorId]);
 const r=await doctor.put('/api/app/posts/'+x,{body:'Synthetic revised text',photos:[]});
 const n=(await db.query("SELECT count(*)::int AS n FROM user_posts WHERE author_id=$1 AND status='pending'",[doctorId])).rows[0].n;
 console.log(JSON.stringify({pending:n,status:r.status,error:r.json?.error}));assert.equal(r.status,429);assert.equal(n,5);
});

test('две сессии независимо меняют публикацию и образование в обоих порядках', async () => {
  const second = new Client(app);
  good(await second.login(k));
  good(await second.stepup(k));
  const url = '/api/panel/profiles/' + doctorId + '/page';
  const nick = 'synthetic_race';
  const publicUrl = '/api/public/profile/' + nick;
  const save = (client, fields) => client.put(url, { ...fields, reason: 'Synthetic profile edit' });

  for (const educationFirst of [false, true]) {
    const education = [{ title: educationFirst ? 'Second certificate' : 'First certificate' }];
    good(await save(owner, { nick, published: true, specialty: 'Therapy', celebrity: true }));
    assert.equal((await doctor.get(publicUrl)).status, 200);
    const edits = [() => save(owner, { published: false, specialty: 'Surgery', celebrity: false }),
      () => save(second, { education })];
    if (educationFirst) edits.reverse();

    // Hold the row until both requests have reached their first locking statement.
    const gate = await db.connect();
    const pending = [];
    try {
      await gate.query('BEGIN');
      await gate.query('SELECT user_id FROM profiles WHERE user_id=$1 FOR UPDATE', [doctorId]);
      for (const edit of edits) {
        pending.push(edit());
        const deadline = Date.now() + 5000;
        while (true) {
          const { rows } = await db.query(`SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%profiles%'`);
          if (rows[0].n >= pending.length) break;
          assert.ok(Date.now() < deadline, 'profile edit did not reach row lock');
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      }
    } finally {
      await gate.query('ROLLBACK');
      gate.release();
      (await Promise.all(pending)).forEach(good);
    }
    const page = good(await owner.get(url));
    assert.equal(page.published, false);
    assert.equal((await doctor.get(publicUrl)).status, 404);
    assert.deepEqual(page.education, education);
    assert.equal(page.specialty, 'Surgery');
    assert.equal(page.celebrity, false);
    assert.equal(page.nick, nick);
  }
  good(await save(owner, { published: true }));
  assert.equal((await save(second, { nick: null })).status, 400);
  assert.equal((await doctor.get(publicUrl)).status, 200);
});
