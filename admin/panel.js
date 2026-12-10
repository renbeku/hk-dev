// Панель суперадмина HealKap. Без внешних зависимостей, без innerHTML с данными (защита от XSS).
const API = '/api/panel';
const ERR = {
  unauthorized: 'Сеанс закончился. Войдите снова.', forbidden: 'Нет доступа.', owner_only: 'Только для владельца.', missing_permission: 'Нет нужного права.',
  cooldown: 'Глобальные изменения временно закрыты после смены ключей.', reason_required: 'Укажите причину (не короче 3 символов).', confirm_required: 'Нужно подтверждение.',
  feature_protected: 'Эта возможность защищена от изменений.', clinical_data_forbidden: 'Клинические данные панели недоступны.', preview_mismatch: 'Текст или аудитория изменились. Повторите предпросмотр.',
  login_failed: 'Не удалось войти по ключу.', invalid_token: 'Ссылка недействительна или устарела.', stepup_failed: 'Проверка личности не пройдена.', bad_background: 'Недопустимое значение фона.',
  bad_transition: 'Этот переход статуса недопустим.',
};
const $app = document.getElementById('app');
const state = { me: null, page: 'home', sub: null };

// ---- Помощники ----
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'value') el.value = v; else if (k === 'style') el.style.cssText = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
const fmt = (d) => (d ? new Date(d).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—');
function toast(msg) { const t = h('div', { class: 'toast' }, msg); document.body.append(t); setTimeout(() => t.remove(), 3500); }
const b64 = {
  dec: (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4)); return Uint8Array.from(bin, (c) => c.charCodeAt(0)).buffer; },
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
};

async function api(method, path, body, { retry = true } = {}) {
  const res = await fetch(API + path, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-hk-csrf': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (data.error === 'stepup_required' && retry) { await stepUp(); return api(method, path, body, { retry: false }); }
  if (res.status === 401 && state.me) { state.me = null; renderLogin(); }
  const e = new Error(ERR[data.error] || (data.error === 'bad_request' ? 'Проверьте введённые данные.' : data.error === 'maintenance' ? 'Режим обслуживания.' : 'Ошибка: ' + (data.error || res.status)));
  e.code = data.error; e.data = data; throw e;
}
const act = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toast(e.message); return null; } };

// ---- WebAuthn ----
function creationOpts(o) {
  return { ...o, challenge: b64.dec(o.challenge), user: { ...o.user, id: b64.dec(o.user.id) }, excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: b64.dec(c.id) })) };
}
function requestOpts(o) { return { ...o, challenge: b64.dec(o.challenge), allowCredentials: (o.allowCredentials || []).map((c) => ({ ...c, id: b64.dec(c.id) })) }; }
const toJSON = (cred, extra) => ({ id: cred.id, rawId: b64.enc(cred.rawId), type: cred.type, clientExtensionResults: cred.getClientExtensionResults(), response: Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, v instanceof ArrayBuffer ? b64.enc(v) : v])) });

async function passkeyLogin() {
  const o = await api('POST', '/auth/login/options', {});
  const cred = await navigator.credentials.get({ publicKey: requestOpts(o.options) });
  const r = cred.response;
  return api('POST', '/auth/login/verify', { challengeId: o.challengeId, response: toJSON(cred, { clientDataJSON: r.clientDataJSON, authenticatorData: r.authenticatorData, signature: r.signature, userHandle: r.userHandle }) });
}
async function stepUp() {
  await confirmModal('Подтвердите личность', 'Для этого действия нужна повторная проверка ключом доступа (Face ID).', 'Подтвердить');
  const o = await api('POST', '/auth/stepup/options', {});
  const cred = await navigator.credentials.get({ publicKey: requestOpts(o.options) });
  const r = cred.response;
  await api('POST', '/auth/stepup/verify', { challengeId: o.challengeId, response: toJSON(cred, { clientDataJSON: r.clientDataJSON, authenticatorData: r.authenticatorData, signature: r.signature, userHandle: r.userHandle }) });
}
async function enrollKey(token, label) {
  const o = await api('POST', '/enroll/options', { token });
  const cred = await navigator.credentials.create({ publicKey: creationOpts(o.options) });
  const r = cred.response;
  return api('POST', '/enroll/verify', { token, challengeId: o.challengeId, label, response: toJSON(cred, { clientDataJSON: r.clientDataJSON, attestationObject: r.attestationObject, transports: r.getTransports ? r.getTransports() : [] }) });
}

