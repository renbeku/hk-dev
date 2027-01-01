import test from 'node:test';
import assert from 'node:assert/strict';
import {createECDH,randomBytes} from 'node:crypto';
import {genVapidKeys} from '../src/push.js';
import {panelPushTick} from '../src/routes/notifications.js';
import {setup,Client,Authenticator,cli,tokenFrom} from './helpers.js';
test('новая жалоба уведомляет владельца даже если число открытых не изменилось', async()=>{
 const vapid=genVapidKeys();process.env.HK_VAPID_PUBLIC_KEY=vapid.publicKey;process.env.HK_VAPID_PRIVATE_KEY=vapid.privateKey;
 const {app,db}=await setup(), orig=globalThis.fetch, sent=[];
 globalThis.fetch=async (url,init)=>{sent.push({url:String(url),bytes:init.body?.length});return new Response(null,{status:201});};
 const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
 try {
  const owner=new Client(app),k=new Authenticator(),token=tokenFrom(cli('owner-init','Synthetic Owner'));
  good(await owner.enroll(token,k));good(await owner.enroll(token,new Authenticator()));good(await owner.login(k));good(await owner.stepup(k));
  const pat=new Client(app);good(await pat.post('/api/app/auth/register',{login:'synth_push_case',password:'ExamplePass12',last:'Synthetic',first:'Patient',mid:'',birth:'1990-01-01',sex:'Мужской',city:'Ереван',email:'synthetic-push@example.invalid',phone:'+37499700013'}));
  const ua=createECDH('prime256v1');ua.generateKeys();
  good(await owner.post('/api/panel/push/subscribe',{endpoint:'https://web.push.apple.com/synthetic-replace',keys:{p256dh:ua.getPublicKey('base64url'),auth:randomBytes(16).toString('base64url')}}));
  const report=async(i)=>good(await pat.post('/api/app/complaints',{targetType:'profile',targetId:'synthetic-target-'+i,text:'Synthetic report '+i}));
  const a=await report(1);await panelPushTick(app);assert.equal(sent.length,1);sent.length=0;
  good(await owner.post('/api/panel/complaints/'+a.id+'/resolve',{resolution:'Synthetic resolved'}));await report(2);
  const inbox=good(await owner.get('/api/panel/inbox'));assert.equal(inbox.items.find(x=>x.sub==='complaints').n,1);
  await panelPushTick(app);console.log(JSON.stringify({open:1,deliveries:sent.length}));assert.equal(sent.length,1);
  sent.length=0;await panelPushTick(app);assert.equal(sent.length,0);
 }finally{globalThis.fetch=orig;delete process.env.HK_VAPID_PUBLIC_KEY;delete process.env.HK_VAPID_PRIVATE_KEY;await app.close();await db.end();}
});
