import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {setup,Client,Authenticator,cli,tokenFrom,ENV} from './helpers.js';
import {hmac} from '../src/crypto.js';
let app,db,owner,user,uid;
const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
before(async()=>{
  ({app,db}=await setup());
  owner=new Client(app); const k=new Authenticator(), t=tokenFrom(cli('owner-init','Synthetic Owner'));
  good(await owner.enroll(t,k));good(await owner.enroll(t,new Authenticator()));good(await owner.login(k));good(await owner.stepup(k));
  user=new Client(app);const phone='+37499887601';
  good(await user.post('/api/app/auth/sms/verify',{phone,code:'123456',role:'patient',name:'Synthetic Patient'}));
  uid=(await db.query('SELECT id FROM users WHERE phone_hash=$1',[hmac(ENV.HK_HMAC_KEY,phone)])).rows[0].id;
});
after(async()=>{await app?.close();await db?.end();});
async function all(client,path,limit=100,ascending=false){
  let next=null,total=null,unread=null,first=0;const ids=new Set(), cs=new Set(), items=[];
  do{
    const r=good(await client.get(path+'?paged=true&limit='+limit+(next?'&cursor='+encodeURIComponent(next):'')));
    if(Array.isArray(r))return {items:r,first:r.length,total:null,unread:null,paged:false};
    if(!next){total=r.total;unread=r.unread;first=r.items.length;}
    for(const x of r.items){assert.ok(!ids.has(x.id),'duplicate ID');ids.add(x.id);}
    if(ascending) items.unshift(...r.items);else items.push(...r.items);
    next=r.next;if(next){assert.ok(!cs.has(next));cs.add(next);}
  }while(next);
  return {items,first,total,unread,paged:true};
}
test('публикация с 501 комментарием доступна целиком без ложного счётчика',async()=>{
  const postId=(await db.query(`INSERT INTO hk_posts(channels,body,audience,recipients) VALUES(ARRAY['feed'],'Synthetic post','{"type":"all"}',0) RETURNING id`)).rows[0].id;
  await db.query(`INSERT INTO hk_post_comments(post_id,user_id,body,created_at)
    SELECT $1,$2,'Synthetic comment '||n, timestamp with time zone '2026-01-01 10:00:00+00'+(n/3)*interval '1 microsecond' FROM generate_series(1,501)n`,[postId,uid]);
  await db.query("INSERT INTO hk_post_comments(post_id,from_hk,body,hidden) VALUES($1,true,'Synthetic hidden',true)",[postId]);
  const allIds=(await db.query('SELECT id FROM hk_post_comments WHERE post_id=$1 AND NOT hidden ORDER BY created_at,id',[postId])).rows.map(x=>x.id);
  const url='/api/app/hk/posts/'+postId+'/comments';
  const page=await all(user,url,100,true), panel=await all(owner,'/api/panel/hk/posts/'+postId+'/comments',100,true);
  const p=good(await user.get('/api/app/hk/posts/'+postId));
  console.log(JSON.stringify({expected:501,first:page.first,total:page.total,retrieved:page.items.length,aggregate:p.comments,adminTotal:panel.total,adminRetrieved:panel.items.length,hasNewest:page.items.some(x=>x.id===allIds.at(-1))}));
  assert.equal(page.total,501);assert.equal(p.comments,501);assert.equal(page.first,100);assert.deepEqual(page.items.map(x=>x.id),allIds);
  assert.equal(panel.total,502);assert.equal(panel.items.length,502);assert.equal(panel.items.filter(x=>x.hidden).length,1);
  assert.equal(good(await user.get(url)).length,500,'legacy limit unchanged');
  assert.equal((await user.get(url+'?paged=true&cursor=invalid')).status,400);
});
test('переписка HealKap не теряет старые сообщения после 50',async()=>{
  await db.query(`WITH p AS ( INSERT INTO hk_posts(channels,body,audience,recipients,created_at)
    SELECT ARRAY['chat'],'Synthetic message '||n,'{"type":"all"}',1,timestamp with time zone '2026-01-01 10:00:00+00'+(n/3)*interval '1 microsecond' FROM generate_series(1,51)n RETURNING id)
    INSERT INTO hk_deliveries(post_id,user_id) SELECT id,$1 FROM p`,[uid]);
  const ids=(await db.query("SELECT id FROM hk_posts WHERE 'chat'=ANY(channels) ORDER BY created_at DESC,id DESC")).rows.map(x=>x.id);
  const url='/api/app/hk/inbox', page=await all(user,url,20);
  console.log(JSON.stringify({returned:page.items.length,total:page.total,unread:page.unread,oldest:page.items.some(x=>x.id===ids.at(-1))}));
  assert.equal(page.total,51);assert.equal(page.unread,51);assert.equal(page.first,20);assert.deepEqual(page.items.map(x=>x.id),ids);
  good(await user.post(url+'/'+ids.at(-1)+'/read'));assert.equal((await all(user,url,20)).unread,50);
  assert.equal(good(await user.get(url)).length,50,'legacy limit unchanged');
  assert.equal((await user.get(url+'?paged=true&cursor=invalid')).status,400);
});
