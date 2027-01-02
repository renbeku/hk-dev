// Media storage, deliberately separate from root-only backup S3 credentials.
// First phase handles bounded buffers (backgrounds); large-file streaming is a later phase.
import { createHash } from 'node:crypto';
import { signRequest } from './s3.js';

export const STORAGE_CLASSES = Object.freeze(['backup','feed','messenger','market','medical','profiles','system','organizations','reports']);
const mediaClasses = STORAGE_CLASSES.filter(c => c !== 'backup');
const modes = new Set(['legacy','mirror','prefer']);
const validHash = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export const BUFFER_LIMIT = 26 * 1024 * 1024;
export const CHUNK_SIZE = 1024 * 1024;
export function chunkDigests(b) { const out=[]; for(let at=0;at<b.length;at+=CHUNK_SIZE)out.push(digest(b.subarray(at,at+CHUNK_SIZE)));return out; }
export const digest = b => createHash('sha256').update(b).digest('hex');
export const objectKey = id => {
  if (!uuid.test(id)) throw new Error('invalid_object_id');
  return 'objects/' + id;
};
export class ObjectStorageError extends Error {
  constructor(code) { super(code); this.name = 'ObjectStorageError'; this.code = code; }
}

export function objectStorageConfig(env = process.env) {
  const result = {}, buckets = new Set(), accessKeys = new Set();
  if (env.HK_OBJECT_BACKUP_MODE && env.HK_OBJECT_BACKUP_MODE !== 'legacy') throw new Error('Backup is not an API storage class');
  for (const cls of mediaClasses) {
    const prefix = 'HK_OBJECT_' + cls.toUpperCase() + '_';
    const mode = env[prefix + 'MODE'] || 'legacy';
    if (!modes.has(mode)) throw new Error(prefix + 'MODE invalid');
    if (mode === 'legacy') { result[cls] = Object.freeze({ mode }); continue; }
    const endpoint = (env[prefix + 'ENDPOINT'] || '').replace(/\/+$/, '');
    const region = env[prefix + 'REGION'] || '';
    const bucket = env[prefix + 'BUCKET'] || '';
    const accessKey = env[prefix + 'ACCESS_KEY'] || '';
    const secretKey = env[prefix + 'SECRET_KEY'] || '';
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(endpoint) ||
        !/^[a-z0-9-]{1,63}$/.test(region) || !/^[a-z0-9][a-z0-9.-]{1,62}$/.test(bucket) ||
        !accessKey || !secretKey) throw new Error(prefix + 'CONFIG incomplete or invalid');
    // Reject accidental sharing among configured media classes. Bucket/IAM permissions
    // themselves are verified against the provider at deployment, not claimed here.
    const bucketId = endpoint.toLowerCase() + '/' + bucket;
    if (buckets.has(bucketId) || accessKeys.has(accessKey)) throw new Error('Media storage classes require distinct buckets and access keys');
    buckets.add(bucketId); accessKeys.add(accessKey);
    const location = digest(JSON.stringify([endpoint.toLowerCase(), region, bucket]));
    result[cls] = Object.freeze({ mode, endpoint, region, bucket, accessKey, secretKey, location });
  }
  return Object.freeze(result);
}

function validateObject(size, sha) {
  if (!Number.isSafeInteger(size) || size < 0 || size > BUFFER_LIMIT || !validHash.test(sha))
    throw new ObjectStorageError('invalid_object_metadata');
}
async function consume(response, expected) {
  const chunks = []; let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > expected) throw new ObjectStorageError('object_size_mismatch');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
  if (total !== expected) throw new ObjectStorageError('object_size_mismatch');
  return Buffer.concat(chunks, total);
}

// Per-client, per-process rolling window. Only traffic already made by the app
// is observed, with constant memory and no storage requests for monitoring.
const METRIC_SECONDS = 60;
function requestMetrics() {
  const bins = new Array(METRIC_SECONDS);
  let lastAt = null, lastSecond, unavailable;
  function bin() {
    const second = Math.floor(performance.now() / 1000), slot = second % METRIC_SECONDS;
    if (bins[slot]?.second !== second) bins[slot] = { second, requests: 0, errors: 0, responses: 0, ms: 0, verifiedBytes: 0 };
    return bins[slot];
  }
  return {
    record(ms, error, inaccessible) {
      const sample = bin();
      sample.requests++;
      sample.errors += Number(error);
      if (ms !== null) {
        sample.responses++;
        sample.ms += ms;
      }
      lastSecond = sample.second;
      lastAt = new Date().toISOString();
      unavailable = inaccessible;
    },
    verified(bytes) { bin().verifiedBytes += bytes; },
    snapshot() {
      if (lastAt === null) return null;
      const cutoff = Math.floor(performance.now() / 1000) - METRIC_SECONDS;
      let requests = 0, errors = 0, responses = 0, ms = 0, verifiedBytes = 0;
      for (const sample of bins) {
        if (!sample || sample.second <= cutoff) continue;
        requests += sample.requests;
        errors += sample.errors;
        responses += sample.responses;
        ms += sample.ms;
        verifiedBytes += sample.verifiedBytes;
      }
      return { lastAt, recent: lastSecond > cutoff, unavailable, requests, errors, verifiedBytes,
        avgMs: responses ? Math.round(ms * 10 / responses) / 10 : null };
    },
  };
}

