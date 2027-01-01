import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,Client} from './helpers.js';
test('all eligible market products remain discoverable after 500',async()=>{
 const {app,db}=await setup(),c=new Client(app),path='/api/public/market';
 try{
  const sellers=(await db.query(`INSERT INTO users(role,status,login,display_name,city) SELECT 'clinic','active','audit_shop'||n,'Synthetic Shop '||n,'Yerevan' FROM generate_series(1,6)n RETURNING id`)).rows.map(x=>x.id);
  for(const id of sellers){
   await db.query("INSERT INTO profiles(user_id,kind) VALUES($1,'clinic')",[id]);
   await db.query("INSERT INTO subscriptions(user_id,plan_id,effective_at) VALUES($1,'pro',now()-interval '1 minute')",[id]);
  }
  for(const [i,id] of sellers.entries())await db.query(`INSERT INTO products(seller_id,title,category,price,status,published_at)
   SELECT $1,'Synthetic goods '||$2::int||' '||n,'Ортопедия',100,'published',timestamp with time zone '2026-01-01 10:00:00+00'+(n/3)*interval '1 microsecond'+($2::int*interval '1 day') FROM generate_series(1,100)n`,[id,i]);
  // Explicitly excluded record in another state, not counted as public.
  await db.query("INSERT INTO products(seller_id,title,category,price,status) VALUES($1,'Synthetic hidden product','Ортопедия',100,'pending')",[sellers[0]]);
  const expected=(await db.query("SELECT id FROM products WHERE status='published' ORDER BY published_at DESC,id DESC")).rows.map(x=>x.id);
  const items=[],seen=new Set();let next=null,n=0;
  do{
   const r=await c.get(path+'?paged=true&limit=100'+(next?'&cursor='+encodeURIComponent(next):''));assert.equal(r.status,200,JSON.stringify(r.json).slice(0,200));
   items.push(...r.json.products);next=r.json.next||null;if(next){assert.ok(!seen.has(next));seen.add(next);}n++;
  }while(next);
  console.log(JSON.stringify({expected:expected.length,actual:items.length,unique:new Set(items.map(x=>x.id)).size,pages:n,oldest:items.some(x=>x.id===expected.at(-1))}));
  assert.equal(items.length,600);assert.deepEqual(items.map(x=>x.id),expected);
  assert.equal((await c.get(path)).json.products.length,500);
  assert.equal((await c.get(path+'?paged=true&cursor=invalid')).status,400);
 }finally{await app.close();await db.end();}
});
