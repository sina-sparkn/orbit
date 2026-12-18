#!/usr/bin/env python3
"""
Build-time baker for tgcloud/lib/ring_assets.js (HTML+CSS Orbit mascot + baseline-aligned typography).
Usage:
  1. Render tools/orbit_mascot.html in Chromium -> mascot PNG (240x220 RGBA)
  2. Run: python3 tools/bake_ring_assets.py [path/to/mascot.png]
Zero user health data or external runtime deps ever enter tgcloud/.
"""

import base64
import json
import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_MASCOT_PNG = (
    '/home/sina/.gemini/antigravity-cli/brain/92043c38-90f6-4bd3-a514-88f825ca6d60/scratch/orbit_mascot_chr.png'
)
OUT_JS = os.path.join(ROOT, 'tgcloud', 'lib', 'ring_assets.js')

INTER_FONT = '/usr/share/fonts/inter/Inter.ttc'
RUBIK_FONT = '/usr/share/fonts/TTF/Rubik[wght].ttf'


def pack_rle(raw_bytes: bytes) -> str:
    out = bytearray()
    i = 0
    n = len(raw_bytes)
    while i < n:
        run_len = 1
        while i + run_len < n and run_len < 130 and raw_bytes[i + run_len] == raw_bytes[i]:
            run_len += 1
        if run_len >= 3:
            out.append(125 + run_len)
            out.append(raw_bytes[i])
            i += run_len
        else:
            lit_start = i
            lit_len = 0
            while i < n and lit_len < 128:
                r = 1
                while i + r < n and r < 3 and raw_bytes[i + r] == raw_bytes[i]:
                    r += 1
                if r >= 3 and lit_len > 0:
                    break
                i += 1
                lit_len += 1
            out.append(lit_len - 1)
            out.extend(raw_bytes[lit_start:lit_start + lit_len])
    return base64.b64encode(bytes(out)).decode('ascii')


def bake_mascot(mascot_path: str, target_w=200, target_h=184):
    img = Image.open(mascot_path).convert('RGBA')
    if img.size != (target_w, target_h):
        img = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
    return {'w': target_w, 'h': target_h, 'rle': pack_rle(img.tobytes())}


def rasterize_glyph_baseline(font, ch: str, rtl=False):
    adv = int(round(font.getlength(ch)))
    if ch == ' ':
        return {'w': 0, 'h': 0, 'ox': 0, 'oy': 0, 'adv': max(4, adv), 'rle': ''}
    cw, ch_h = 140, 140
    pen_x, base_y = 32, 96
    tmp = Image.new('L', (cw, ch_h), 0)
    d = ImageDraw.Draw(tmp)
    kwargs = {'direction': 'rtl', 'language': 'fa'} if rtl else {}
    d.text((pen_x, base_y), ch, fill=255, font=font, anchor='ls', **kwargs)
    bbox = tmp.getbbox()
    if not bbox:
        return {'w': 0, 'h': 0, 'ox': 0, 'oy': 0, 'adv': max(4, adv), 'rle': ''}
    x0, y0, x1, y1 = bbox
    arr = np.array(tmp.crop((x0, y0, x1, y1)), dtype=np.uint8)
    return {
        'w': x1 - x0,
        'h': y1 - y0,
        'ox': int(x0 - pen_x),
        'oy': int(y0 - base_y),
        'adv': max(2, adv),
        'rle': pack_rle(arr.tobytes()),
    }


def rasterize_rtl_word(font, word: str):
    adv = int(round(font.getlength(word)))
    cw, ch_h = 340, 140
    pen_x, base_y = 170, 96
    tmp = Image.new('L', (cw, ch_h), 0)
    d = ImageDraw.Draw(tmp)
    d.text((pen_x, base_y), word, fill=255, font=font, anchor='ls', direction='rtl', language='fa')
    bbox = tmp.getbbox()
    if not bbox:
        return {'w': 0, 'h': 0, 'ox': 0, 'oy': 0, 'adv': max(4, adv), 'rle': ''}
    x0, y0, x1, y1 = bbox
    arr = np.array(tmp.crop((x0, y0, x1, y1)), dtype=np.uint8)
    return {
        'w': x1 - x0,
        'h': y1 - y0,
        'ox': int(x0 - pen_x),
        'oy': int(y0 - base_y),
        'adv': max(2, adv),
        'rle': pack_rle(arr.tobytes()),
    }