// ---- Модальные окна ----
function modal(build) {
  return new Promise((resolve) => {
    const close = (v) => { m.remove(); resolve(v); };
    const m = h('div', { class: 'modal', onclick: (e) => { if (e.target === m) close(null); } }, h('div', {}, build(close)));
    document.body.append(m);
  });
}
const confirmModal = (title, text, okLabel = 'Да', danger = false) => modal((close) => [h('h2', {}, title), h('p', {}, text), h('div', { class: 'row' }, h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => close(true) }, okLabel), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]).then((v) => { if (!v) throw new Error('Отменено'); return v; });
const askReason = (title, text, { danger = false, okLabel = 'Подтвердить', needConfirm = false } = {}) => modal((close) => {
  const reason = h('textarea', { rows: 3, placeholder: 'Причина' });
  return [h('h2', {}, title), h('p', { class: 'muted' }, text), h('label', {}, 'Причина (попадёт в журнал)'), reason,
    h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => (reason.value.trim().length >= 3 ? close(reason.value.trim()) : toast('Укажите причину')) }, okLabel), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))];
});

// ---- Вход и настройка ----
function renderLogin(msg) {
  $app.replaceChildren(h('div', { class: 'center' }, h('h1', {}, 'HealKap'), h('p', { class: 'muted' }, 'Панель управления платформой. Вход только по ключу доступа.'),
    msg ? h('p', { class: 'banner red' }, msg) : null,
    h('button', { class: 'btn primary', style: 'width:100%', onclick: async (e) => { e.target.disabled = true; try { await passkeyLogin(); await boot(); } catch (er) { renderLogin(er.name === 'NotAllowedError' ? 'Вход отменён.' : er.message); } } }, 'Войти с Face ID / ключом')));
}
function renderEnroll(token) {
  const box = h('div', { class: 'center' });
  const draw = (info, codes) => {
    box.replaceChildren(h('h1', {}, 'Добавление ключа доступа'));
    if (codes) {
      box.append(h('p', { class: 'banner' }, 'Сохраните коды восстановления. Они показаны один раз. Храните распечатку отдельно от телефона.'), h('pre', { class: 'card' }, codes.join('\n')), h('button', { class: 'btn primary', onclick: () => { location.hash = ''; location.reload(); } }, 'Я сохранил(а) коды'));
      return;
    }
    box.append(h('p', { class: 'muted' }, info ? `Добавлено ключей: ${info.have} из ${info.need}.` : 'Нужен ключ доступа этого устройства.'));
    if (info && info.have === 1 && info.need === 2) box.append(h('p', { class: 'banner' }, 'Теперь добавьте резервный ключ: другое устройство или аппаратный ключ.'));
    box.append(h('button', { class: 'btn primary', style: 'width:100%', onclick: async () => {
      try { const r = await enrollKey(token, info && info.have ? 'Резервный ключ' : 'Основной ключ'); r.done ? (r.recoveryCodes ? draw(r, r.recoveryCodes) : (toast('Готово'), location.hash = '', setTimeout(() => location.reload(), 800))) : draw(r); } catch (e) { toast(e.name === 'NotAllowedError' ? 'Отменено' : e.message); }
    } }, info && info.have ? 'Добавить резервный ключ' : 'Добавить ключ'));
  };
  draw(null); $app.replaceChildren(box);
}

// ---- Каркас ----
const NAV = [
  ['home', 'Главная', () => true], ['admins', 'Админы', (m) => m.role === 'superadmin'],
  ['moderation', 'Модерация', () => true], ['subs', 'Подписки', (m) => m.role === 'superadmin'],
  ['settings', 'Настройки', (m) => m.role === 'superadmin'], ['audit', 'Журнал', () => true], ['security', 'Безопасность', () => true],
];
const PAGES = { home: pgHome, admins: pgAdmins, moderation: pgModeration, subs: pgSubs, settings: pgSettings, audit: pgAudit, security: pgSecurity };

