// Резервные копии в S3: подпись запросов (AWS Signature V4) и проверка настроек.
// Эталон подписи посчитан библиотекой botocore для тех же данных.
import test from 'node:test';
import assert from 'node:assert/strict';
import { s3Config, signRequest } from '../src/s3.js';

const ENV = { HK_S3_BUCKET: 'my-bucket', HK_S3_ACCESS_KEY: 'AKID', HK_S3_SECRET_KEY: 'SECRET' };

test('подпись V4 совпадает с эталоном botocore', () => {
  const c = s3Config(ENV);
  const r = signRequest(c, 'GET', '', { 'list-type': 2, prefix: 'backups/' }, undefined, new Date('2026-12-22T10:00:00Z'));
  assert.equal(r.url, 'https://s3.twcstorage.ru/my-bucket?list-type=2&prefix=backups%2F');
  assert.equal(r.headers.authorization, 'AWS4-HMAC-SHA256 Credential=AKID/20261222/ru-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=607be4bfb0d432a768663fd24b4267049ce352b1ca765c496df1b192e0801052');
});

test('настройки: обязательные поля и адрес только https', () => {
  assert.throws(() => s3Config({}), /HK_S3_BUCKET, HK_S3_ACCESS_KEY, HK_S3_SECRET_KEY/);
  assert.throws(() => s3Config({ ...ENV, HK_S3_ENDPOINT: 'http://s3.example.com' }), /https/);
  assert.throws(() => s3Config({ ...ENV, HK_S3_BUCKET: 'Bad_Name' }), /HK_S3_BUCKET/);
  const c = s3Config({ ...ENV, HK_S3_KEEP: '5' });
  assert.equal(c.keep, 5);
  assert.equal(c.prefix, 'backups/');
});

test('S3 interrupted download rejects, removes partial and preserves previous file; complete download replaces it', async () => {
  const {createServer} = await import('node:http');
  const {mkdtemp, writeFile, readFile, readdir, rm, stat} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const {get} = await import('../src/s3.js');
  const dir = await mkdtemp(join(tmpdir(), 'hk-s3-test-')), dest = join(dir, 'synthetic.enc');
  await writeFile(dest, 'earlier complete copy');
  let breakTransfer = true;
  const srv = createServer((req, res) => {
    res.writeHead(200, {'content-length': 4096, 'last-modified':'Thu, 31 Dec 2026 10:00:00 GMT'});
    if (breakTransfer) { res.write(Buffer.alloc(100, 1)); setTimeout(() => res.destroy(), 30); }
    else res.end(Buffer.alloc(4096, 2));
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const c = s3Config({...ENV, HK_S3_ENDPOINT: 'http://127.0.0.1:' + srv.address().port});
  try {
    await assert.rejects(get(c, 'synthetic.enc', dest));
    assert.equal(await readFile(dest, 'utf8'), 'earlier complete copy');
    assert.deepEqual(await readdir(dir), ['synthetic.enc']);
    breakTransfer = false;
    await get(c, 'synthetic.enc', dest);
    assert.deepEqual(await readFile(dest), Buffer.alloc(4096, 2));
    assert.equal((await stat(dest)).mtime.toISOString(), '2026-12-31T10:00:00.000Z');
    assert.deepEqual(await readdir(dir), ['synthetic.enc']);
  } finally { await new Promise(resolve => srv.close(resolve)); await rm(dir, {recursive:true,force:true}); }
});

test('backup PUT is attested by exact streaming GET, corrupted or truncated readback fails',async()=>{
 const {putVerifiedBackup}=await import('../src/s3.js');
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),http=await import('node:http');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'hk-up-'));
 const file=path.join(dir,'synthetic.enc');const data=Buffer.alloc(200000,19);await fs.writeFile(file,data);
 let bytes,corrupt=false,truncate=false;
 const server=http.createServer(async(req,res)=>{
  if(req.method==='PUT'){const parts=[];for await(const b of req)parts.push(b);bytes=Buffer.concat(parts);res.end();return;}
  if(req.method==='GET'){const b=corrupt?Buffer.alloc(bytes.length,1):truncate?bytes.subarray(0,10):bytes;res.writeHead(200,{'Content-Type':'application/octet-stream'});res.end(b);return;}
  res.writeHead(405);res.end();
 });
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const c=s3Config({HK_S3_ENDPOINT:'http://127.0.0.1:'+server.address().port,HK_S3_REGION:'test',HK_S3_BUCKET:'test-bucket',HK_S3_ACCESS_KEY:'dummy',HK_S3_SECRET_KEY:'dummy'});
  assert.equal(await putVerifiedBackup(c,file),'backups/synthetic.enc');
  assert.deepEqual(bytes,data);
  corrupt=true;await assert.rejects(()=>putVerifiedBackup(c,file),/checksum mismatch/);
  corrupt=false;truncate=true;await assert.rejects(()=>putVerifiedBackup(c,file),/checksum mismatch/);
 }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
});

