import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEntry } from '../src/guards.js';

const req = (e) => ({ headers: e ? { 'x-hk-entry': e } : {} });
const on = { entryEnforce: true }, off = { entryEnforce: false };

test('адрес входа: /garant только для владельца, /master только для админов', () => {
  assert.equal(checkEntry(on, req('owner'), 'superadmin'), true);
  assert.equal(checkEntry(on, req('admin'), 'admin'), true);
  assert.equal(checkEntry(on, req('owner'), 'admin'), false);   // админ через адрес владельца
  assert.equal(checkEntry(on, req('admin'), 'superadmin'), false);
  assert.equal(checkEntry(on, req('none'), 'admin'), false);    // прямой /api без префикса панели
  assert.equal(checkEntry(on, req(null), 'superadmin'), false); // заголовка нет
  assert.equal(checkEntry(on, req('owner')), true);             // до выбора роли достаточно любого адреса панели
  assert.equal(checkEntry(on, req('none')), false);
  assert.equal(checkEntry(off, req(null), 'admin'), true);      // проверка выключена (локальная разработка)
});