def main():
    mascot_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_MASCOT_PNG
    if not os.path.exists(mascot_path):
        raise FileNotFoundError(f'Missing mascot PNG: {mascot_path}')

    mascot = bake_mascot(mascot_path, 200, 184)

    font_en_42 = ImageFont.truetype(INTER_FONT, 42, index=14) # Inter Bold
    font_en_18 = ImageFont.truetype(INTER_FONT, 18, index=10) # Inter Medium
    font_en_14 = ImageFont.truetype(INTER_FONT, 14, index=10) # Inter Medium

    en_chars_big = list('0123456789DAYLATE+-• ')
    en_chars_sm = list('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz:•-.,+/()~ ')

    en_42 = {ch: rasterize_glyph_baseline(font_en_42, ch) for ch in en_chars_big}
    en_18 = {ch: rasterize_glyph_baseline(font_en_18, ch) for ch in en_chars_sm}
    en_14 = {ch: rasterize_glyph_baseline(font_en_14, ch) for ch in en_chars_sm}

    font_fa_40 = ImageFont.truetype(RUBIK_FONT, 40)
    font_fa_40.set_variation_by_axes([700])
    font_fa_17 = ImageFont.truetype(RUBIK_FONT, 17)
    font_fa_17.set_variation_by_axes([500])
    font_fa_14 = ImageFont.truetype(RUBIK_FONT, 14)
    font_fa_14.set_variation_by_axes([500])

    fa_digits_chars = list('۰۱۲۳۴۵۶۷۸۹+-•:~ ')
    fa_words_big = ['روز', 'تاخیر']
    fa_words_17 = [
        'بعدی:', 'روز', 'تاخیر', 'پریود',
        'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
        'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
    ]
    fa_words_14 = ['روز', 'تا', 'پریود', 'بارور', 'تخمک‌گذاری', 'لوتئال', 'امروز', 'تاخیر']

    fa_assets = {
        'd40': {ch: rasterize_glyph_baseline(font_fa_40, ch) for ch in fa_digits_chars},
        'w40': {w: rasterize_rtl_word(font_fa_40, w) for w in fa_words_big},
        'd17': {ch: rasterize_glyph_baseline(font_fa_17, ch) for ch in fa_digits_chars},
        'w17': {w: rasterize_rtl_word(font_fa_17, w) for w in fa_words_17},
        'd14': {ch: rasterize_glyph_baseline(font_fa_14, ch) for ch in fa_digits_chars},
        'w14': {w: rasterize_rtl_word(font_fa_14, w) for w in fa_words_14},
    }

    js_parts = [
        '// tgcloud/lib/ring_assets.js — Pre-baked Chromium HTML+CSS mascot sprite & baseline-aligned font atlases.',
        '// Generated offline by tools/bake_ring_assets.py from tools/orbit_mascot.html. Pure JS, zero SDK or network deps.',
        '',
        'const B64_LUT = (() => {',
        '  const lut = new Uint8Array(128).fill(255);',
        '  const chars = \'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/\';',
        '  for (let i = 0; i < chars.length; i++) lut[chars.charCodeAt(i)] = i;',
        '  return lut;',
        '})();',
        '',
        'function decodeBase64(b64) {',
        '  let pad = 0;',
        '  const len = b64.length;',
        '  if (len >= 1 && b64[len - 1] === \'=\') pad++;',
        '  if (len >= 2 && b64[len - 2] === \'=\') pad++;',
        '  const outLen = ((len * 3) >> 2) - pad;',
        '  const out = new Uint8Array(outLen);',
        '  let p = 0;',
        '  for (let i = 0; i < len; i += 4) {',
        '    const c0 = B64_LUT[b64.charCodeAt(i)];',
        '    const c1 = B64_LUT[b64.charCodeAt(i + 1)];',
        '    const c2 = B64_LUT[b64.charCodeAt(i + 2)];',
        '    const c3 = B64_LUT[b64.charCodeAt(i + 3)];',
        '    const n = (c0 << 18) | (c1 << 12) | ((c2 === 255 ? 0 : c2) << 6) | (c3 === 255 ? 0 : c3);',
        '    if (p < outLen) out[p++] = (n >>> 16) & 0xff;',
        '    if (p < outLen) out[p++] = (n >>> 8) & 0xff;',
        '    if (p < outLen) out[p++] = n & 0xff;',
        '  }',
        '  return out;',
        '}',
        '',
        'export function unpackRle(b64, expectedLen) {',
        '  const bin = decodeBase64(b64);',
        '  const out = new Uint8Array(expectedLen);',
        '  let i = 0;',
        '  let o = 0;',
        '  while (i < bin.length && o < expectedLen) {',
        '    const hdr = bin[i++];',
        '    if (hdr >= 128) {',
        '      const cnt = hdr - 125;',
        '      const val = bin[i++];',
        '      for (let k = 0; k < cnt && o < expectedLen; k++) out[o++] = val;',
        '    } else {',
        '      const cnt = hdr + 1;',
        '      for (let k = 0; k < cnt && o < expectedLen; k++) out[o++] = bin[i++];',
        '    }',
        '  }',
        '  return out;',
        '}',
        '',
        f'export const MASCOT_SPRITE = {json.dumps(mascot, separators=(",", ":"))};',
        f'export const GLYPHS_EN_42 = {json.dumps(en_42, separators=(",", ":"))};',
        f'export const GLYPHS_EN_18 = {json.dumps(en_18, separators=(",", ":"))};',
        f'export const GLYPHS_EN_14 = {json.dumps(en_14, separators=(",", ":"))};',
        f'export const FA_ASSETS = {json.dumps(fa_assets, separators=(",", ":"), ensure_ascii=False)};',
        '',
    ]
    with open(OUT_JS, 'w', encoding='utf-8') as f:
        f.write('\n'.join(js_parts))
    print(f'Wrote {OUT_JS} ({os.path.getsize(OUT_JS)} bytes)')


if __name__ == '__main__':
    main()
