// tests_tgcloud/ring.test.js — Unit tests for pure cycle_ring, png, raster, glyphs, and ring_image modules.

import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import { encodePNG, encodePNGStored, deflateFixedHuffman, crc32 } from '../tgcloud/lib/png.js';
import { createBuffer, filledCircle, arcStroke, dashedArcStroke, segmentStroke, polygonFill } from '../tgcloud/lib/raster.js';
import { buildRingModel } from '../tgcloud/lib/cycle_ring.js';
import { renderRing, renderRingPng, renderRingPngStored, dayToAngle } from '../tgcloud/lib/ring_image.js';
import { predictCycle, getCycleDay, getCyclePhase, parseISODate, addDays, formatISODate } from '../tgcloud/lib/cycle.js';

function buildDatesFromLengths(anchorISO, lengths) {
  const res = [anchorISO];
  let curr = parseISODate(anchorISO);
  for (const len of lengths) {
    curr = addDays(curr, len);
    res.push(formatISODate(curr));
  }
  return res;
}

function readU32BE(buf, off) {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

function parsePngChunks(bytes) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    assert.equal(bytes[i], sig[i], `Invalid PNG signature byte ${i}`);
  }
  const chunks = [];
  let off = 8;
  while (off < bytes.length) {
    const len = readU32BE(bytes, off);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    const data = bytes.subarray(off + 8, off + 8 + len);
    const storedCrc = readU32BE(bytes, off + 8 + len);
    const computedCrc = crc32(bytes, off + 4, off + 8 + len);
    assert.equal(storedCrc, computedCrc, `CRC mismatch in ${type} chunk`);
    chunks.push({ type, data });
    off += 12 + len;
  }
  return chunks;
}

function getPixel(buf, x, y) {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const idx = (ry * buf.width + rx) * 3;
  return [buf.rgb[idx], buf.rgb[idx + 1], buf.rgb[idx + 2]];
}

test('PNG encoder — valid signature/IHDR/CRCs, zlib inflates IDAT to exact scanline size, output < 2 MB', async () => {
  const model = buildRingModel(
    { typicalCycleLength: 30, typicalPeriodLength: 5 },
    [{ startDate: '2026-11-09' }],
    '2026-11-15',
  );
  const { width, height, rgb } = renderRing(model, { progress: 1, lang: 'en' });
  const expectedRawBytes = height * (1 + width * 3);

  for (const encoder of [encodePNG, encodePNGStored]) {
    const png = await encoder(width, height, rgb);
    assert(png instanceof Uint8Array);
    assert(png.length < 2 * 1024 * 1024, `PNG must stay under 2 MB (got ${png.length})`);

    const chunks = parsePngChunks(png);
    assert.equal(chunks[0].type, 'IHDR');
    assert.equal(readU32BE(chunks[0].data, 0), width);
    assert.equal(readU32BE(chunks[0].data, 4), height);
    assert.equal(chunks[0].data[8], 8); // 8-bit
    assert.equal(chunks[0].data[9], 2); // RGB
    assert.equal(chunks[chunks.length - 1].type, 'IEND');

    const idatBytes = Buffer.concat(
      chunks.filter((c) => c.type === 'IDAT').map((c) => c.data),
    );
    const inflated = zlib.inflateSync(idatBytes);
    assert.equal(inflated.length, expectedRawBytes);
  }

  // Verify pure-JS isolate DEFLATE fallback (Sub filter + RFC 1951 Fixed Huffman) inflates cleanly and stays compact
  const stride = 1 + width * 3;
  const subRaw = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    subRaw[y * stride] = 1;
    for (let i = 0; i < width * 3; i++) {
      const left = i >= 3 ? rgb[y * width * 3 + i - 3] : 0;
      subRaw[y * stride + 1 + i] = (rgb[y * width * 3 + i] - left) & 0xff;
    }
  }
  const fixedZ = deflateFixedHuffman(subRaw);
  assert(fixedZ.length < 350 * 1024, `Isolate fixed-Huffman IDAT should compress well below 350 KB (got ${fixedZ.length})`);
  assert.equal(Buffer.compare(zlib.inflateSync(fixedZ), Buffer.from(subRaw)), 0);
});

