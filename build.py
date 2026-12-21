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
for shared in ('haptics.js', 'callsound.js', 'blur.js', 'tapguard.js', 'slide.js', 'phonecc.js'):   # общие файлы приложения и панели
    (root / 'admin' / shared).write_text((root / shared).read_text())
    print('copied', shared, '-> admin/')
# Галочки «Проверено» — одни и те же картинки в приложении и панели.
for badge in ('free', 'standard', 'pro', 'premium', 'media'):
    (root / 'admin' / 'assets' / 'badges' / (badge + '.png')).write_bytes((root / 'assets' / 'badges' / (badge + '.png')).read_bytes())
print('copied badges -> admin/assets/badges/')
