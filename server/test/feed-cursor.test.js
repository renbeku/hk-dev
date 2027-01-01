import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,Client} from './helpers.js';
test('feed exact cursor includes all simultaneous and submillisecond posts across pages',async()=>{
 const {app,db}=await setup();
 const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
 try{
  const c=new Client(app);good(await c.post('/api/app/auth/sms/verify',{phone:'+37499761201',code:'123456'}));
  const ids=(await db.query(`INSERT INTO hk_posts(channels,body,audience,recipients,created_at)
    SELECT '{feed}','Synthetic same-time '||n,'{"type":"all"}',0,'2026-03-01T10:00:00.123Z' FROM generate_series(1,21)n RETURNING id`)).rows.map(x=>x.id);
  const micro=(await db.query(`INSERT INTO hk_posts(channels,body,audience,recipients,created_at) VALUES
    ('{feed}','Microsecond 1','{"type":"all"}',0,'2026-03-01T10:00:00.124001Z'),
    ('{feed}','Microsecond 2','{"type":"all"}',0,'2026-03-01T10:00:00.124002Z') RETURNING id`)).rows.map(x=>x.id);
  const first=good(await c.get('/api/app/hk/feed?limit=20'));
  const anchor=first.at(-1), cursor=anchor.feedCursor || 'r|2026-03-01T10:00:00.123000Z|'+anchor.id;
  const second=good(await c.get('/api/app/hk/feed?limit=20&before='+encodeURIComponent(anchor.created_at)+'&cursor='+encodeURIComponent(cursor)));
  const all=[...first,...second].map(x=>x.id);
  assert.equal(first.length,20);
  assert.equal(new Set(all).size,23);
  assert.deepEqual(new Set(all),new Set([...ids,...micro]));
  assert.equal(first[0].id,micro[1]);
  assert.match(first[0].feedCursor,/124002Z/);
  const malformed=await c.get('/api/app/hk/feed?cursor='+encodeURIComponent('r|2026-02-30T12:00:00.000000Z|'+anchor.id));
  assert.equal(malformed.status,400);
 }finally{await app.close();await db.end();}
});
