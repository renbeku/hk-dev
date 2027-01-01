import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile, mkdir, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { exportExternalMedia, verifyExternalMedia, restoreExternalMedia, MEDIA_MANIFEST_MAX_BYTES, MEDIA_MANIFEST_MAX_OBJECTS } from '../src/external-media-backup.js';
import { digest } from '../src/object-storage.js';

const bytes = Buffer.from('synthetic ciphertext');
const sha = digest(bytes), location = 'f'.repeat(64);
const id = (n) => '00000000-0000-4000-8000-' + n.toString(16).padStart(12,'0');
function db(count) {
  return { async query(sql, params) {
    assert.match(sql,/LIMIT \$1/);
    assert.deepEqual(params, [MEDIA_MANIFEST_MAX_OBJECTS+1]);
    return { rows: Array.from({ length: count }, (_, i) => ({
      id:id(i), source_id:id(i+50000), linked_source_id:id(i+50000), state:'verified',
      class:'messenger', actual_class:'messenger', source_type:'chat_media', actual_source:'chat_media',
      location_sha256:location, sha256:sha, size_bytes:bytes.length, declared_size:bytes.length,
    })) };
  } };
}
function fixtureStorage(onRestore) {
  return { policy:()=>({mode:'prefer',location}),client:()=>({
    readVerified:async()=>bytes,
    putVerified:async(key,payload,hash)=>{
      assert.deepEqual(payload,bytes);
      assert.equal(hash,sha);
      await onRestore(key);
    },
  }) };
}
test('18,000-object v1 manifest exports, verifies and restores, including retry after a partial remote failure',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hk-large-manifest-')), dir=join(root,'media');
  try {
    const q=db(18000), restored=new Set();
    let injectFailure=true;
    const storage=fixtureStorage((key)=>{
      if(injectFailure&&restored.size===100)throw new Error('mock S3 outage');
      restored.add(key);
    });
    assert.equal(await exportExternalMedia(q,storage,dir),18000);
    assert.ok((await stat(join(dir,'manifest.json'))).size>5*1024*1024);
    assert.equal(verifyExternalMedia(dir).length,18000);
    await assert.rejects(restoreExternalMedia(q,storage,dir),/mock S3 outage/);
    assert.equal(restored.size,100);
    injectFailure=false;
    assert.equal(await restoreExternalMedia(q,storage,dir),18000);
    assert.equal(restored.size,18000);
  } finally { await rm(root,{recursive:true,force:true}); }
});
test('excess object count fails before export creates any files or reaches S3',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hk-manifest-limits-')), dir=join(root,'media');
  try {
    await assert.rejects(exportExternalMedia(db(MEDIA_MANIFEST_MAX_OBJECTS+1),{
      policy(){assert.fail('must fail before accessing S3');},
    },dir),/invalid_external_media_manifest/);
    await assert.rejects(stat(dir),{code:'ENOENT'});
  } finally { await rm(root,{recursive:true,force:true}); }
});
test('legacy v1 manifest and exact byte boundary are accepted; one excess byte rejects',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hk-manifest-v1-')), dir=join(root,'media');
  try {
    await mkdir(dir);
    const file=join(dir,'manifest.json');
    const manifest=JSON.stringify({version:1,objects:[]});
    await writeFile(file,manifest);
    assert.deepEqual(verifyExternalMedia(dir),[]);
    await writeFile(file,manifest+' '.repeat(MEDIA_MANIFEST_MAX_BYTES-Buffer.byteLength(manifest)));
    assert.deepEqual(verifyExternalMedia(dir),[]);
    await truncate(file,MEDIA_MANIFEST_MAX_BYTES+1);
    assert.throws(()=>verifyExternalMedia(dir),/invalid_external_media_manifest/);
  } finally { await rm(root,{recursive:true,force:true}); }
});