/** Private server-to-S3 transport. No redirects, no public URLs, bounded timeout/response.
 * Conditional PUT never intentionally overwrites a previously reserved key.
 * Read-back SHA-256, not an ETag, decides whether data is verified. */
export function makeS3ObjectClient(config, { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  const metrics = requestMetrics();
  async function request(method, key, body, range) {
    const { url, headers } = signRequest(config, method, key, {}, body ? digest(body) : undefined);
    const start = performance.now();
    let failed = true, inaccessible = true, headerMs = null;
    try {
      const response = await fetchImpl(url, { method, headers: { ...headers, ...(body ? {
        'content-type':'application/octet-stream', 'content-length':String(body.length), 'if-none-match':'*'
      } : {}), ...(range ? { range } : {}) }, ...(body ? { body } : {}), redirect:'manual', signal: AbortSignal.timeout(timeoutMs) });
      headerMs = performance.now() - start;
      failed = method === 'PUT' ? ![200, 201, 204, 412].includes(response.status) : response.status !== (range ? 206 : 200);
      inaccessible = response.status >= 500 || response.status === 401 || response.status === 403;
      return response;
    } catch { throw new ObjectStorageError('object_transport_failed'); }
    finally { metrics.record(headerMs, failed, inaccessible); }
  }
  async function readVerified(id, size, sha) {
    validateObject(size, sha);
    const res = await request('GET', objectKey(id));
    if (res.status !== 200) { await res.body?.cancel().catch(() => {}); throw new ObjectStorageError('object_get_failed'); }
    let bytes;
    try { bytes = await consume(res, size); }
    catch (e) { if (e instanceof ObjectStorageError) throw e; throw new ObjectStorageError('object_transport_failed'); }
    if (digest(bytes) !== sha) throw new ObjectStorageError('object_hash_mismatch');
    metrics.verified(bytes.length);
    return bytes;
  }
  async function readChunkVerified(id, total, index, sha) {
    if(!Number.isSafeInteger(total)||total<1||total>BUFFER_LIMIT||!Number.isSafeInteger(index)||index<0||!validHash.test(sha))
      throw new ObjectStorageError('invalid_object_metadata');
    const start=index*CHUNK_SIZE,end=Math.min(start+CHUNK_SIZE,total)-1;
    if(start>end)throw new ObjectStorageError('invalid_object_range');
    const res=await request('GET',objectKey(id),null,`bytes=${start}-${end}`);
    if(res.status!==206 || res.headers.get('content-range')!==`bytes ${start}-${end}/${total}`){
      await res.body?.cancel().catch(()=>{});throw new ObjectStorageError('object_range_failed');
    }
    let bytes;try{bytes=await consume(res,end-start+1);}
    catch(e){if(e instanceof ObjectStorageError)throw e;throw new ObjectStorageError('object_transport_failed');}
    if(digest(bytes)!==sha)throw new ObjectStorageError('object_hash_mismatch');
    metrics.verified(bytes.length);
    return bytes;
  }
  async function putVerified(id, payload, sha) {
    if (!Buffer.isBuffer(payload)) throw new ObjectStorageError('invalid_object_payload');
    validateObject(payload.length, sha);
    if (digest(payload) !== sha) throw new ObjectStorageError('object_hash_mismatch');
    const res = await request('PUT', objectKey(id), payload);
    await res.body?.cancel().catch(() => {});
    if (![200,201,204,412].includes(res.status)) throw new ObjectStorageError('object_put_failed');
    // 412 means an earlier attempt may have succeeded: verify rather than overwrite.
    await readVerified(id, payload.length, sha);
  }
  return Object.freeze({ putVerified, readVerified, readChunkVerified, metrics: metrics.snapshot });
}

export function makeObjectStorage(config = objectStorageConfig({}), { clientFactory = makeS3ObjectClient } = {}) {
  const clients = new Map();
  function policy(cls) {
    if (!mediaClasses.includes(cls)) throw new ObjectStorageError('invalid_media_class');
    return config[cls] || { mode:'legacy' };
  }
  function client(cls) {
    const p = policy(cls);
    if (p.mode === 'legacy') throw new ObjectStorageError('object_storage_disabled');
    if (!clients.has(cls)) clients.set(cls, clientFactory(p));
    return clients.get(cls);
  }
  return Object.freeze({ policy, client, metrics: (cls) => clients.get(cls)?.metrics?.() ?? null });
}