async function render() {
  const main = h('main');
  const tabs = h('nav', { class: 'tabs' }, NAV.filter((n) => n[2](state.me)).map(([id, label]) => h('button', { class: state.page === id ? 'on' : '', onclick: () => { state.page = id; state.sub = null; render(); } }, label)));
  $app.replaceChildren(h('div', { class: 'shell' }, h('aside', { class: 'side' }, h('div', { class: 'brand' }, 'HealKap · панель'), tabs),
    h('div', { class: 'col' }, h('header', { class: 'top' }, h('h1', {}, NAV.find((n) => n[0] === state.page)[1]), h('span', { class: 'badge' }, state.me.role === 'superadmin' ? 'Владелец' : 'Админ'),
      h('button', { class: 'btn sm', onclick: async () => { await act(() => api('POST', '/auth/logout', {})); state.me = null; renderLogin(); } }, 'Выйти')), main)));
  if (state.me.cooldownUntil) main.append(h('div', { class: 'banner' }, `После смены ключей глобальные изменения закрыты до ${fmt(state.me.cooldownUntil)}.`));
  try { await PAGES[state.page](main); } catch (e) { main.append(h('div', { class: 'banner red' }, e.message)); }
}
const reload = () => render();

// ---- Страницы ----
async function pgHome(el) {
  const d = await api('GET', '/dashboard');
  el.append(h('div', { class: 'card row sp' }, h('div', {}, h('b', {}, 'Статус платформы'), h('div', { class: 'muted' }, d.maintenance.enabled ? 'Режим обслуживания включён' : 'Работает в штатном режиме')), h('span', { class: 'badge ' + (d.maintenance.enabled ? 'red' : 'green') }, d.maintenance.enabled ? 'Обслуживание' : 'Онлайн')));
  if (d.pendingRecovery) el.append(h('div', { class: 'banner red' }, 'Есть заявка на восстановление доступа. Если это не вы, отмените её в разделе «Безопасность».'));
  el.append(h('div', { class: 'grid' }, [['Новые профили за 7 дней', d.stats.newProfiles7d], ['Опубликованные отзывы', d.stats.publishedReviews], ['Открытые жалобы', d.stats.openComplaints], ['Заявки на проверку', d.verificationRequests]].map(([t, n]) => h('div', { class: 'card stat' }, h('b', {}, n), h('span', { class: 'muted' }, t)))));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Серьёзные жалобы'), d.seriousComplaints.length ? h('div', { class: 'list' }, d.seriousComplaints.map((c) => h('div', {}, h('span', { class: 'badge red' }, c.target_type), ' ', c.text || 'Без текста', h('div', { class: 'muted' }, fmt(c.created_at))))) : h('p', { class: 'muted' }, 'Нет')));
  if (d.recent) el.append(h('div', { class: 'card' }, h('h2', {}, 'Последние важные изменения'), h('div', { class: 'list' }, d.recent.map((r) => h('div', {}, h('b', {}, r.action), ' ', r.result !== 'ok' ? h('span', { class: 'badge red' }, r.result) : null, h('div', { class: 'muted' }, `${fmt(r.ts)} · ${r.actor_role || 'система'}`))))));
}

