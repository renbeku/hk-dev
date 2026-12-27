/* Запуск приложения. Пока грузятся файлы и неизвестно, вошёл ли человек, экран закрывает заставка с сердцем (#boot в index.html):
   ни ленты, ни меню за ней не видно. Убирает её auth.js, когда готов нужный экран: hkBoot.done().
   Файлы не загрузились или связь слишком медленная: сообщение и «Повторить». Словарь подставляет build.py из i18n.js. */
(function () {
  var SLOW = 10000, TEXT = {"af":["Geen verbinding met die bediener nie","Herhaal"],"ar":["لا يوجد اتصال بالخادم","تكرار"],"az":["Serverlə əlaqə yoxdur","Təkrarla"],"be":["Няма сувязі з серверам","Паўтарыць"],"bg":["Няма връзка със сървъра","Повтори"],"cs":["Žádné spojení se serverem","Opakovat"],"de":["Keine Verbindung zum Server","Wiederholen"],"el":["Δεν υπάρχει σύνδεση με τον διακομιστή","Επανάληψη"],"en":["No connection to the server","Reorder"],"es":["Sin conexión con el servidor","Repetir"],"fr":["Pas de connexion au serveur","Répéter"],"he":["אין חיבור לשרת","חזור"],"hy":["Սերվերի հետ կապ չկա","Կրկնել"],"it":["Nessuna connessione al server","Ripeti"],"ka":["სერვერთან კავშირი არ არის","გამეორება"],"kk":["Сервермен байланыс жоқ","Қайталау"],"nl":["Geen verbinding met de server","Herhalen"],"pl":["Brak połączenia z serwerem","Powtórz"],"pt":["Sem ligação ao servidor","Repetir"],"ro":["Nu există conexiune cu serverul","Repetă"],"sq":["Nuk ka lidhje me serverin","Përsërit"],"sr":["Нема везе са сервером","Понови"],"tr":["Sunucuyla bağlantı yok","Tekrarla"],"uk":["Немає зв'язку з сервером","Повторити"],"uz":["Server bilan aloqa yo'q","Takrorlash"]}, root = document.documentElement, over = false, failed = false, timer = 0;
  if (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches) root.classList.add('standalone');
  // Приложение пациента для Android (android/): вход сразу для пациента, без выбора роли. Помним, пока открыто окно: выход из аккаунта убирает метку из адреса.
  try { if (/[?&]source=android(&|$)/.test(location.search)) sessionStorage.setItem('hk_app', 'patient'); if (sessionStorage.getItem('hk_app') === 'patient') root.classList.add('patient-app'); } catch (_) {}
  // iOS размывает верх приложений с экрана «Домой» под часами и ещё около 40 px ниже. Отключить это нельзя, поэтому шапки стоят ниже (--st в стилях).
  if (navigator.standalone === true) root.classList.add('ios-app');
  function lang() {
    var l = ''; try { l = localStorage.getItem('hk_lang') || ''; } catch (_) {}
    l = (l || navigator.language || 'ru').replace(/"/g, '').slice(0, 2).toLowerCase();
    return l === 'ru' || TEXT[l] ? l : 'en';
  }
  function help() {
    var box = document.getElementById('boot'); if (over || !box || box.querySelector('.boot-help')) return;
    var t = TEXT[lang()] || ['Нет связи с сервером', 'Повторить'], h = document.createElement('div'), b = document.createElement('b'), a = document.createElement('button');
    h.className = 'boot-help'; h.setAttribute('role', 'alert'); h.setAttribute('data-no-i18n', ''); if (lang() === 'ar' || lang() === 'he') h.dir = 'rtl';
    b.textContent = t[0]; a.type = 'button'; a.className = 'au-cta'; a.textContent = t[1];
    a.addEventListener('click', function () { location.reload(); });
    h.appendChild(b); h.appendChild(a); box.querySelector('.boot-low').appendChild(h);
  }
  function remove() {
    var box = document.getElementById('boot'); root.classList.remove('hk-boot');
    if (!box) return; box.classList.add('out'); setTimeout(function () { box.remove(); }, 260);
  }
  window.hkBoot = {
    /* Экран под заставкой уже на месте: ждём, пока он нарисуется, и растворяем её. */
    done: function () {
      if (over) return; if (failed) return help(); over = true; clearTimeout(timer); window.removeEventListener('error', miss, true);
      requestAnimationFrame(function () { requestAnimationFrame(remove); });
    },
    /* Сердце первого экрана продолжает удары сердца заставки, без скачка. */
    beat: function (el) {
      try {
        var box = document.getElementById('boot'), from = box && box.getAnimations({ subtree: true })[0];
        if (from && from.startTime !== null) el.getAnimations({ subtree: true }).forEach(function (a) { a.startTime = from.startTime; });
      } catch (_) {}
    }
  };
  // Без главных файлов приложение откроется наполовину: лучше предложить повторить. Без звука или словаря оно работает.
  function miss(e) { var t = e.target; if (t && t.tagName && /\/(app|e2ee|messenger|cabinet|sheets|auth|style|liquid|figma|responsive)\.(js|css)$/.test(String(t.src || t.href || '').split('?')[0])) failed = true; }
  window.addEventListener('error', miss, true);
  window.addEventListener('load', function () { if (failed) help(); });
  timer = setTimeout(help, SLOW);
})();
