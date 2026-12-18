// tgcloud/lib/ring_image.js — Hybrid Chromium HTML+CSS mascot + dynamic glowing vector/pill compositor (640x640 RGB -> PNG).
// Zero external APIs or SDK imports: static Orbit mascot & baseline-aligned EN/FA typography come from ./ring_assets.js.

import { encodePNG, encodePNGStored } from './png.js';
import { gregorianToJalali, toPersianDigits } from './strings.js';
import {
  unpackRle,
  MASCOT_SPRITE,
  GLYPHS_EN_42,
  GLYPHS_EN_18,
  GLYPHS_EN_14,
  FA_ASSETS,
} from './ring_assets.js';

const TWO_PI = Math.PI * 2;
const SHORT_MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const JALALI_MONTHS_FA = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
];

const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t) => {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
};
const normAngle = (a) => ((a % TWO_PI) + TWO_PI) % TWO_PI;

export function dayToAngle(day, cycleLen) {
  return ((day - 1) / cycleLen) * TWO_PI;
}

let cachedAssets = null;
function getAssets() {
  if (cachedAssets) return cachedAssets;

  const decodeMap = (obj) => {
    const out = {};
    for (const [k, g] of Object.entries(obj)) {
      out[k] = { ...g, alpha: g.rle ? unpackRle(g.rle, g.w * g.h) : null };
    }
    return out;
  };

  cachedAssets = {
    mascotRgba: unpackRle(MASCOT_SPRITE.rle, MASCOT_SPRITE.w * MASCOT_SPRITE.h * 4),
    en42: decodeMap(GLYPHS_EN_42),
    en18: decodeMap(GLYPHS_EN_18),
    en14: decodeMap(GLYPHS_EN_14),
    fa: {
      d40: decodeMap(FA_ASSETS.d40),
      w40: decodeMap(FA_ASSETS.w40),
      d17: decodeMap(FA_ASSETS.d17),
      w17: decodeMap(FA_ASSETS.w17),
      d14: decodeMap(FA_ASSETS.d14),
      w14: decodeMap(FA_ASSETS.w14),
    },
  };
  return cachedAssets;
}

function addPix(fBuf, w, h, x, y, r, g, b, a) {
  if (x < 0 || x >= w || y < 0 || y >= h || a <= 0) return;
  const idx = (y * w + x) * 3;
  fBuf[idx] += r * a;
  fBuf[idx + 1] += g * a;
  fBuf[idx + 2] += b * a;
}

function blendPix(fBuf, w, h, x, y, r, g, b, a) {
  if (x < 0 || x >= w || y < 0 || y >= h || a <= 0) return;
  const idx = (y * w + x) * 3;
  const al = a > 1 ? 1 : a;
  const inv = 1 - al;
  fBuf[idx] = fBuf[idx] * inv + r * al;
  fBuf[idx + 1] = fBuf[idx + 1] * inv + g * al;
  fBuf[idx + 2] = fBuf[idx + 2] * inv + b * al;
}

function drawCapsule(fBuf, w, h, x1, y1, x2, y2, widthPx, r, g, b, alpha = 1, additive = false) {
  const halfW = widthPx * 0.5;
  const pad = halfW + 1.5;
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - pad));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x1, x2) + pad));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - pad));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y1, y2) + pad));
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      let t = len2 > 0 ? ((x - x1) * vx + (y - y1) * vy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x - (x1 + t * vx), y - (y1 + t * vy)) - halfW;
      const cov = clamp01(0.5 - d);
      if (cov <= 0) continue;
      if (additive) addPix(fBuf, w, h, x, y, r, g, b, cov * alpha);
      else blendPix(fBuf, w, h, x, y, r, g, b, cov * alpha);
    }
  }
}

function drawSparkle(fBuf, w, h, cx, cy, rad, coreCol, glowCol, alpha = 1) {
  if (alpha <= 0) return;
  const pad = Math.ceil(rad * 3.4);
  const minX = Math.max(0, Math.floor(cx - pad));
  const maxX = Math.min(w - 1, Math.ceil(cx + pad));
  const minY = Math.max(0, Math.floor(cy - pad));
  const maxY = Math.min(h - 1, Math.ceil(cy + pad));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist >= pad) continue;
      const d = (Math.sqrt(Math.abs(x - cx) / rad) + Math.sqrt(Math.abs(y - cy) / rad) - 1) * rad * 0.52;
      const env = 1 - smoothstep(pad * 0.3, pad, dist);
      const halo = Math.exp(-Math.max(0, d + rad * 0.1) / (rad * 0.45)) * 0.62 * env;
      addPix(fBuf, w, h, x, y, glowCol[0], glowCol[1], glowCol[2], halo * alpha);
      const cov = clamp01(0.5 - d);
      if (cov > 0) blendPix(fBuf, w, h, x, y, coreCol[0], coreCol[1], coreCol[2], cov * alpha);
    }
  }
}