async function pgAdmins(el) {
  const list = await api('GET', '/admins');
  const PERMS = { moderate: 'Модерация отзывов и контента', complaints: 'Жалобы', support: 'HK-поддержка', verify_review: 'Заявки на проверку (рекомендации)' };
  const permBoxes = (sel = []) => Object.entries(PERMS).map(([k, t]) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', value: k, checked: sel.includes(k) }), t));
  const picked = (box) => [...box.querySelectorAll('input:checked')].map((i) => i.value);
  const name = h('input', { type: 'text', placeholder: 'Имя админа', maxlength: 80 }), pb = h('div', {}, permBoxes(['moderate', 'complaints']));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Пригласить админа'), name, pb, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => act(async () => {
    const r = await api('POST', '/admins/invite', { name: name.value.trim(), permissions: picked(pb) });
    await modal((close) => [h('h2', {}, 'Ссылка приглашения'), h('p', { class: 'muted' }, `Передайте её админу лично. Действует ${r.expiresInMinutes} мин, одноразовая.`), h('code', {}, r.inviteLink), h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', onclick: () => navigator.clipboard?.writeText(r.inviteLink).then(() => toast('Скопировано')) }, 'Копировать'), h('button', { class: 'btn primary', onclick: () => close(true) }, 'Готово'))]);
    reload();
  }) }, 'Создать приглашение')));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Админы'), list.length ? h('div', { class: 'list' }, list.map((a) => h('div', {}, h('div', { class: 'row sp' }, h('b', {}, a.display_name), h('span', { class: 'badge ' + (a.status === 'active' ? 'green' : a.status === 'revoked' ? 'red' : 'gold') }, { active: 'Активен', suspended: 'Приостановлен', revoked: 'Отозван', invited: 'Приглашён' }[a.status])),
    h('div', { class: 'muted' }, `Права: ${a.permissions.map((p) => PERMS[p]).join(', ') || 'нет'} · сеансов: ${a.open_sessions} · ключей: ${a.keys}`),
    a.status !== 'revoked' ? h('div', { class: 'row', style: 'margin-top:6px' },
      h('button', { class: 'btn sm', onclick: async () => { const box = h('div', {}, permBoxes(a.permissions)); const ok = await modal((close) => [h('h2', {}, 'Права: ' + a.display_name), box, h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onclick: () => close(picked(box)) }, 'Далее'), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]); if (!ok) return; const reason = await askReason('Изменение прав', a.display_name); if (reason) act(() => api('PATCH', `/admins/${a.id}/permissions`, { permissions: ok, reason }), 'Права обновлены').then(reload); } }, 'Права'),
      a.status === 'active' ? h('button', { class: 'btn sm', onclick: async () => { const r = await askReason('Приостановить доступ', 'Сеансы админа завершатся.'); if (r) act(() => api('POST', `/admins/${a.id}/suspend`, { reason: r }), 'Приостановлено').then(reload); } }, 'Приостановить') : null,
      a.status === 'suspended' ? h('button', { class: 'btn sm', onclick: async () => { const r = await askReason('Вернуть доступ', a.display_name); if (r) act(() => api('POST', `/admins/${a.id}/restore`, { reason: r }), 'Доступ возвращён').then(reload); } }, 'Вернуть') : null,
      h('button', { class: 'btn sm danger', onclick: async () => { const r = await askReason('Отозвать доступ', 'Сеансы и ключи будут отозваны. История действий сохранится.', { danger: true, okLabel: 'Отозвать' }); if (r) act(() => api('POST', `/admins/${a.id}/revoke`, { confirm: true, reason: r }), 'Доступ отозван').then(reload); } }, 'Отозвать')) : null))) : h('p', { class: 'muted' }, 'Пока нет админов')));
}

