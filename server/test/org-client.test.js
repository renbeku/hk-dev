// Аптека и лаборатория у пациента и в кабинете без браузера: врачей нет ни на одном экране, записаться можно только на анализы в лабораторию.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { KIND_RIGHTS, PAGE_NEEDS, has } from '../../clinic/kinds.mjs';

const read = (f) => readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
const cut = (s, from, to) => { const i = s.indexOf(from), j = s.indexOf(to, i); assert.ok(i >= 0 && j > i, from); return s.slice(i, j); };
const DOCTORS = /врач|запис(ь|аться)|при[её]м/i;
const branch = { name: 'Север', address: 'ул. Туманяна 1', phone: '+37477123123', duty: true, allDay: false, openTill: '18:00', week: { 1: [['09:00', '18:00']] }, breaks: [] };

test('публичная страница: у аптеки и лаборатории нет врачей, записаться можно только на анализы, у медцентра всё осталось', () => {
  const page = (org, extra = {}) => {
    const root = { innerHTML: '' }, el = { addEventListener() {}, querySelector: () => null, prepend() {} }, src = read('web/p/p.js');
    const w = { document: { addEventListener() {}, documentElement: { style: {}, classList: { add() {}, remove() {}, toggle() {} } }, getElementById: (id) => (id === 'pRoot' ? root : el), querySelectorAll: () => [], createElement: () => ({}) }, addEventListener() {}, requestAnimationFrame() {}, console };
    w.window = w; vm.createContext(w); vm.runInContext(cut(src, "'use strict'", '/* Фон платформы') + '\nwindow.render = render;', w);
    w.render({ kind: 'clinic', org, nick: 'nord', name: 'Норд', demo: false, plan: 'pro', verified: true, specialty: '', city: 'Yerevan', bio: 'О нас', address: 'ул. Абовяна 2', phone: '+37410111111', hours: '', languages: [], education: [], rating: null, reviewsCount: 0, reviews: [], avatar: null, gallery: [], staff: [], clinics: [],
      services: org === 'pharmacy' ? [] : [{ title: 'Кровь', items: [{ name: 'Общий анализ', price: 10, cur: '$', prep: 'Натощак <b>', ready: 0, walkIn: true }] }], branches: org === 'clinic' ? [] : [branch], ...extra });
    return root.innerHTML;
  };
  for (const [org, name] of [['pharmacy', 'Аптека'], ['lab', 'Лаборатория']]) {
    const h = page(org); assert.doesNotMatch(org === 'lab' ? h.replace(/Запись на анализы|Записаться|без записи/g, '') : h, DOCTORS, org); assert.match(h, new RegExp(name + ', г. Yerevan')); assert.match(h, /Открыто до 18:00/); assert.match(h, /Дежурная аптека/);
  }
  for (const x of [/Общий анализ/, /Запись на анализы/, /Подготовка: Натощак &lt;b&gt;/, /Результат в тот же день/, /Можно прийти без записи/]) assert.match(page('lab'), x);
  assert.doesNotMatch(page('lab', { services: [] }), /Записаться|Запись на анализы/, 'анализов нет, записываться не на что'); assert.match(page('clinic'), /Запись на приём/); assert.match(page('clinic'), /Врачи медцентра/);
});

test('приложение: в аптеку записаться нельзя, даже если сервер вдруг прислал врачей, в лабораторию только при наличии анализов; фильтры свои', () => {
  const app = read('app.js'), w = { ORGS: [], clinicOf: () => null }; vm.createContext(w);
  vm.runInContext(cut(app, 'const ORG_NAME =', '/* Своя страница врача').replace(/const /g, 'var '), w);
  const org = (okind) => ({ uid: 'x', org: true, okind, staff: [1] });
  assert.deepEqual(['clinic', 'pharmacy', 'lab'].map((k) => w.canBook(org(k))), [true, false, false]);
  assert.equal(w.canBook({ ...org('lab'), hasSvc: true }), true); assert.equal(w.canBook({ ...org('lab'), hasSvc: true, demo: true }), false); assert.equal(w.canBook({ ...org('pharmacy'), hasSvc: true }), false);
  assert.deepEqual(['clinic', 'pharmacy', 'lab', undefined].map((k) => w.orgName(k)), ['Медцентр', 'Аптека', 'Лаборатория', 'Медцентр']);
  assert.match(app, /ORG_CHIP = \{ 'Клиники': 'clinic', 'Аптеки': 'pharmacy', 'Лаборатории': 'lab' \}/);
  assert.match(cut(read('cabinet.js'), 'window.hkOfflineReview = {', 'open(d)'), /d\.org && !isCenter\(d\)/, 'отзыва о приёме нет');
  const kt = read('android-native/app/src/main/kotlin/site/healk/app/ui/Search.kt');
  assert.match(kt, /if \(d\.lab\(\)\) d\.bool\("hasServices"\) else if \(clinic\) center && \(/, 'Android: запись у медцентра и на анализы');
});

test('кабинет: разделов врачей нет в меню, запись только в лаборатории, прав на лишнее нет ни у одной должности', () => {
  const main = read('clinic/main.mjs'), shown = (kind) => Object.entries(PAGE_NEEDS).filter(([, need]) => has(kind, need)).map(([p]) => p).sort();
  assert.match(main, /const visible = .*PAGE_NEEDS\[name\]/);
  assert.deepEqual(shown('pharmacy'), []); assert.deepEqual(shown('lab'), ['board', 'greetings', 'patients', 'rooms', 'services']);
  for (const kind of ['pharmacy', 'lab']) for (const rights of Object.values(KIND_RIGHTS[kind])) for (const r of [...(kind === 'lab' ? [] : ['appts.manage']), 'doctors.manage', 'departments.manage']) assert.ok(!rights.includes(r), kind + r);
});