test('backup rotation protects this verified key and checks its bytes again after retention', async () => {
  const { createServer } = await import('node:http');
  const { mkdtemp, readFile, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { putRotateVerifiedBackup, verifyBackup } = await import('../src/s3.js');
  const dir = await mkdtemp(join(tmpdir(), 'hk-rotation-'));
  const name = 'healkap-backup-2027-01-01-120000-00000000.tar.gz.enc';
  const fresh = 'backups/' + name;
  const old = 'backups/healkap-backup-2027-01-01-120000-ffffffff.tar.gz.enc';
  const file = join(dir, name), bytes = Buffer.from('new synthetic archive');
  await writeFile(file, bytes);
  const objects = new Map();
  const deleted = [];
  let afterList = false, failure, hideCurrent = false;
  const server = createServer(async (request, reply) => {
    const url = new URL(request.url, 'http://localhost');
    const key = url.pathname.slice('/my-bucket/'.length);
    if (request.method === 'PUT') {
      const chunks = [];
      for await (const part of request) chunks.push(part);
      objects.set(key, Buffer.concat(chunks));
      afterList = false;
      return reply.end();
    }
    if (request.method === 'DELETE') {
      deleted.push(key);
      if (failure === 'delete') return reply.writeHead(503).end();
      objects.delete(key);
      return reply.writeHead(204).end();
    }
    if (url.searchParams.has('list-type')) {
      afterList = true;
      if (failure === 'list') return reply.writeHead(503).end();
      return reply.end('<ListBucketResult>' + [...objects.keys()]
        .filter((k) => !hideCurrent || k !== fresh)
        .map((k) => '<Contents><Key>' + k + '</Key></Contents>').join('') + '</ListBucketResult>');
    }
    if ((afterList && failure === 'missing') || !objects.has(key)) return reply.writeHead(404).end();
    if (afterList && failure === 'empty-success') return reply.writeHead(204).end();
    if (afterList && failure === 'wrong-size') return reply.end(bytes.subarray(1));
    if (afterList && failure === 'wrong-sha') return reply.end(Buffer.alloc(bytes.length));
    reply.end(objects.get(key));
  });
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const c = s3Config({ ...ENV, HK_S3_KEEP: '1', HK_S3_ENDPOINT: 'http://127.0.0.1:' + server.address().port });
    objects.set(old, Buffer.from('old'));
    hideCurrent = true;
    await putRotateVerifiedBackup(c, file);
    assert.equal(objects.size, 2);
    assert.deepEqual(deleted, []);
    hideCurrent = false;
    assert.equal(await putRotateVerifiedBackup(c, file), fresh);
    assert.deepEqual(deleted, [old]);
    assert.deepEqual(objects.get(fresh), bytes);
    for (const mode of ['list', 'delete', 'missing', 'empty-success', 'wrong-size', 'wrong-sha']) {
      objects.set(old, Buffer.from('old'));
      failure = mode;
      await assert.rejects(putRotateVerifiedBackup(c, file));
      assert.deepEqual(await readFile(file), bytes);
    }
    failure = undefined;
    await putRotateVerifiedBackup(c, file);
    await verifyBackup(c, file);
    assert.deepEqual([...objects.keys()], [fresh]);
    objects.delete(fresh);
    await assert.rejects(verifyBackup(c, file));
    assert.deepEqual(await readFile(file), bytes);
  } finally { await new Promise((resolve) => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});