async function pgModeration(el) {
  const owner = state.me.role === 'superadmin', has = (p) => owner || state.me.permissions.includes(p);
  const tabs = [['reviews', 'Отзывы', 'moderate'], ['complaints', 'Жалобы', 'complaints'], ['profiles', 'Профили', 'verify_review'], ['deletion', 'Удаление данных', null]].filter(([, , p]) => (p ? has(p) : owner));
  if (!tabs.length) { el.append(h('p', { class: 'muted' }, 'У вас нет прав модерации.')); return; }
  state.sub = tabs.find((t) => t[0] === state.sub) ? state.sub : tabs[0][0];
  el.append(h('div', { class: 'tabsub' }, tabs.map(([id, t]) => h('button', { class: 'btn sm ' + (state.sub === id ? 'primary' : ''), onclick: () => { state.sub = id; reload(); } }, t))));
  if (state.sub === 'reviews') {
    const rows = await api('GET', '/reviews');
    el.append(h('div', { class: 'card list' }, rows.map((r) => h('div', {}, h('div', { class: 'row sp' }, h('span', {}, '★'.repeat(r.rating)), h('span', { class: 'badge ' + (r.status === 'hidden' ? 'red' : 'green') }, r.status === 'hidden' ? 'Скрыт' : 'Опубликован')), h('p', {}, r.body), r.hidden_reason ? h('div', { class: 'muted' }, 'Причина: ' + r.hidden_reason) : null,
      h('button', { class: 'btn sm', onclick: async () => { const reason = await askReason(r.status === 'hidden' ? 'Восстановить отзыв' : 'Скрыть отзыв', 'Отзыв можно будет восстановить.'); if (reason) act(() => api('POST', `/reviews/${r.id}/${r.status === 'hidden' ? 'restore' : 'hide'}`, { reason })).then(reload); } }, r.status === 'hidden' ? 'Восстановить' : 'Скрыть')))));
    if (!rows.length) el.append(h('p', { class: 'muted' }, 'Отзывов нет'));
  } else if (state.sub === 'complaints') {
    const rows = await api('GET', '/complaints?status=open');
    el.append(h('div', { class: 'banner' }, 'Показаны только материалы, которые пользователь сам передал на проверку.'));
    el.append(h('div', { class: 'card list' }, rows.map((c) => h('div', {}, h('div', { class: 'row sp' }, h('b', {}, c.target_type), h('span', { class: 'badge ' + (c.severity === 'serious' ? 'red' : '') }, c.severity === 'serious' ? 'Серьёзная' : 'Обычная')), h('p', {}, c.text), c.submitted_materials.map((m) => h('pre', { class: 'card' }, m.content)),
      h('div', { class: 'row' }, h('button', { class: 'btn sm primary', onclick: async () => { const r = await askReason('Решение по жалобе', ''); if (r) act(() => api('POST', `/complaints/${c.id}/${owner ? 'decide' : 'resolve'}`, { resolution: r })).then(reload); } }, 'Решить'), !owner ? h('button', { class: 'btn sm', onclick: () => act(() => api('POST', `/complaints/${c.id}/escalate`, {}), 'Передано владельцу').then(reload) }, 'Передать владельцу') : null)))));
    if (!rows.length) el.append(h('p', { class: 'muted' }, 'Открытых жалоб нет'));
  } else if (state.sub === 'profiles') {
    const rows = await api('GET', '/profiles?verify_status=requested');
    el.append(h('div', { class: 'banner' }, 'Отметка «Проверено HealKap» не зависит от тарифа.'));
    el.append(h('div', { class: 'card list' }, rows.map((p) => h('div', {}, h('div', { class: 'row sp' }, h('b', {}, p.display_name), h('span', { class: 'badge gold' }, p.kind === 'doctor' ? 'Врач' : 'Клиника')),
      h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'btn sm', onclick: async () => { const n = await askReason('Рекомендация', p.display_name); if (n) act(() => api('POST', `/profiles/${p.user_id}/recommend`, { note: n }), 'Рекомендация сохранена').then(reload); } }, 'Рекомендовать'),
        owner ? h('button', { class: 'btn sm primary', onclick: async () => { const r = await askReason('Поставить отметку «Проверено HealKap»', p.display_name); if (r) act(() => api('POST', `/profiles/${p.user_id}/verify`, { confirm: true, reason: r }), 'Отметка поставлена').then(reload); } }, 'Проверено') : null)))));
    if (!rows.length) el.append(h('p', { class: 'muted' }, 'Заявок нет'));
    if (owner) {
      const all = await api('GET', '/profiles');
      el.append(h('div', { class: 'card' }, h('h2', {}, 'Все профили'), h('div', { class: 'list' }, all.map((p) => h('div', { class: 'row sp' }, h('span', {}, p.display_name, ' ', p.verified ? h('span', { class: 'badge green' }, 'Проверено') : null), p.verified ? h('button', { class: 'btn sm', onclick: async () => { const r = await askReason('Снять отметку', p.display_name, { danger: true }); if (r) act(() => api('POST', `/profiles/${p.user_id}/unverify`, { confirm: true, reason: r }), 'Отметка снята').then(reload); } }, 'Снять') : null)))));
    }
  } else if (state.sub === 'deletion') {
    const rows = await api('GET', '/deletion-requests');
    el.append(h('div', { class: 'banner' }, 'Здесь ведётся учёт запросов по закону. Сами данные из панели не удаляются.'));
    el.append(h('div', { class: 'card list' }, rows.map((d) => h('div', {}, h('div', { class: 'row sp' }, h('b', {}, d.display_name || d.user_id.slice(0, 8)), h('span', { class: 'badge ' + (d.overdue ? 'red' : '') }, d.status)), h('div', { class: 'muted' }, `Получен ${fmt(d.received_at)} · срок до ${fmt(d.due_at)}`),
      h('div', { class: 'row', style: 'margin-top:6px' }, { received: ['verifying', 'rejected'], verifying: ['approved', 'rejected'], approved: ['executed'] }[d.status]?.map((s) => h('button', { class: 'btn sm', onclick: async () => { const n = await askReason('Статус: ' + s, ''); if (n) act(() => api('POST', `/deletion-requests/${d.id}/transition`, { status: s, note: n }), 'Статус записан').then(reload); } }, s)))))));
    if (!rows.length) el.append(h('p', { class: 'muted' }, 'Запросов нет'));
  }
}