function drawMiniDrop(fBuf, w, h, cx, cy, r, col, alpha = 1) {
  const pad = Math.ceil(r * 2.5);
  const hTip = -1.86 * r;
  const yJoin = -0.34 * r;
  const xJoin = Math.sqrt(r * r - yJoin * yJoin);
  const dySpan = yJoin - hTip;
  const m0 = 0.22 * r;
  const m1 = (-yJoin / xJoin) * dySpan;
  for (let y = Math.floor(cy - pad); y <= Math.ceil(cy + pad); y++) {
    for (let x = Math.floor(cx - pad); x <= Math.ceil(cx + pad); x++) {
      const relX = Math.abs(x - cx);
      const relY = y - (cy + r * 0.35);
      let d;
      if (relY >= yJoin) d = Math.hypot(relX, relY) - r;
      else if (relY <= hTip) d = Math.hypot(relX, relY - hTip);
      else {
        const u = (relY - hTip) / dySpan;
        const u2 = u * u;
        const u3 = u2 * u;
        const xProf = (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * xJoin + (u3 - u2) * m1;
        const dxdy = ((3 * u2 - 4 * u + 1) * m0 + (-6 * u2 + 6 * u) * xJoin + (3 * u2 - 2 * u) * m1) / dySpan;
        d = (relX - xProf) / Math.sqrt(1 + dxdy * dxdy);
      }
      const cov = clamp01(0.5 - d);
      if (cov > 0) blendPix(fBuf, w, h, x, y, col[0], col[1], col[2], cov * alpha);
    }
  }
}

function measureEnWidth(text, atlas) {
  let w = 0;
  for (const ch of text) {
    w += (atlas[ch] || atlas[' ']).adv;
  }
  return w;
}

function drawEnText(fBuf, w, h, text, cx, cy, atlas, capH, col, alpha = 1, align = 'center', scale = 1) {
  if (alpha <= 0 || !text) return;
  const totalW = measureEnWidth(text, atlas) * scale;
  let penX = align === 'left' ? cx : align === 'right' ? cx - totalW : cx - totalW * 0.5;
  const baseY = Math.round(cy + capH * 0.45 * scale);
  for (const ch of text) {
    const g = atlas[ch] || atlas[' '];
    if (g.alpha) {
      if (scale === 1) {
        const gx0 = Math.round(penX + g.ox);
        const gy0 = baseY + g.oy;
        for (let py = 0; py < g.h; py++) {
          for (let px = 0; px < g.w; px++) {
            const a = (g.alpha[py * g.w + px] / 255) * alpha;
            if (a > 0) blendPix(fBuf, w, h, gx0 + px, gy0 + py, col[0], col[1], col[2], a);
          }
        }
      } else {
        const dw = Math.max(1, Math.round(g.w * scale));
        const dh = Math.max(1, Math.round(g.h * scale));
        const gx0 = Math.round(penX + g.ox * scale);
        const gy0 = Math.round(baseY + g.oy * scale);
        for (let py = 0; py < dh; py++) {
          const sy = Math.min(g.h - 1, Math.floor(py / scale));
          for (let px = 0; px < dw; px++) {
            const sx = Math.min(g.w - 1, Math.floor(px / scale));
            const a = (g.alpha[sy * g.w + sx] / 255) * alpha;
            if (a > 0) blendPix(fBuf, w, h, gx0 + px, gy0 + py, col[0], col[1], col[2], a);
          }
        }
      }
    }
    penX += g.adv * scale;
  }
}

function resolveFaTokens(tokens, digitMap, wordMap, enAtlas = null) {
  const out = [];
  for (const tok of tokens) {
    if (wordMap[tok]) {
      out.push(wordMap[tok]);
    } else if (enAtlas && /[A-Za-z]/.test(tok)) {
      out.push({ latin: true, text: tok, adv: measureEnWidth(tok, enAtlas) });
    } else {
      // Numbers or punctuation characters inside RTL sequence keep natural digit order
      const chars = Array.from(toPersianDigits(tok));
      let subW = 0;
      const glyphs = chars.map((ch) => {
        const g = digitMap[ch] || digitMap[' '];
        subW += g.adv;
        return g;
      });
      out.push({ compound: true, glyphs, adv: subW });
    }
  }
  return out;
}

function measureFaTokens(tokens, spacePx) {
  let total = 0;
  for (let i = 0; i < tokens.length; i++) {
    total += tokens[i].adv + (i > 0 ? spacePx : 0);
  }
  return total;
}

function drawFaTokens(fBuf, w, h, rawTokens, cx, cy, digitMap, wordMap, capH, col, alpha = 1, align = 'center', scale = 1, enAtlas = null) {
  if (alpha <= 0 || !rawTokens.length) return;
  const spacePx = 5 * scale;
  const resolved = resolveFaTokens(rawTokens, digitMap, wordMap, enAtlas);
  let totalW = 0;
  for (let i = 0; i < resolved.length; i++) {
    totalW += resolved[i].adv * scale + (i > 0 ? spacePx : 0);
  }
  // Draw RTL: start from right edge and step leftward
  let penRight = align === 'right' ? cx : align === 'left' ? cx + totalW : cx + totalW * 0.5;
  const baseY = Math.round(cy + capH * 0.45 * scale);

  const stampGlyph = (g, gxBase) => {
    if (!g.alpha) return;
    if (scale === 1) {
      const gx0 = Math.round(gxBase + g.ox);
      const gy0 = baseY + g.oy;
      for (let py = 0; py < g.h; py++) {
        for (let px = 0; px < g.w; px++) {
          const a = (g.alpha[py * g.w + px] / 255) * alpha;
          if (a > 0) blendPix(fBuf, w, h, gx0 + px, gy0 + py, col[0], col[1], col[2], a);
        }
      }
    } else {
      const dw = Math.max(1, Math.round(g.w * scale));
      const dh = Math.max(1, Math.round(g.h * scale));
      const gx0 = Math.round(gxBase + g.ox * scale);
      const gy0 = Math.round(baseY + g.oy * scale);
      for (let py = 0; py < dh; py++) {
        const sy = Math.min(g.h - 1, Math.floor(py / scale));
        for (let px = 0; px < dw; px++) {
          const sx = Math.min(g.w - 1, Math.floor(px / scale));
          const a = (g.alpha[sy * g.w + sx] / 255) * alpha;
          if (a > 0) blendPix(fBuf, w, h, gx0 + px, gy0 + py, col[0], col[1], col[2], a);
        }
      }
    }
  };

  for (let i = 0; i < resolved.length; i++) {
    const tok = resolved[i];
    const leftX = penRight - tok.adv * scale;
    if (tok.latin && enAtlas) {
      drawEnText(fBuf, w, h, tok.text, leftX, cy, enAtlas, capH, col, alpha, 'left', scale);
    } else if (tok.compound) {
      let ltrX = leftX;
      for (const g of tok.glyphs) {
        stampGlyph(g, ltrX);
        ltrX += g.adv * scale;
      }
    } else {
      stampGlyph(tok, leftX);
    }
    penRight = leftX - spacePx;
  }
}

function drawMiniDot(fBuf, w, h, cx, cy, r, col, alpha = 1) {
  const pad = Math.ceil(r + 1.5);
  for (let y = Math.floor(cy - pad); y <= Math.ceil(cy + pad); y++) {
    for (let x = Math.floor(cx - pad); x <= Math.ceil(cx + pad); x++) {
      const cov = clamp01(0.5 - (Math.hypot(x - cx, y - cy) - r));
      if (cov > 0) blendPix(fBuf, w, h, x, y, col[0], col[1], col[2], cov * alpha);
    }
  }
}

function drawMascotSprite(fBuf, w, h, cx, cy, mascotRgba, scale, alpha = 1) {
  if (alpha <= 0) return;
  const sw = MASCOT_SPRITE.w;
  const sh = MASCOT_SPRITE.h;
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));
  const x0 = Math.round(cx - dw * 0.5);
  const y0 = Math.round(cy - dh * 0.5);
  for (let py = 0; py < dh; py++) {
    const dstY = y0 + py;
    if (dstY < 0 || dstY >= h) continue;
    const sy = Math.min(sh - 1, Math.floor(py / scale));
    for (let px = 0; px < dw; px++) {
      const dstX = x0 + px;
      if (dstX < 0 || dstX >= w) continue;
      const sx = Math.min(sw - 1, Math.floor(px / scale));
      const si = (sy * sw + sx) * 4;
      const a = (mascotRgba[si + 3] / 255) * alpha;
      if (a > 0) {
        blendPix(fBuf, w, h, dstX, dstY, mascotRgba[si], mascotRgba[si + 1], mascotRgba[si + 2], a);
      }
    }
  }
}

