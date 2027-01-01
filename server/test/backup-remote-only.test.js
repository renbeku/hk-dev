import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupState } from '../src/routes/monitor.js';
test('remote-only monitoring recognizes a checksum-verified root receipt without a local archive',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'hk-monitor-backup-'));
 try{
  const receipt={ok:true,verified:true,name:'healkap-backup-synthetic.tar.gz.enc',size:123,at:new Date().toISOString()};
  await writeFile(join(dir,'s3-status.json'),JSON.stringify(receipt));
  const a=await backupState(dir,true);assert.equal(a.name,receipt.name);assert.equal(a.storage,'s3');assert.equal(a.size,123);assert.equal(a.s3.verified,true);
  assert.equal((await backupState(dir,false)).name,null);
  await writeFile(join(dir,'s3-status.json'),JSON.stringify({...receipt,verified:false}));
  assert.equal((await backupState(dir,true)).name,null);
  const name='healkap-backup-local.tar.gz.enc';await writeFile(join(dir,name),'fixture');
  const b=await backupState(dir,true);assert.equal(b.name,name);assert.equal(b.s3.verified,false);
 }finally{await rm(dir,{recursive:true,force:true});}
});