async function pgSubs(el) {
  const { plans, features, values } = await api('GET', '/billing/plans');
  const search = h('input', { type: 'search', placeholder: 'Поиск врача или клиники' });
  const out = h('div');
  const loadAccounts = async () => {
    const rows = await api('GET', '/billing/accounts?q=' + encodeURIComponent(search.value));
    out.replaceChildren(h('div', { class: 'card list' }, rows.map((a) => h('div', { class: 'row sp' }, h('span', {}, a.display_name, ' ', h('span', { class: 'badge' }, a.plan), a.verified ? h('span', { class: 'badge green' }, 'Проверено') : null), h('button', { class: 'btn sm', onclick: () => changePlan(a) }, 'Тариф')))));
  };
  async function changePlan(a) {
    const sel = h('select', {}, plans.map((p) => h('option', { value: p.id, selected: p.id === a.plan }, p.name))), when = h('input', { type: 'datetime-local' }), prev = h('div');
    const doPreview = async () => {
      const p = await api('POST', '/billing/subscriptions/preview', { userId: a.user_id, planId: sel.value, effectiveAt: when.value ? new Date(when.value).toISOString() : undefined });
      prev.replaceChildren(h('div', { class: 'card' }, h('div', {}, `Сейчас: `, h('b', {}, p.currentPlan), ' → Новый: ', h('b', {}, p.newPlan)), h('div', { class: 'muted' }, 'Вступит в силу: ' + fmt(p.effectiveAt)), p.changes.length ? h('ul', {}, p.changes.map((c) => h('li', {}, `${c.title}: ${JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`))) : h('p', {}, 'Возможности не меняются'), h('div', { class: 'muted' }, 'Отметка «Проверено HealKap» не изменится.')));
      return p;
    };
    const res = await modal((close) => [h('h2', {}, 'Тариф: ' + a.display_name), h('label', {}, 'Новый тариф'), sel, h('label', {}, 'Дата вступления (пусто — сразу)'), when, h('div', { class: 'row', style: 'margin:10px 0' }, h('button', { class: 'btn', onclick: () => act(doPreview) }, 'Показать изменения')), prev,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => { const r = await askReason('Сохранить тариф', ''); if (r) close({ planId: sel.value, effectiveAt: when.value ? new Date(when.value).toISOString() : undefined, reason: r }); } }, 'Сохранить'), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]);
    if (res) act(() => api('POST', '/billing/subscriptions', { userId: a.user_id, ...res }), 'Тариф сохранён').then(loadAccounts);
  }
  search.addEventListener('input', () => loadAccounts());
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Аккаунты'), search), out);
  // Возможности тарифов — настраиваются здесь.
  const grid = h('div', { class: 'tablewrap' }, h('table', {}, h('tr', {}, h('th', {}, 'Возможность'), plans.map((p) => h('th', {}, p.name))),
    features.map((f) => h('tr', {}, h('td', {}, f.title, f.protected ? h('div', { class: 'muted' }, 'защищена') : null), plans.map((p) => {
      const v = values.find((x) => x.plan_id === p.id && x.feature_key === f.key)?.value;
      const inp = f.value_type === 'bool' ? h('input', { type: 'checkbox', checked: v === true, disabled: f.protected, 'data-plan': p.id, 'data-key': f.key, 'data-type': 'bool' }) : h('input', { type: 'number', value: v ?? 0, min: 0, style: 'width:80px;min-height:36px', disabled: f.protected, 'data-plan': p.id, 'data-key': f.key, 'data-type': 'int' });
      return h('td', {}, inp);
    })))));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Возможности тарифов'), h('p', { class: 'muted' }, 'Переписка с пациентами не зависит от тарифа и отключению не подлежит.'), grid,
    h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => {
      const r = await askReason('Изменить возможности тарифов', 'Глобальное изменение: нужна повторная проверка.'); if (!r) return;
      await act(async () => { for (const p of plans) { const f = {}; grid.querySelectorAll(`[data-plan="${p.id}"]:not([disabled])`).forEach((i) => { f[i.dataset.key] = i.dataset.type === 'bool' ? i.checked : parseInt(i.value, 10); }); await api('PUT', `/billing/plans/${p.id}/features`, { features: f, reason: r }); } }, 'Сохранено'); reload();
    } }, 'Сохранить возможности')));
  loadAccounts();
}

