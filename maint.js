/* Экран обслуживания (приложение и публичные страницы).
   Пока в панели включён режим обслуживания, вместо платформы показывается отдельный экран: значок, заголовок и текст
   из панели. Каждые 15 секунд проверяем, не закончились ли работы, и тогда сами возвращаемся к работе — без перезапуска.
   Аккаунты из списка «Доступ во время обслуживания» пользуются платформой как обычно и видят небольшую плашку.
   Экран появляется и тогда, когда режим включили, пока приложение уже открыто (сервер отвечает 503 maintenance). */
(function () {
  var shown = false, timer = 0, loginMode = false, el = null, badge = null;
  var DEF = 'Мы обновляем HealKap. Скоро всё снова заработает — приложение откроется само.';
  function signedIn() { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').charAt(0) === '@'; } catch (_) { return false; } }
  function build() {
    if (el) return el;
    el = document.createElement('div'); el.className = 'maint'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<div class="maint-card"><div class="maint-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'
      + '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3.6 17.2a1.6 1.6 0 0 0 2.3 2.3l5.7-5.7a4 4 0 0 0 5.2-5.4l-2.5 2.5-2.1-.4-.4-2.1z"/></g></svg></div>'
      + '<h1>Идут технические работы</h1><p class="maint-msg"></p><p class="maint-wait"><span class="maint-dot"></span>Проверяем, не закончились ли работы</p>'
      + '<button type="button" class="maint-login">Вход для тестирования</button></div>';
    el.querySelector('.maint-login').addEventListener('click', function () { loginMode = true; hide(true); });
    (document.querySelector('.phone') || document.body).appendChild(el);
    return el;
  }
  function show(msg) {
    build().querySelector('.maint-msg').textContent = msg || DEF;
    // Кнопка входа нужна только тому, кто ещё не вошёл (тестировщики из списка доступа), и только в приложении.
    el.querySelector('.maint-login').hidden = signedIn() || !document.getElementById('screen-settings');
    el.classList.add('on'); document.documentElement.classList.add('in-maint');
    if (badge) badge.hidden = true;
    if (!shown) { shown = true; clearInterval(timer); timer = setInterval(check, 15000); }
  }
  function hide(keepPolling) {
    if (el) el.classList.remove('on'); document.documentElement.classList.remove('in-maint');
    if (!keepPolling) { shown = false; clearInterval(timer); }
  }
  function showBadge() {
    if (!badge) {
      badge = document.createElement('div'); badge.className = 'maint-badge';
      badge.textContent = 'Обслуживание · вам открыт доступ';
      (document.querySelector('.phone') || document.body).appendChild(badge);
    }
    badge.hidden = false;
  }
  function check() {
    fetch('/api/public/config', { credentials: 'omit', cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (c) {
      if (!c) return;
      var m = c.maintenance || {};
      if (!m.enabled) {
        if (badge) badge.hidden = true;
        if (shown) { hide(); location.reload(); }   // работы закончились — открываем платформу заново
        return;
      }
      if (loginMode && !signedIn()) return;        // тестировщик вводит логин — экран не мешает
      // Вошедший человек: проверяем, открыт ли ему доступ.
      if (signedIn() && document.getElementById('screen-settings')) {
        fetch('/api/app/me', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
          if (r.ok) { loginMode = false; hide(); showBadge(); } else if (r.status === 503) show(m.message);
        }).catch(function () {});
      } else show(m.message);
    }).catch(function () {});
  }
  // Любой ответ сервера «режим обслуживания» показывает экран сразу (в том числе отказ во входе).
  var f0 = window.fetch;
  window.fetch = function (input, init) {
    return f0.apply(this, arguments).then(function (res) {
      try {
        var u = typeof input === 'string' ? input : (input && input.url) || '';
        if (res.status === 503 && /\/api\/(app|public)\//.test(u)) {
          res.clone().json().then(function (j) { if (j && j.error === 'maintenance') { loginMode = false; show(j.message); } }).catch(function () {});
        }
      } catch (_) {}
      return res;
    });
  };
  window.hkMaint = { check: check };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
})();
