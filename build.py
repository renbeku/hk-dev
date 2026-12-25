#!/usr/bin/env python3
"""Builds root CSS from src/: px -> rem so the 439px-wide Figma layout scales with the viewport.
src/figma.css is authored in Figma px (439 base); legacy sheets were authored for a 390px viewport."""
import re, pathlib
root = pathlib.Path(__file__).parent
def conv(css, factor):
    def r(m):
        v = float(m.group(1))
        if abs(v) <= 1: return m.group(0)
        return ('%.4f' % (v * factor / 16)).rstrip('0').rstrip('.') + 'rem'
    parts = re.split(r'(@media[^{]*\{)', css)
    return ''.join(p if p.startswith('@media') else re.sub(r'(-?\d*\.?\d+)px\b', r, p) for p in parts)
for name, f in (('style.css', 439 / 390), ('liquid.css', 439 / 390), ('figma.css', 1), ('responsive.css', 1)):
    (root / name).write_text(conv((root / 'src' / name).read_text(), f))
    print('built', name)
# Тактильный отклик — один файл для приложения и панели (панель обслуживается из admin/).
for shared in ('haptics.js', 'callsound.js', 'blur.js', 'tapguard.js', 'slide.js', 'phonecc.js', 'crop.js', 'crop.css'):   # общие файлы приложения и панели
    (root / 'admin' / shared).write_text((root / shared).read_text())
    print('copied', shared, '-> admin/')
# Галочки «Проверено» — одни и те же картинки в приложении и панели.
for badge in ('free', 'standard', 'pro', 'media'):
    (root / 'admin' / 'assets' / 'badges' / (badge + '.png')).write_bytes((root / 'assets' / 'badges' / (badge + '.png')).read_bytes())
print('copied badges -> admin/assets/badges/')
# Логотип (надпись HealKap): один файл на приложение и панель.
(root / 'admin' / 'assets' / 'logo.svg').write_bytes((root / 'assets' / 'icons' / 'logo.svg').read_bytes())
print('copied logo.svg -> admin/assets/')

# Переводы: i18n.js — источник (словарь всех языков + движок), его правят разработчики.
# Приложение грузит не его (1,4 МБ), а маленький движок i18n-run.js и словарь одного языка i18n-<язык>.js.
# Для русского словарь не нужен вовсе. Файлы ниже собираются отсюда, руками их не правят.
import json
src = (root / 'i18n.js').read_text()
mk = re.search(r'^  const KEYS = (\[.*\]);\n', src, re.M); md = re.search(r'^  const DATA = (\{.*\});\n', src, re.M)
KEYS, DATA = json.loads(mk.group(1)), json.loads(md.group(1))
for old in root.glob('i18n-*.js'):
    if old.name != 'i18n-run.js' and old.stem[5:] not in DATA: old.unlink()   # язык убрали из словаря
J = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
for lang, t in DATA.items():
    assert len(t) == len(KEYS), f'{lang}: {len(t)} переводов на {len(KEYS)} строк'
    (root / f'i18n-{lang}.js').write_text(f'/* Собрано build.py из i18n.js — не править. Словарь: {lang}. */\nwindow.__hkI18n && window.__hkI18n({J(KEYS)},{J(t)});\n')
eng = src[:mk.start()] + f'  const LANGS = {J(sorted(DATA))};\n' + src[md.end():]
def sub(a, b):
    global eng
    assert eng.count(a) == 1, 'i18n-run: не найдено ' + a
    eng = eng.replace(a, b)
eng = eng.replace('/* HealKap — локализация', '/* Собрано build.py из i18n.js — не править.\n   HealKap — локализация', 1)
sub("(saved && DATA[saved])", "(saved && LANGS.includes(saved))")
sub("(DATA[pick] ? pick : 'en')", "(LANGS.includes(pick) ? pick : 'en')")
sub("  if (LANG === 'ru') return;\n  const T = DATA[LANG];\n",
    "  if (LANG === 'ru') return;\n  // Словарь языка грузится следующим скриптом (до app.js) и вызывает эту функцию.\n  window.__hkI18n = function (KEYS, T) {\n  delete window.__hkI18n;\n")
sub("  window.HK_T = tr;\n})();", "  window.HK_T = tr;\n  };\n  document.write('<script src=\"i18n-' + LANG + '.js\"><\\/script>');\n})();")
(root / 'i18n-run.js').write_text(eng)
# Заставка запуска работает раньше словарей: две её строки на всех языках лежат в ней самой.
boot = [KEYS.index(k) for k in ('Нет связи с сервером', 'Повторить')]
(root / 'boot.js').write_text(re.sub(r'/\*TEXT\*/.*?/\*TEXT\*/', lambda m: J({l: [t[i] for i in boot] for l, t in DATA.items()}), (root / 'src/boot.js').read_text(), flags=re.S))
print('built i18n-run.js +', len(DATA), 'languages')