function formatNextDateText(model, lang) {
  const isFa = lang === 'fa';
  if (model.isLate) {
    const lateDays = model.daysLate || Math.max(1, (model.rawCycleDay || model.cycleDay) - model.cycleLen);
    return isFa
      ? ['تاخیر', `+${lateDays}`, 'روز']
      : `Late (~+${lateDays}d)`;
  }
  const np = model.prediction?.nextPeriodPoint;
  if (np instanceof Date && !Number.isNaN(np.getTime())) {
    if (isFa) {
      const [, jm, jd] = gregorianToJalali(np.getUTCFullYear(), np.getUTCMonth() + 1, np.getUTCDate());
      return ['بعدی:', `~${jd}`, JALALI_MONTHS_FA[jm - 1]];
    }
    const mon = SHORT_MONTHS_EN[np.getUTCMonth()];
    const day = String(np.getUTCDate()).padStart(2, '0');
    return `Next: ~${mon} ${day}`;
  }
  const inDays = Number(model.nextPeriodInDays || 0);
  if (inDays > 0) {
    return isFa ? ['بعدی:', `~${inDays}`, 'روز'] : `Next: ~in ${inDays}d`;
  }
  return isFa ? ['پریود', 'نزدیک'] : 'Period near';
}

function arcContains(theta, startA, endA) {
  const s = normAngle(startA);
  const e = normAngle(endA);
  if (Math.abs(e - s) < 1e-6) return false;
  return s < e ? (theta >= s && theta <= e) : (theta >= s || theta <= e);
}