test('Raster & Ring — deterministic, angle colors (red period, teal fertile, white today), progress 0 vs 1, clamps, and en/fa digits', async () => {
  const buf = createBuffer(64, 64, [0, 0, 0]);
  filledCircle(buf, 32, 32, 8, 255, 0, 0, 1);
  arcStroke(buf, 32, 32, 20, 0, 1.5, 4, 0, 255, 0, 1, true);
  dashedArcStroke(buf, 32, 32, 24, 2.0, 3.0, 2, 0.2, 0.2, 0, 0, 255, 1);
  segmentStroke(buf, 5, 5, 20, 20, 3, 255, 255, 0, 1);
  polygonFill(buf, [[45, 45], [58, 45], [52, 58]], 255, 255, 255, 1);
  assert.deepEqual(getPixel(buf, 32, 32), [255, 0, 0]);
  assert.deepEqual(getPixel(buf, 52, 50), [255, 255, 255]);

  const model = {
    cycleDay: 7,
    rawCycleDay: 7,
    cycleLen: 30,
    periodLen: 5,
    fertile: { startDay: 11, endDay: 17 },
    ovulationDay: 16,
    nextPeriodInDays: 23,
    isLate: false,
    phaseKey: 'follicular',
  };

  // Determinism
  const f1 = renderRing(model, { progress: 1, lang: 'en' });
  const f2 = renderRing(model, { progress: 1, lang: 'en' });
  assert.equal(Buffer.compare(Buffer.from(f1.rgb), Buffer.from(f2.rgb)), 0);

  // Progress 0 vs 1 differ
  const f0 = renderRing(model, { progress: 0, lang: 'en' });
  assert.notEqual(Buffer.compare(Buffer.from(f0.rgb), Buffer.from(f1.rgb)), 0);

  const cx = f1.width * 0.5;
  const cy = f1.height * 0.5;
  const R = Math.round(f1.width * 0.355);

  // Period arc at day 3 -> red #ef4444
  const pAngle = dayToAngle(3, model.cycleLen);
  const [pr, pg, pb] = getPixel(f1, cx + R * Math.sin(pAngle), cy - R * Math.cos(pAngle));
  assert(pr > 200 && pg < 100 && pb < 100, `Expected red at period arc, got [${pr},${pg},${pb}]`);

  // Fertile arc at day 13 -> teal #2bb3c9
  const fertAngle = dayToAngle(13, model.cycleLen);
  const [fr, fg, fb] = getPixel(f1, cx + R * Math.sin(fertAngle), cy - R * Math.cos(fertAngle));
  assert(fr < 90 && fg > 150 && fb > 170, `Expected teal at fertile arc, got [${fr},${fg},${fb}]`);

  // Late-luteal PMS arc at day 27 -> warm amber-orange
  const pmsAngle = dayToAngle(27, model.cycleLen);
  const [pmr, pmg, pmb] = getPixel(f1, cx + R * Math.sin(pmsAngle), cy - R * Math.cos(pmsAngle));
  assert(pmr > 180 && pmg > 100 && pmb < 120, `Expected amber-orange at PMS arc, got [${pmr},${pmg},${pmb}]`);

  // Today marker at day 7 -> bright white
  const todayAngle = dayToAngle(7, model.cycleLen);
  const [tr, tg, tb] = getPixel(f1, cx + R * Math.sin(todayAngle), cy - R * Math.cos(todayAngle));
  assert(tr > 235 && tg > 235 && tb > 235, `Expected white at today marker, got [${tr},${tg},${tb}]`);

  // en vs fa center digits and Jalali/Gregorian prediction labels differ cleanly
  const fFullEn = renderRing(
    buildRingModel({ typicalCycleLength: 28, typicalPeriodLength: 5 }, [{ startDate: '2026-11-09' }], '2026-11-15'),
    { progress: 1, lang: 'en' },
  );
  const fFa = renderRing(
    buildRingModel({ typicalCycleLength: 28, typicalPeriodLength: 5 }, [{ startDate: '2026-11-09' }], '2026-11-15'),
    { progress: 1, lang: 'fa' },
  );
  assert.notEqual(Buffer.compare(Buffer.from(fFullEn.rgb), Buffer.from(fFa.rgb)), 0);
  // Check pixels around Persian "Next: ~..." sublabel row (cy + 112) actually contain rendered glyph ink
  let faNextInk = 0;
  for (let x = 250; x <= 390; x++) {
    const [r, g, b] = getPixel(fFa, x, cy + 112);
    if (r > 90 || g > 90 || b > 90) faNextInk++;
  }
  assert(faNextInk > 10, `Expected rendered Persian Jalali next-period date text pixels, got ${faNextInk}`);

  // Late period and cycleDay > cycleLen clamp without crashing and show red pulse ring at end
  const lateModel = buildRingModel(
    { typicalCycleLength: 28, typicalPeriodLength: 5 },
    [{ startDate: '2026-09-01' }],
    '2026-10-15',
  );
  assert.equal(lateModel.isLate, true);
  assert.equal(lateModel.cycleDay, lateModel.cycleLen);
  const fLate = renderRing(lateModel, { progress: 1, lang: 'en' });
  const endAngle = dayToAngle(lateModel.cycleLen, lateModel.cycleLen);
  const [lr, lg, lb] = getPixel(fLate, cx + R * Math.sin(endAngle), cy - R * Math.cos(endAngle));
  assert(lr > 220 && lg > 220 && lb > 220, 'Late marker center dot should render cleanly at ring end');

  // Helper PNG render functions also produce valid < 2 MB buffers
  const pngAsync = await renderRingPng(model, { progress: 1, lang: 'fa' });
  const pngSync = renderRingPngStored(model, { progress: 0.5, lang: 'en' });
  assert(pngAsync.length < 2 * 1024 * 1024);
  assert(pngSync.length < 2 * 1024 * 1024);
});

