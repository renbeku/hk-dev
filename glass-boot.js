// Liquid Glass (проба): класс ставится до первой отрисовки, чтобы не было мигания старого вида.
// Включается в настройках, запоминается на этом устройстве. Ссылка с ?glass=1 / ?glass=0 тоже переключает.
(function () {
  try {
    var q = new URLSearchParams(location.search).get('glass');
    if (q === '1' || q === '0') localStorage.setItem('hk_lg27', q);
    if (localStorage.getItem('hk_lg27') === '1') document.documentElement.classList.add('lg27');
  } catch (_) {}
})();