function arcDistanceFade(theta, startA, endA, r, edgePx) {
  const s = normAngle(startA);
  const e = normAngle(endA);
  const dFromStart = normAngle(theta - s) * r;
  const dToEnd = normAngle(e - theta) * r;
  return clamp01(Math.min(dFromStart, dToEnd) / edgePx);
}

/**
 * Renders the cycle ring into a raw RGB buffer `{ width, height, rgb }`.
 * Style merges crisp slate/gradient phase arcs (Period coral-red, Fertile cyan-teal,
 * Luteal lavender, Elapsed pink rail) with radial telemetry pill ticks + neon glow,
 * centered Chromium HTML+CSS Orbit mascot, and crisp baseline-aligned EN/FA typography.
 */
export function renderRing(model, { progress = 1, lang = 'fa', size = 640 } = {}) {
  const fBuf = new Float32Array(size * size * 3);
  const outRgb = new Uint8Array(size * size * 3);
  if (!model || !model.cycleLen) return { width: size, height: size, rgb: outRgb };

  const assets = getAssets();
  const sFactor = size / 640;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const R = Math.round(size * 0.355); // 227 at 640 (matches exact ring geometry checks)
  const bandHalf = 9.5 * sFactor;
  const glowLimit = 22 * sFactor;
  const innerDiscR = R - bandHalf - 10 * sFactor;
  const p = clamp01(progress);

  const { cycleDay, cycleLen, periodLen, fertile, ovulationDay, isLate } = model;

  // Stage progression matching real-time build frames
  const tDots = p > 0 ? easeOutCubic(p / 0.25) : 0;
  const tPeriod = p > 0.25 ? easeOutCubic((p - 0.25) / 0.25) : 0;
  const tMid = p > 0.5 ? easeOutCubic((p - 0.5) / 0.25) : 0;
  const tFinal = p > 0.75 ? easeOutCubic((p - 0.75) / 0.25) : 0;

  // Phase angular spans (start at 12 o'clock clockwise)
  const pStart = dayToAngle(1, cycleLen);
  const pEndFull = periodLen >= 1 ? dayToAngle(Math.min(cycleLen, periodLen + 0.45), cycleLen) : pStart;
  const pCurEnd = pStart + (pEndFull - pStart) * tPeriod;

  const hasFertile = Boolean(fertile && fertile.endDay >= fertile.startDay);
  const fStart = hasFertile ? dayToAngle(fertile.startDay - 0.35, cycleLen) : 0;
  const fEndFull = hasFertile ? dayToAngle(Math.min(cycleLen + 0.2, fertile.endDay + 0.35), cycleLen) : 0;
  const fCurEnd = fStart + (fEndFull - fStart) * tMid;

  const lutStartDay = hasFertile ? Math.min(cycleLen, fertile.endDay + 1) : Math.min(cycleLen, periodLen + 1);
  const derivedPmsStart = Math.max(lutStartDay, cycleLen - 4);
  const pmsRangeModel = model.pms === null
    ? null
    : model.pms || (derivedPmsStart <= cycleLen ? { startDay: derivedPmsStart, endDay: cycleLen } : null);
  const hasPms = Boolean(pmsRangeModel && pmsRangeModel.endDay >= pmsRangeModel.startDay);
  const pmsStartDay = hasPms ? Math.max(lutStartDay, pmsRangeModel.startDay) : cycleLen + 1;
  const pmsEndDay = hasPms ? Math.min(cycleLen, pmsRangeModel.endDay) : 0;

  const lutEndDay = hasPms ? Math.min(cycleLen, pmsStartDay - 1) : cycleLen;
  const hasLuteal = !model.prediction?.safetyFlags?.suppressOvulation && lutStartDay <= lutEndDay;
  const lStart = dayToAngle(lutStartDay - 0.25, cycleLen);
  const lEndFull = dayToAngle(lutEndDay + 0.35, cycleLen);
  const lCurEnd = lStart + (lEndFull - lStart) * tMid;

  const pmStartAngle = dayToAngle(pmsStartDay - 0.25, cycleLen);
  const pmEndFull = dayToAngle(pmsEndDay + 0.3, cycleLen);
  const pmCurEnd = pmStartAngle + (pmEndFull - pmStartAngle) * tMid;

  const todayAngle = dayToAngle(cycleDay, cycleLen);
  const progEndRaw = p > 0 ? todayAngle * tDots : 0;
  const progEnd = hasFertile ? Math.min(progEndRaw, fStart) : progEndRaw;

  const mascotCy = cy - 48 * sFactor;
  const trackMinR = R - glowLimit;
  const trackMaxR = R + glowLimit;

  // 1. Unified single pass: Obsidian card + Inner concentric disc + Glowing phase arcs + Soft aura
  for (let y = 0; y < size; y++) {
    const dy = y - cy;
    const dyMascot = y - mascotCy;
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dist2 = dx * dx + dy * dy;
      const distMascot2 = dx * dx + dyMascot * dyMascot;

      // Deep obsidian outer card + crisp #15151e inner concentric disc + gentle magenta center glow
      const discEdge = Math.sqrt(dist2) - innerDiscR;
      const insideDisc = clamp01(0.5 - discEdge);
      const centerGlow = Math.exp(-distMascot2 / (2 * 145 * sFactor * (145 * sFactor)));
      let r = lerp(11, 21, insideDisc) + 14 * centerGlow;
      let g = lerp(11, 21, insideDisc) + 4 * centerGlow;
      let b = lerp(16, 30, insideDisc) + 12 * centerGlow;

      const d = Math.sqrt(dist2);
      if (d >= trackMinR && d <= trackMaxR) {
        const dTrack = Math.abs(d - R) - bandHalf;
        // Subtle dark slate guide track ring
        const trackCov = clamp01(0.5 - dTrack);
        if (trackCov > 0) {
          r = lerp(r, 31, trackCov);
          g = lerp(g, 31, trackCov);
          b = lerp(b, 42, trackCov);
        }

        const theta = normAngle(Math.atan2(dx, -dy));

        // Period glowing coral-red arc
        if (tPeriod > 0 && periodLen >= 1 && arcContains(theta, pStart, pCurEnd)) {
          const fade = arcDistanceFade(theta, pStart, pCurEnd, R, 5 * sFactor);
          const span = Math.max(1e-4, normAngle(pEndFull - pStart));
          const frac = clamp01(normAngle(theta - pStart) / span);
          const colR = lerp(239, 255, frac);
          const colG = lerp(68, 92, frac);
          const colB = lerp(74, 120, frac);
          const glow = Math.exp(-Math.max(0, dTrack) / (6.5 * sFactor)) * 0.34 * fade;
          const body = clamp01(0.5 - dTrack) * 0.88 * fade;
          r += colR * glow;
          g += colG * glow;
          b += colB * glow;
          if (body > 0) {
            r = lerp(r, colR, body);
            g = lerp(g, colG, body);
            b = lerp(b, colB, body);
          }
        }

        // Elapsed follicular subtle pink inner progress rail
        if (progEnd > pEndFull + 0.02 && arcContains(theta, pEndFull, progEnd)) {
          const dProg = Math.abs(d - R) - 3.2 * sFactor;
          const fade = arcDistanceFade(theta, pEndFull, progEnd, R, 4 * sFactor);
          const glow = Math.exp(-Math.max(0, dProg) / (4.5 * sFactor)) * 0.22 * fade;
          const body = clamp01(0.5 - dProg) * 0.72 * fade;
          r += 242 * glow;
          g += 68 * glow;
          b += 144 * glow;
          if (body > 0) {
            r = lerp(r, 232, body);
            g = lerp(g, 64, body);
            b = lerp(b, 138, body);
          }
        }

        // Fertile window glowing cyan-teal arc (calibrated cleanly for teal assertion!)
        if (tMid > 0 && hasFertile && arcContains(theta, fStart, fCurEnd)) {
          const fade = arcDistanceFade(theta, fStart, fCurEnd, R, 5 * sFactor);
          const span = Math.max(1e-4, normAngle(fEndFull - fStart));
          const frac = clamp01(normAngle(theta - fStart) / span);
          const colR = lerp(34, 52, frac);
          const colG = lerp(196, 186, frac);
          const colB = lerp(208, 238, frac);
          const glow = Math.exp(-Math.max(0, dTrack) / (6.5 * sFactor)) * 0.30 * fade;
          const body = clamp01(0.5 - dTrack) * 0.84 * fade;
          r += colR * glow;
          g += colG * glow;
          b += colB * glow;
          if (body > 0) {
            r = lerp(r, colR, body);
            g = lerp(g, colG, body);
            b = lerp(b, colB, body);
          }
        }

        // Luteal phase soft glowing lavender arc
        if (tMid > 0 && hasLuteal && arcContains(theta, lStart, lCurEnd)) {
          const fade = arcDistanceFade(theta, lStart, lCurEnd, R, 5 * sFactor);
          const span = Math.max(1e-4, normAngle(lEndFull - lStart));
          const frac = clamp01(normAngle(theta - lStart) / span);
          const colR = lerp(132, 166, frac);
          const colG = lerp(120, 140, frac);
          const colB = lerp(240, 250, frac);
          const glow = Math.exp(-Math.max(0, dTrack) / (6.0 * sFactor)) * 0.24 * fade;
          const body = clamp01(0.5 - dTrack) * 0.68 * fade;
          r += colR * glow;
          g += colG * glow;
          b += colB * glow;
          if (body > 0) {
            r = lerp(r, colR, body);
            g = lerp(g, colG, body);
            b = lerp(b, colB, body);
          }
        }

        // Late-luteal PMS warm glowing amber-orange arc (10–12 o'clock before period)
        if (tMid > 0 && hasPms && arcContains(theta, pmStartAngle, pmCurEnd)) {
          const fade = arcDistanceFade(theta, pmStartAngle, pmCurEnd, R, 5 * sFactor);
          const span = Math.max(1e-4, normAngle(pmEndFull - pmStartAngle));
          const frac = clamp01(normAngle(theta - pmStartAngle) / span);
          const colR = lerp(245, 255, frac);
          const colG = lerp(146, 174, frac);
          const colB = lerp(42, 74, frac);
          const glow = Math.exp(-Math.max(0, dTrack) / (6.2 * sFactor)) * 0.28 * fade;
          const body = clamp01(0.5 - dTrack) * 0.78 * fade;
          r += colR * glow;
          g += colG * glow;
          b += colB * glow;
          if (body > 0) {
            r = lerp(r, colR, body);
            g = lerp(g, colG, body);
            b = lerp(b, colB, body);
          }
        }
      }

      const idx = (y * size + x) * 3;
      fBuf[idx] = r;
      fBuf[idx + 1] = g;
      fBuf[idx + 2] = b;
    }
  }

  // 2. Precompute day pill positions & draw radial telemetry pills (uploaded_media_0 element)
  const pillHalf = 5.4 * sFactor;
  const pillThick = 3.8 * sFactor;
  const rimThick = 6.2 * sFactor;
  const ovHalf = 9.0 * sFactor;
  const maxLitFloat = p > 0 ? 1 + (cycleDay - 1) * tDots : 0;

  for (let d = 1; d <= cycleLen; d++) {
    const theta = dayToAngle(d, cycleLen);
    const sinA = Math.sin(theta);
    const cosA = Math.cos(theta);
    const isPeriod = d <= periodLen;
    const isFertile = hasFertile && d >= fertile.startDay && d <= fertile.endDay;
    const isOv = hasFertile && d === ovulationDay;
    const isPms = hasPms && d >= pmsStartDay && d <= pmsEndDay;
    const isLuteal = hasLuteal && d >= lutStartDay && d <= lutEndDay;
    const isPastLit = p > 0 && d <= Math.ceil(maxLitFloat);

    let halfL = isOv && tMid > 0.4 ? ovHalf : pillHalf;
    const x1 = cx + (R - halfL) * sinA;
    const y1 = cy - (R - halfL) * cosA;
    const x2 = cx + (R + halfL) * sinA;
    const y2 = cy - (R + halfL) * cosA;

    // Subtle dark capsule rim creates crisp depth separating pills from glowing phase bands
    drawCapsule(fBuf, size, size, x1, y1, x2, y2, rimThick, 14, 14, 22, 0.72, false);

    let col = [74, 78, 94];
    let pAlpha = 0.85;
    if (isPeriod && tPeriod > 0) {
      col = [255, 86, 98];
      pAlpha = 0.95 * tPeriod;
    } else if (isOv && tMid > 0) {
      col = [235, 250, 255];
      pAlpha = 0.98 * tMid;
    } else if (isFertile && tMid > 0) {
      col = [68, 224, 238];
      pAlpha = 0.92 * tMid;
    } else if (isPms && tMid > 0) {
      col = [255, 178, 72];
      pAlpha = 0.92 * tMid;
    } else if (isLuteal && tMid > 0) {
      col = [168, 152, 252];
      pAlpha = 0.86 * tMid;
    } else if (isPastLit) {
      const litCov = clamp01(maxLitFloat - d + 1);
      col = [lerp(74, 245, litCov), lerp(78, 108, litCov), lerp(94, 168, litCov)];
      pAlpha = 0.92;
    }

    drawCapsule(fBuf, size, size, x1, y1, x2, y2, pillThick, col[0], col[1], col[2], pAlpha, false);
  }

  // 3. Stage 4 overlays: HTML+CSS Orbit mascot, Today 4-point sparkle (or late red pulse), typography & callouts
  if (tFinal > 0) {
    // Late marker vs Today glowing 4-point sparkle star (guaranteed bright white center!)
    const markerDay = isLate ? cycleLen : cycleDay;
    const mTheta = dayToAngle(markerDay, cycleLen);
    const mx = cx + R * Math.sin(mTheta);
    const my = cy - R * Math.cos(mTheta);

    if (isLate) {
      // Soft red pulse ring at end of ring + crisp white center (no pregnancy implication)
      const pulsePad = Math.ceil(20 * sFactor);
      const ringR = 14.5 * sFactor;
      for (let y = Math.floor(my - pulsePad); y <= Math.ceil(my + pulsePad); y++) {
        for (let x = Math.floor(mx - pulsePad); x <= Math.ceil(mx + pulsePad); x++) {
          const dist = Math.hypot(x - mx, y - my);
          const dRing = Math.abs(dist - ringR) - 1.6 * sFactor;
          const cov = clamp01(0.5 - dRing);
          if (cov > 0) blendPix(fBuf, size, size, x, y, 239, 68, 68, cov * 0.92 * tFinal);
        }
      }
      drawSparkle(fBuf, size, size, mx, my, 12 * sFactor, [255, 255, 255], [239, 68, 68], tFinal);
    } else {
      const fertGlowMap = {
        high: [255, 78, 152],
        medium: [255, 162, 76],
        uncertain: [172, 160, 232],
        low: [132, 178, 240],
      };
      const todayGlow = fertGlowMap[model.fertilityLevel] || [255, 78, 152];
      drawSparkle(fBuf, size, size, mx, my, 15.5 * sFactor, [255, 255, 255], todayGlow, tFinal);
    }

    // Chromium HTML+CSS baked Orbit mascot centerpiece
    drawMascotSprite(fBuf, size, size, cx, mascotCy, assets.mascotRgba, 0.92 * sFactor, tFinal);

    // Central cycle day & honest next-period estimate
    const dayCy = cy + 74 * sFactor;
    const nextCy = cy + 112 * sFactor;
    const nextLabel = formatNextDateText(model, lang);

    if (lang === 'fa') {
      const dayNum = String(model.rawCycleDay || cycleDay);
      drawFaTokens(
        fBuf, size, size,
        ['روز', dayNum],
        cx, dayCy, assets.fa.d40, assets.fa.w40, 32, [255, 255, 255], tFinal, 'center', sFactor,
      );
      drawFaTokens(
        fBuf, size, size,
        nextLabel,
        cx, nextCy, assets.fa.d17, assets.fa.w17, 13, [210, 174, 192], 0.96 * tFinal, 'center', sFactor,
      );
    } else {
      const dayStr = `DAY ${model.rawCycleDay || cycleDay}`;
      drawEnText(fBuf, size, size, dayStr, cx, dayCy, assets.en42, 32, [255, 255, 255], tFinal, 'center', sFactor);
      drawEnText(fBuf, size, size, nextLabel, cx, nextCy, assets.en18, 14, [210, 174, 192], 0.96 * tFinal, 'center', sFactor);
    }

    // Outer quadrant callout labels (placed dynamically at clean clearance outside R + glow)
    if (tFinal > 0.35) {
      const cAlpha = clamp01((tFinal - 0.35) / 0.65) * 0.94;
      const periodRangeEn = `1-${periodLen} • Period`;
      const ovLabelEn = `Day ${ovulationDay} • Ovulation`;
      const lutealLabelEn = `${lutStartDay}-${lutEndDay} • Luteal`;
      const pmsLabelEn = pmsStartDay === pmsEndDay
        ? `Day ${pmsStartDay} • PMS`
        : `${pmsStartDay}-${pmsEndDay} • PMS`;

      // Quadrant callouts positioned cleanly around the ring arcs without overlapping mascot or edges
      const ovCy = cy + R + 32 * sFactor;
      const perY = cy - R - 12 * sFactor;
      const perX = cx + 100 * sFactor;
      const pmsX = cx - 96 * sFactor;
      const sideY = cy - 6 * sFactor;
      const lutX = cx - R + 24 * sFactor;
      const todayLblX = cx + R - 24 * sFactor;
      const dispDay = model.rawCycleDay || cycleDay;
      const todayLabelEn = isLate ? 'Late • Track' : `Day ${dispDay} • Today`;

      if (lang === 'fa') {
        drawMiniDrop(fBuf, size, size, perX - 6 * sFactor, perY, 4.2 * sFactor, [244, 128, 144], cAlpha);
        drawFaTokens(
          fBuf, size, size,
          ['۱', 'تا', String(periodLen), '•', 'پریود'],
          perX + 6 * sFactor, perY, assets.fa.d14, assets.fa.w14, 12, [244, 138, 152], cAlpha, 'left', sFactor,
        );
        if (hasPms) {
          drawMiniDot(fBuf, size, size, pmsX + 6 * sFactor, perY, 4.2 * sFactor, [255, 178, 72], cAlpha);
          const pmsFaTokens = pmsStartDay === pmsEndDay
            ? ['روز', String(pmsStartDay), '•', 'PMS']
            : [String(pmsStartDay), 'تا', String(pmsEndDay), '•', 'PMS'];
          drawFaTokens(
            fBuf, size, size,
            pmsFaTokens,
            pmsX - 4 * sFactor, perY, assets.fa.d14, assets.fa.w14, 12, [255, 186, 92], cAlpha, 'right', sFactor, assets.en14,
          );
        }
        drawFaTokens(
          fBuf, size, size,
          isLate ? ['تاخیر'] : ['روز', String(dispDay), '•', 'امروز'],
          todayLblX, sideY, assets.fa.d14, assets.fa.w14, 12, [246, 238, 244], cAlpha, 'right', sFactor,
        );
        if (hasFertile) {
          drawFaTokens(
            fBuf, size, size,
            ['روز', String(ovulationDay), '•', 'تخمک‌گذاری'],
            cx, ovCy, assets.fa.d14, assets.fa.w14, 12, [138, 232, 245], cAlpha, 'center', sFactor,
          );
        }
        if (hasLuteal) {
          drawFaTokens(
            fBuf, size, size,
            [String(lutStartDay), 'تا', String(lutEndDay), '•', 'لوتئال'],
            lutX, sideY, assets.fa.d14, assets.fa.w14, 12, [175, 165, 236], cAlpha, 'left', sFactor,
          );
        }
      } else {
        drawMiniDrop(fBuf, size, size, perX, perY, 4.2 * sFactor, [244, 128, 144], cAlpha);
        drawEnText(
          fBuf, size, size, periodRangeEn,
          perX + 12 * sFactor, perY, assets.en14, 12, [244, 138, 152], cAlpha, 'left', sFactor,
        );
        if (hasPms) {
          drawMiniDot(fBuf, size, size, pmsX, perY, 4.2 * sFactor, [255, 178, 72], cAlpha);
          drawEnText(
            fBuf, size, size, pmsLabelEn,
            pmsX - 10 * sFactor, perY, assets.en14, 12, [255, 186, 92], cAlpha, 'right', sFactor,
          );
        }
        drawEnText(
          fBuf, size, size, todayLabelEn,
          todayLblX, sideY, assets.en14, 12, [246, 238, 244], cAlpha, 'right', sFactor,
        );
        if (hasFertile) {
          drawEnText(
            fBuf, size, size, ovLabelEn,
            cx, ovCy, assets.en14, 12, [138, 232, 245], cAlpha, 'center', sFactor,
          );
        }
        if (hasLuteal) {
          drawEnText(
            fBuf, size, size, lutealLabelEn,
            lutX, sideY, assets.en14, 12, [175, 165, 236], cAlpha, 'left', sFactor,
          );
        }
      }
    }
  }

  for (let i = 0; i < outRgb.length; i++) {
    const v = fBuf[i];
    outRgb[i] = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
  }
  return { width: size, height: size, rgb: outRgb };
}

/**
 * Convenience wrapper returning a compressed PNG Uint8Array (uses pure-JS DEFLATE fallback when needed).
 */
export async function renderRingPng(model, opts = {}) {
  const { width, height, rgb } = renderRing(model, opts);
  return await encodePNG(width, height, rgb);
}

/**
 * Synchronous PNG fallback wrapper using stored DEFLATE blocks.
 */
export function renderRingPngStored(model, opts = {}) {
  const { width, height, rgb } = renderRing(model, opts);
  return encodePNGStored(width, height, rgb);
}