test('cycle_ring — buildRingModel matches predictCycle/getCyclePhase across fixtures and clamps bounds', () => {
  const ANCHOR = '2025-01-01';
  const fixtures = [
    { name: 'REGULAR_28', dates: buildDatesFromLengths(ANCHOR, [28, 28, 28, 28, 28]), today: '2025-05-28', user: {} },
    { name: 'TYPICAL_29', dates: buildDatesFromLengths(ANCHOR, [27, 30, 29, 31, 28, 29]), today: '2025-06-30', user: {} },
    { name: 'IRREGULAR', dates: buildDatesFromLengths(ANCHOR, [24, 38, 29, 45, 26, 33]), today: '2025-07-25', user: { periodFrequency: 'irregular' } },
    { name: 'ONE_CYCLE', dates: buildDatesFromLengths(ANCHOR, [31]), today: '2025-02-10', user: {} },
    { name: 'NO_HISTORY', dates: [ANCHOR], today: '2025-01-07', user: { typicalCycleLength: 30 } },
    { name: 'WITH_OUTLIER', dates: buildDatesFromLengths(ANCHOR, [28, 29, 120, 28, 30]), today: '2025-08-25', user: {} },
    { name: 'TEEN_LONG', dates: buildDatesFromLengths(ANCHOR, [34, 41, 29, 44, 36]), today: '2025-07-20', user: { isTeen: true } },
  ];

  for (const fx of fixtures) {
    const periods = fx.dates.map((d) => ({ startDate: d }));
    const model = buildRingModel(fx.user, periods, fx.today);
    const pred = predictCycle(periods, {
      today: parseISODate(fx.today),
      isTeen: Boolean(fx.user.isTeen),
      userTypicalLength: fx.user.typicalCycleLength ?? null,
      periodFrequency: fx.user.periodFrequency ?? null,
    });
    const lastStart = fx.dates[fx.dates.length - 1];
    const rawDay = getCycleDay(lastStart, parseISODate(fx.today));
    const phase = getCyclePhase(rawDay, pred, parseISODate(fx.today), null, fx.user.typicalPeriodLength);

    assert.equal(model.rawCycleDay, rawDay, `${fx.name} cycleDay mismatch`);
    assert(model.cycleLen >= 21 && model.cycleLen <= 45, `${fx.name} cycleLen out of 21..45`);
    assert(model.cycleDay >= 1 && model.cycleDay <= model.cycleLen, `${fx.name} clamped cycleDay out of bounds`);
    assert.equal(model.isLate, pred.isLate, `${fx.name} isLate mismatch`);
    assert.equal(model.phase.name, phase.name, `${fx.name} phase mismatch`);
    if (pred.pmsRange) {
      assert(model.pms && model.pms.startDay <= model.pms.endDay, `${fx.name} missing ring PMS range`);
    }
  }

  // Clamps cycleLen below 21 and above 45
  const shortModel = buildRingModel({}, [
    { startDate: '2026-09-01' },
    { startDate: '2026-09-19' },
    { startDate: '2026-10-07' },
    { startDate: '2026-10-25' },
  ], '2026-10-28');
  assert.equal(shortModel.cycleLen, 21);
  const shortPriorModel = buildRingModel({ typicalCycleLength: 20 }, [{ startDate: '2026-10-01' }], '2026-10-05');
  assert.equal(shortPriorModel.cycleLen, 21);
  const longModel = buildRingModel({ typicalCycleLength: 58 }, [{ startDate: '2026-10-01' }], '2026-10-05');
  assert.equal(longModel.cycleLen, 45);
});
