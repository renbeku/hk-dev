import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { objectStorageConfig, makeObjectStorage, makeS3ObjectClient, digest, objectKey, BUFFER_LIMIT } from '../src/object-storage.js';

const configFor=(cls,mode='prefer')=>{
  const pre='HK_OBJECT_'+cls.toUpperCase()+'_';
  return Object.fromEntries(Object.entries({MODE:mode,ENDPOINT:'https://s3.example.test',REGION:'test-1',BUCKET:'hk-'+cls,ACCESS_KEY:'synthetic-'+cls,SECRET_KEY:'dummy-'+cls}).map(([k,v])=>[pre+k,v]));
};
function fakeS3() {
  const data=new Map(), calls=[];
  let behavior='';
  const fetchImpl=async(url,opts)=>{
    assert.equal(opts.redirect,'manual');
    assert.ok(opts.signal instanceof AbortSignal);
    assert.match(opts.headers.authorization,/^AWS4-HMAC-SHA256/);
    const key=new URL(url).pathname;
    calls.push([opts.method,key]);
    if(behavior==='network') throw Error('synthetic secret never exposed');
    if(behavior==='redirect') return new Response(null,{status:302,headers:{location:'https://other.example.test'}});
    if(opts.method==='PUT'){
      assert.equal(opts.headers['if-none-match'],'*');
      if(data.has(key)) return new Response(null,{status:412});
      assert.equal(opts.headers['x-amz-content-sha256'],digest(opts.body));
      data.set(key,Buffer.from(opts.body));
      if(behavior==='lost') throw Error('lost response after successful put');
      return new Response(null,{status:200});
    }
    if(!data.has(key)) return new Response(null,{status:404});
    return new Response(data.get(key),{status:200});
  };
  return {data,calls,fetchImpl,set:b=>{behavior=b;}};
}

test('legacy default ignores root-only backup credentials and performs no network I/O',()=>{
  const cfg=objectStorageConfig({HK_S3_BUCKET:'backup-only',HK_S3_ACCESS_KEY:'backup-access',HK_S3_SECRET_KEY:'backup-key'});
  const storage=makeObjectStorage(cfg,{clientFactory:()=>assert.fail('client must not be created')});
  assert.equal(storage.policy('system').mode,'legacy');
  assert.throws(()=>storage.client('system'),/disabled/);
  assert.throws(()=>storage.client('backup'),/invalid_media_class/);
});
test('explicit classes require HTTPS and separate bucket/credentials; inactive incomplete values ignored',()=>{
  const a=configFor('system'), b=configFor('feed');
  assert.equal(objectStorageConfig({...a,...b}).system.mode,'prefer');
  assert.throws(()=>objectStorageConfig({...a,HK_OBJECT_SYSTEM_ENDPOINT:'http://s3.example.test'}),/invalid/);
  assert.throws(()=>objectStorageConfig({...a,...b,HK_OBJECT_FEED_BUCKET:'hk-system'}),/distinct/);
  assert.throws(()=>objectStorageConfig({...a,...b,HK_OBJECT_FEED_ACCESS_KEY:'synthetic-system'}),/distinct/);
  assert.throws(()=>objectStorageConfig({HK_OBJECT_BACKUP_MODE:'mirror'}),/not an API/);
  assert.equal(objectStorageConfig({HK_OBJECT_SYSTEM_ENDPOINT:'broken'}).system.mode,'legacy');
});
test('private conditional PUT and readback verify size/hash; lost response can retry same identity',async()=>{
  const f=fakeS3(), c=makeS3ObjectClient(objectStorageConfig(configFor('system')).system,{fetchImpl:f.fetchImpl});
  const id=randomUUID(), bytes=Buffer.from('synthetic bytes'), sha=digest(bytes);
  f.set('lost'); await assert.rejects(c.putVerified(id,bytes,sha),/object_transport_failed/);
  f.set(''); await c.putVerified(id,bytes,sha);
  assert.equal(f.data.size,1);
  assert.deepEqual(await c.readVerified(id,bytes.length,sha),bytes);
  assert.equal(f.calls.filter(x=>x[0]==='PUT').length,2);
  const key='/hk-system/'+objectKey(id);
  f.data.set(key,Buffer.alloc(bytes.length,1));
  await assert.rejects(c.putVerified(id,bytes,sha),/object_hash_mismatch/);
  assert.deepEqual(f.data.get(key),Buffer.alloc(bytes.length,1),'never overwrite corrupt existing key');
  f.data.set(key,Buffer.alloc(bytes.length+1));
  await assert.rejects(c.readVerified(id,bytes.length,sha),/object_size_mismatch/);
  await assert.rejects(c.readVerified(id,BUFFER_LIMIT+1,sha),/invalid_object_metadata/);
});
test('network/redirect errors are contained, keys opaque and credentials not reflected in errors',async()=>{
  const f=fakeS3(), c=makeS3ObjectClient(objectStorageConfig(configFor('system')).system,{fetchImpl:f.fetchImpl});
  const id=randomUUID(),b=Buffer.alloc(0),sha=digest(b);
  await c.putVerified(id,b,sha);
  assert.deepEqual(await c.readVerified(id,0,sha),b);
  f.set('network'); await assert.rejects(c.readVerified(id,0,sha),e=>e.message==='object_transport_failed');
  f.set('redirect'); await assert.rejects(c.readVerified(id,0,sha),/object_get_failed/);
  assert.throws(()=>objectKey('../secret'),/invalid_object_id/);
});
