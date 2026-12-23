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
