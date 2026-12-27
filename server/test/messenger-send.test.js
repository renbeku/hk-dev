// Отправка из приложения (messenger.js) без браузера: пока шифрование не готово, ни текст, ни файл с устройства не уходят.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../messenger.js', import.meta.url), 'utf8');
const cut = (from, to) => { const i = src.indexOf(from), j = src.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return src.slice(i, j); };

function phone(state) {
  const net = [], toasts = [], box = [], chat = { sid: 'c1', msgs: [] }, input = { value: '' };
  const w = { console, setTimeout, Date, Math, Error, Object, encodeURIComponent, URL: { createObjectURL: () => 'blob:x' }, active: chat, current: 'chat', input, chats: [chat, { sid: 'c2', msgs: [] }], fwdSel: null, window: {}, net,
    E2: { init: async () => state, state: () => state, peerReady: async () => ({ key: 1 }), peerKey: async () => ({ key: 1 }), encFile: async () => ({ blob: 'закрыто', info: {} }), encrypt: async () => 'закрыто', keep: async () => {}, fileSet() {}, outbox: { add: async (x) => box.push(x), remove: async () => {} } },
    fetch: async (url, o) => { net.push([url, o.body]); return { ok: true, json: async () => ({ id: 'f1' }) }; }, srvApi: async (m, url, body) => { net.push([url, body]); return url.endsWith('/forward') ? { sent: 1, results: [{ ok: true, chat: 'c2', message: { id: 'n' } }] } : { id: 'm1', type: body.type }; },
    toast: (t) => toasts.push(t), $: () => null, renderChat() {}, renderList() {}, loadChats() {}, syncSend() {}, e2Restore() {}, e2Info() {}, closeSheet2() {}, peerOf: () => 'u2', srvMsg: (m) => m, decOne: async () => {}, withCaption: (a) => a };
  vm.createContext(w);
  vm.runInContext(cut("  const ERR = {", "  const srvLogged") + cut("  const KIND = {", "  async function uploadMedia") + cut("  async function uploadMedia", "  function srvSendFile") + cut("  async function fwdSend", "  document.addEventListener('click', e => {\n    const a = e.target.closest('[data-msg-act]')")
    + '\nObject.assign(this, { srvSend, fwdSend });', w);
  return { w, net, toasts, box, chat, input };
}
const file = { file: { type: 'image/png' }, name: 'a.png' };
const KINDS = [[{ type: 'text', text: 'Болит голова' }, { type: 'text', body: 'Болит голова' }], [{ type: 'geo' }, { type: 'geo', location: { lat: 1, lng: 2 } }], [{ type: 'voice' }, { type: 'voice', duration: 3 }, file], [{ type: 'photo' }, { type: 'photo' }, file]];

test('шифрование не готово: ничего не отправлено, текст вернулся в строку ввода, причина понятна', async () => {
  for (const [state, why] of [['unsupported', /Обновите браузер/], ['off', /Не удалось зашифровать/], ['error', /Не удалось зашифровать/], ['loading', /Не удалось зашифровать/], ['restore', /откройте ключ/]]) {
    for (const [local, payload, upload] of KINDS) {
      const p = phone(state); await p.w.srvSend(p.chat, { me: true, ...local }, payload, upload);
      assert.deepEqual(p.net, [], `${state}, ${payload.type}`); assert.match(p.toasts[0], why); assert.equal(p.chat.msgs.length, 0); assert.equal(p.input.value, local.text || '');
      // Сообщение из ожидающих остаётся ждать.
      const l = { id: 'p1', ...local }; await p.w.srvSend(p.chat, l, payload, upload, true); assert.deepEqual(p.net, []); assert.equal(l.waiting, true);
    }
    for (const o of [{ id: 'm', type: 'text', text: 'Старый текст' }, { id: 'm', type: 'text', enc: true, plain: { body: 'x' } }]) {
      const p = phone(state); p.w.fwdSel = { c: p.chat, o, to: new Set(['c2']) }; await p.w.fwdSend(); assert.deepEqual(p.net, [], 'пересылка, ' + state); assert.match(p.toasts[0], why);
    }
  }
});
test('шифрование готово: уходит только закрытое содержимое, и прежнее открытое сообщение тоже', async () => {
  for (const [local, payload, upload] of KINDS) {
    const p = phone('ready'); await p.w.srvSend(p.chat, { me: true, ...local }, payload, upload);
    const last = p.net.at(-1)[1]; assert.equal(last.enc, 'закрыто'); assert.ok(!('body' in last) && !('location' in last) && !('reply' in last)); if (upload) { assert.match(p.net[0][0], /enc=1/); assert.equal(p.net[0][1], 'закрыто'); }
  }
  const p = phone('ready'); p.w.fwdSel = { c: p.chat, o: { id: 'm', type: 'text', text: 'Старый текст' }, to: new Set(['c2']) }; await p.w.fwdSend();
  assert.equal(JSON.stringify(p.net[0][1]), JSON.stringify({ to: ['c2'], enc: { c2: 'закрыто' } }));
  const q = phone('ready'); q.w.fwdSel = { c: q.chat, o: { id: 'm', type: 'photo' }, to: new Set(['c2']) }; await q.w.fwdSend(); assert.deepEqual(q.net, [], 'открытый файл сначала шифруется в своём чате');
});