function bgStyle(b) { return b.type === 'image' ? `background-image:url("${b.value.replace(/["()\\]/g, '')}")` : `background:${b.value.replace(/[;"<>]/g, '')}`; }
async function pgSettings(el) {
  const s = await api('GET', '/settings');
  // Фон с предпросмотром
  const mk = (title, cur) => {
    const type = h('select', {}, [['color', 'Цвет'], ['gradient', 'Градиент'], ['image', 'Картинка (https)']].map(([v, t]) => h('option', { value: v, selected: cur.type === v }, t)));
    const val = h('input', { type: 'text', value: cur.value, maxlength: 500 }), pv = h('div', { class: 'preview' }, title);
    const upd = () => { pv.style.cssText = bgStyle({ type: type.value, value: val.value }); };
    type.addEventListener('change', upd); val.addEventListener('input', upd); upd();
    return { node: h('div', {}, h('h2', {}, title), type, val, h('div', { style: 'height:8px' }), pv), get: () => ({ type: type.value, value: val.value.trim() }) };
  };
  const day = mk('Дневной фон', s.theme.day), night = mk('Ночной фон', s.theme.night);
  el.append(h('div', { class: 'card' }, day.node, h('div', { style: 'height:12px' }), night.node, h('button', { class: 'btn primary', style: 'margin-top:12px', onclick: async () => { const r = await askReason('Сохранить фон', 'Увидят все пользователи.'); if (r) act(() => api('PUT', '/settings/theme', { day: day.get(), night: night.get(), reason: r }), 'Фон сохранён'); } }, 'Сохранить фон')));
  // Режим обслуживания
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Режим обслуживания'), h('p', { class: 'muted' }, 'Приложение закрывается для пользователей. Вход в эту панель остаётся доступным.'),
    s.maintenance.enabled ? h('button', { class: 'btn primary', onclick: () => act(() => api('POST', '/settings/maintenance/disable', {}), 'Платформа снова работает').then(reload) }, 'Вернуть платформу в рабочий режим')
      : h('button', { class: 'btn danger', onclick: async () => { const r = await askReason('Включить режим обслуживания', 'Приложение станет недоступно пользователям.', { danger: true, okLabel: 'Включить' }); if (r) act(() => api('POST', '/settings/maintenance/enable', { confirm: true, reason: r, message: 'Идут технические работы. Скоро вернёмся.' }), 'Режим обслуживания включён').then(reload); } }, 'Включить режим обслуживания')));
  // Отключение функций
  const feats = ['marketplace.publish', 'capsule.priority', 'booking', 'stats', 'profile.extended'];
  const boxes = h('div', {}, feats.map((k) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', value: k, checked: s.disabledFeatures.includes(k) }), 'Временно отключить: ' + k)));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Отключение функций'), boxes, h('button', { class: 'btn', style: 'margin-top:8px', onclick: async () => { const r = await askReason('Отключение функций', 'Глобальное изменение.'); if (r) act(() => api('PUT', '/settings/disabled-features', { features: [...boxes.querySelectorAll('input:checked')].map((i) => i.value), reason: r }), 'Сохранено'); } }, 'Сохранить')));
  // Объявления
  const t = h('input', { type: 'text', placeholder: 'Заголовок', maxlength: 120 }), b = h('textarea', { rows: 3, placeholder: 'Текст объявления', maxlength: 2000 });
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Объявления от HealKap'), t, h('div', { style: 'height:8px' }), b, h('button', { class: 'btn primary', style: 'margin-top:8px', onclick: () => act(() => api('POST', '/settings/announcements', { title: t.value, body: b.value }), 'Опубликовано').then(reload) }, 'Опубликовать'),
    h('div', { class: 'list', style: 'margin-top:8px' }, s.announcements.filter((a) => a.active).map((a) => h('div', { class: 'row sp' }, h('span', {}, a.title), h('button', { class: 'btn sm', onclick: () => act(() => api('POST', `/settings/announcements/${a.id}/archive`, {})).then(reload) }, 'Снять'))))));
  // Рассылка
  const bt = h('textarea', { rows: 3, maxlength: 2000, placeholder: 'Текст рассылки' }), aud = h('select', {}, [['all', 'Все'], ['patients', 'Пациенты'], ['doctors', 'Врачи'], ['clinics', 'Клиники']].map(([v, t2]) => h('option', { value: v }, t2)));
  el.append(h('div', { class: 'card' }, h('h2', {}, 'Массовая рассылка'), bt, h('label', {}, 'Аудитория'), aud, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => {
    const p = await act(() => api('POST', '/settings/broadcast/preview', { body: bt.value, audience: aud.value })); if (!p) return;
    const ok = await modal((close) => [h('h2', {}, 'Проверьте рассылку'), h('p', {}, h('b', {}, 'Аудитория: '), `${aud.selectedOptions[0].text}, получателей: ${p.recipients}`), h('pre', { class: 'card' }, p.body), h('div', { class: 'row' }, h('button', { class: 'btn danger', onclick: () => close(true) }, 'Отправить'), h('button', { class: 'btn', onclick: () => close(null) }, 'Отмена'))]);
    if (ok) act(() => api('POST', '/settings/broadcast', { body: p.body, audience: p.audience, confirmToken: p.confirmToken, confirm: true }), 'Рассылка отправлена');
  } }, 'Предпросмотр и отправка')));
}

