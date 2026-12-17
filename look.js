// Вид блоков: матовое стекло (по умолчанию) или глянец без размытия.
// Класс ставится до первой отрисовки, чтобы не было мигания; выбор запоминается на этом устройстве.
(function () {
  try { if (localStorage.getItem('hk_frost') === '0') document.documentElement.classList.add('gloss'); } catch (_) {}
})();
