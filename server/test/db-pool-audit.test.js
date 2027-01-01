import test from 'node:test';
import assert from 'node:assert/strict';
import {makePool} from '../src/db.js';
test('an idle PostgreSQL connection error is handled instead of terminating Node',async()=>{
 const pool=makePool('postgres://audit:audit@127.0.0.1:5432/audit');
 try{
  assert.ok(pool.listenerCount('error')>0);
  assert.doesNotThrow(()=>pool.emit('error',Object.assign(new Error('synthetic idle connection closed'),{code:'57P01'})));
 }finally{await pool.end();}
});
