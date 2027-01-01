// Opt-in local browser smoke: isolated fixture DB and HTTP proxy, mock S3.
// No real domain, accounts or external network; browser requests are restricted
// to this local fixture origin.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile,stat } from 'node:fs/promises';
import { resolve,dirname,extname,basename } from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import { setup,Client,Authenticator,cli,tokenFrom } from '../test/helpers.js';
import { buildApp } from '../src/app.js';
import { objectStorageConfig,makeObjectStorage,makeS3ObjectClient } from '../src/object-storage.js';
if(process.env.HK_ISOLATED_BROWSER_TEST!=='1'||!/^\d+$/.test(process.env.PGPORT||''))throw Error('Explicit isolated test only');
const {chromium}=createRequire(import.meta.url)('playwright');
const staticRoot=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAQ0lEQVR4nO3PAQmAUADFwCcoFrV/BmMcH3aswK7te7Zzu/fuaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaD/mYQL2OwnzigAAAABJRU5ErkJggg==','base64');
const remote=new Map(),reads=[];
const vars=Object.fromEntries(['system','feed'].flatMap(cls=>Object.entries({MODE:'prefer',ENDPOINT:'https://mock.example.test',REGION:'test-1',BUCKET:'hk-ui-'+cls,ACCESS_KEY:'dummy-'+cls,SECRET_KEY:'dummy-'+cls}).map(([k,v])=>['HK_OBJECT_'+cls.toUpperCase()+'_'+k,v])));
const storage=makeObjectStorage(objectStorageConfig(vars),{clientFactory:p=>makeS3ObjectClient(p,{fetchImpl:async(url,opts)=>{
 const k=new URL(url).pathname;
 if(opts.method==='PUT'){if(remote.has(k))return new Response(null,{status:412});remote.set(k,Buffer.from(opts.body));return new Response(null,{status:200});}
 reads.push(k);if(!remote.has(k))return new Response(null,{status:404});
 const b=remote.get(k);
 if(opts.headers.range){const [,a,z]=/^bytes=(\d+)-(\d+)$/.exec(opts.headers.range);return new Response(b.subarray(Number(a),Number(z)+1),{status:206,headers:{'content-range':`bytes ${a}-${z}/${b.length}`}});}
 return new Response(b,{status:200});
}})});
const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.woff2':'font/woff2','.woff':'font/woff','.json':'application/json','.mp3':'audio/mpeg','.ico':'image/x-icon'};
let app,fixture,browser,proxy;
try{
 fixture=await setup();await fixture.app.close();app=await buildApp({...fixture.cfg,backgroundS3Only:true,feedS3Only:true},fixture.db,{logger:false,objectStorage:storage});
 const key=new Authenticator(),owner=new Client(app),token=tokenFrom(cli('owner-init','Browser Owner'));
 good(await owner.enroll(token,key));good(await owner.enroll(token,new Authenticator()));good(await owner.login(key));good(await owner.stepup(key));
 const patient=new Client(app);
 good(await patient.post('/api/app/auth/register',{login:'browser_patient',password:'Synthetic123',last:'Browser',first:'Patient',mid:'',birth:'1990-01-01',sex:'Женский',city:'Ереван',email:'browser@example.test',phone:'+37499700666'}));
 const me=good(await patient.get('/api/app/me'));
 const bg=good(await owner.post('/api/panel/settings/background',{data:png.toString('base64')}));
 good(await owner.put('/api/panel/settings/theme',{day:{type:'image',value:bg.url},night:{type:'image',value:bg.url},reason:'Synthetic browser test'}));
 const media=good(await owner.upload('/api/panel/hk/media?name=browser.png',png));
 const message={channels:['feed'],body:'Synthetic browser S3 post',audience:{type:'all'},mediaIds:[media.id],location:null};
 const preview=good(await owner.post('/api/panel/hk/messages/preview',message));
 good(await owner.post('/api/panel/hk/messages',{...message,confirm:true,confirmToken:preview.confirmToken}));
 const dbRow=(await fixture.db.query('SELECT data FROM hk_media WHERE id=$1',[media.id])).rows[0];assert.equal(dbRow.data,null);
 const basePath='/api/app/hk/media/'+media.id;
 proxy=createServer(async(req,res)=>{
  try{
   const u=new URL(req.url,'http://localhost'),p=decodeURIComponent(u.pathname);
   if(p.startsWith('/api/')||p.startsWith('/clinic/api/')){
     const parts=[];for await(const part of req)parts.push(part);
     const r=await app.inject({method:req.method,url:req.url,headers:req.headers,...(parts.length?{payload:Buffer.concat(parts)}:{})});
     const headers={...r.headers};delete headers['transfer-encoding'];delete headers.connection;
     res.writeHead(r.statusCode,headers);res.end(r.rawPayload);return;
   }
   const rel=p==='/'||p==='/me'?'/index.html':p,head=rel.split('/')[1];
   if(rel.includes('..')||(!['assets','clinic'].includes(head)&&rel.slice(1).includes('/'))||head.startsWith('.')||!mime[extname(rel)]){res.writeHead(404);res.end();return;}
   const file=resolve(staticRoot,'.'+rel);assert.ok(file.startsWith(staticRoot+'/'));
   if(!(await stat(file)).isFile()){res.writeHead(404);res.end();return;}
   res.writeHead(200,{'content-type':mime[extname(file)],'cache-control':'no-store'});res.end(await readFile(file));
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise((r,j)=>{proxy.once('error',j);proxy.listen(0,'127.0.0.1',r)});
 const origin='http://127.0.0.1:'+proxy.address().port;
 await app.close();app=await buildApp({...fixture.cfg,origin,backgroundS3Only:true,feedS3Only:true},fixture.db,{logger:false,objectStorage:storage});
 browser=await chromium.launch({headless:true,executablePath:process.env.HK_TEST_CHROMIUM||'/usr/bin/chromium',args:['--disable-dev-shm-usage']});
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
 await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await context.addCookies(Object.entries(patient.jar).map(([name,value])=>({name,value,url:origin,httpOnly:true,sameSite:'Lax'})));
 const account='@'+me.login;
 await context.addInitScript(({account,uid})=>{localStorage.setItem('hk_session',JSON.stringify(account));localStorage.setItem('hk_accts',JSON.stringify({[account]:{phone:account,role:'patient',server:true,uid,last:'Browser',first:'Patient',np:false}}));localStorage.setItem('hk_lang','en');},{account,uid:me.id});
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const start=reads.length;
 await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(src=>[...document.images].some(i=>i.getAttribute('src')===src&&i.complete&&i.naturalWidth===64),basePath,{timeout:30000});
 assert.ok(reads.slice(start).some(k=>k.startsWith('/hk-ui-feed/')));
 const api=await page.request.get(origin+bg.url);assert.equal(api.status(),200);assert.deepEqual(await api.body(),png);
 assert.ok(reads.slice(start).some(k=>k.startsWith('/hk-ui-system/')));
 const anonymous=await browser.newContext();assert.equal((await anonymous.request.get(origin+basePath)).status(),401);await anonymous.close();
 console.log('Actual Chromium mobile viewport 390x844: authenticated PWA feed image decoded from mock S3 (64x32), background GET matched bytes, anonymous feed attachment forbidden.');
 console.log('Page errors observed:',errors.length);if(errors.length)console.log('Error types:',[...new Set(errors)].slice(0,5).join('; '));
 await context.close();
}finally{await browser?.close();if(proxy)await new Promise(r=>proxy.close(r));await app?.close();await fixture?.db.end();}