async function pgAudit(el) {
  const res = await api('GET', '/audit?limit=100');
  if (state.me.role === 'superadmin') {
    el.append(h('div', { class: 'card row sp' }, h('span', { class: 'muted' }, 'Записи нельзя изменить или удалить.'), h('button', { class: 'btn sm', onclick: () => act(async () => { const v = await api('GET', '/audit/verify'); toast(v.intact ? 'Цепочка записей цела' : 'Нарушена запись №' + v.firstBrokenId); }) }, 'Проверить целостность')));
  }
  el.append(h('div', { class: 'card tablewrap' }, h('table', {}, h('tr', {}, ['Когда', 'Кто', 'Действие', 'Было → Стало', 'Причина'].map((x) => h('th', {}, x))), res.map((r) => h('tr', {}, h('td', {}, fmt(r.ts)), h('td', {}, r.actor_role || 'система'), h('td', {}, r.action, ' ', r.result !== 'ok' ? h('span', { class: 'badge red' }, r.result) : null, h('div', { class: 'muted' }, `${r.target_type || ''} ${r.target_id || ''}`)), h('td', {}, h('code', {}, r.before || r.after ? `${JSON.stringify(r.before)} → ${JSON.stringify(r.after)}` : '')), h('td', {}, r.reason || ''))))));
}

async function pgSecurity(el) {
  const ss = await api('GET', '/sessions');
  el.append(h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('h2', {}, 'Активные сеансы'), h('button', { class: 'btn sm', onclick: () => act(() => api('POST', '/sessions/revoke-others', {}), 'Остальные сеансы завершены').then(reload) }, 'Завершить остальные')),
    h('div', { class: 'list' }, ss.map((s) => h('div', { class: 'row sp' }, h('div', {}, h('b', {}, s.display_name), s.current ? h('span', { class: 'badge green' }, 'Этот') : null, h('div', { class: 'muted' }, `${fmt(s.last_seen_at)} · ${s.ip || ''} · ${(s.user_agent || '').slice(0, 50)}`)), !s.current ? h('button', { class: 'btn sm danger', onclick: () => act(() => api('POST', `/sessions/${s.id}/revoke`, {}), 'Сеанс завершён').then(reload) }, 'Завершить') : null)))));
  if (state.me.role === 'superadmin') {
    const rec = await api('GET', '/recovery/pending');
    if (rec.length) el.append(h('div', { class: 'banner red' }, h('b', {}, 'Заявка на восстановление доступа. '), `Создана ${fmt(rec[0].created_at)}, сработает после ${fmt(rec[0].eligible_at)}. `, h('button', { class: 'btn sm danger', onclick: () => act(() => api('POST', '/recovery/cancel', {}), 'Заявка отменена').then(reload) }, 'Отменить заявку')));
  }
}

async function boot() {
  if (location.hash.startsWith('#enroll=')) return renderEnroll(location.hash.slice(8));
  try { state.me = await api('GET', '/me'); } catch { state.me = null; return renderLogin(); }
  render();
}
window.addEventListener('hashchange', () => location.reload());
boot();
