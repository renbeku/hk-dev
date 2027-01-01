import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {encryptFile,decryptFile} from '../src/filecrypt.js';

test('streamed encrypted backups round-trip zero, one and several chunks of synthetic bytes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'hk-backup-test-')), pair=generateKeyPairSync('x25519');
 const pub=pair.publicKey.export({type:'spki',format:'pem'}),priv=pair.privateKey.export({type:'pkcs8',format:'pem'});
 try {
  for(const [i,bytes] of [Buffer.alloc(0),Buffer.from([1]),Buffer.alloc(155000,7)].entries()){
   const input=join(dir,'in-'+i),encrypted=input+'.enc',output=input+'.out';
   await writeFile(input,bytes);await encryptFile(input,encrypted,pub);await decryptFile(encrypted,output,priv);
   assert.deepEqual(await readFile(output),bytes);
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});
