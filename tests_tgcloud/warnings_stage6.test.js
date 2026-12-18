import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCycleInsights } from '../tgcloud/lib/insights.js';
import { formatStatsCard } from '../tgcloud/lib/ui.js';

const FORBIDDEN_DIAGNOSES = /\b(pcos|endometriosis|fibroid|menorrhagia|amenorrhea|anovulation|diagnosis|diagnosed)\b/i;

test('Stage 6 Warnings — Prolonged bleeding (>7d) triggers non-diagnostic clinician consult note', () => {
  const periods = [
    { startDate: '2026-06-01', endDate: '2026-06-09' }, // 9 days
    { startDate: '2026-06-29', endDate: '2026-07-07' }, // 9 days
    { startDate: '2026-07-27', endDate: '2026-08-01' }, // 6 days
  ];
  const res = generateCycleInsights(periods, [], { lang: 'fa' }, '2026-08-05');
  const warn = res.insights.find((i) => i.id === 'warning_prolonged_bleeding');
  assert.ok(warn);
  assert.equal(warn.category, 'clinical_warning');
  assert(warn.bodyFa.includes('بهتر است با پزشک مشورت کنی'));
  assert(warn.bodyEn.toLowerCase().includes('consult a healthcare professional'));
  assert(!FORBIDDEN_DIAGNOSES.test(warn.bodyEn));

  // Normal 5d bleeds do not trigger
  const normal = generateCycleInsights([
    { startDate: '2026-06-01', endDate: '2026-06-05' },
    { startDate: '2026-06-29', endDate: '2026-07-03' },
  ], [], {}, '2026-07-10');
  assert(!normal.insights.some((i) => i.id === 'warning_prolonged_bleeding'));
});

test('Stage 6 Warnings — Repeated short (<21d) and long (>35d) cycles trigger non-diagnostic warnings', () => {
  const shortPeriods = [
    { startDate: '2026-05-01', endDate: '2026-05-04' },
    { startDate: '2026-05-20', endDate: '2026-05-23' }, // 19d
    { startDate: '2026-06-08', endDate: '2026-06-11' }, // 19d
    { startDate: '2026-07-05', endDate: '2026-07-08' }, // 27d
  ];
  const shortRes = generateCycleInsights(shortPeriods, [], {}, '2026-07-10');
  const shortWarn = shortRes.insights.find((i) => i.id === 'warning_short_cycles');
  assert.ok(shortWarn);
  assert(shortWarn.bodyFa.includes('بهتر است با پزشک مشورت کنی'));
  assert(!FORBIDDEN_DIAGNOSES.test(shortWarn.bodyEn));

  const longPeriods = [
    { startDate: '2026-03-01', endDate: '2026-03-05' },
    { startDate: '2026-04-12', endDate: '2026-04-16' }, // 42d
    { startDate: '2026-05-26', endDate: '2026-05-30' }, // 44d
    { startDate: '2026-06-24', endDate: '2026-06-28' }, // 29d
  ];
  const longRes = generateCycleInsights(longPeriods, [], {}, '2026-07-05');
  const longWarn = longRes.insights.find((i) => i.id === 'warning_long_cycles');
  assert.ok(longWarn);
  assert(longWarn.bodyFa.includes('بهتر است با پزشک مشورت کنی'));
  assert(!FORBIDDEN_DIAGNOSES.test(longWarn.bodyEn));

  const cardFa = formatStatsCard({ id: 1, lang: 'fa', tz: 'UTC' }, longPeriods, [], '2026-07-05');
  assert(cardFa.text.includes('بهتر است با پزشک مشورت کنی'));
});

test('Stage 6 Warnings — Over 90 days without a period triggers warning unless suppressed by pregnancy/postpartum/lactation', () => {
  const stalePeriods = [{ startDate: '2026-01-01', endDate: '2026-01-05' }];
  const warnRes = generateCycleInsights(stalePeriods, [], { mode: 'tracking' }, '2026-04-15'); // 104d
  const warn = warnRes.insights.find((i) => i.id === 'warning_over_90d_gap');
  assert.ok(warn);
  assert(warn.bodyFa.includes('بهتر است با پزشک مشورت کنی'));
  assert(!FORBIDDEN_DIAGNOSES.test(warn.bodyEn));

  // Suppressed in pregnancy, breastfeeding, postpartum, hormonal contraception
  for (const user of [
    { isPregnant: true, mode: 'pregnancy' },
    { mode: 'postpartum' },
    { isBreastfeeding: true },
    { mode: 'contraception' },
  ]) {
    const sup = generateCycleInsights(stalePeriods, [], user, '2026-04-15');
    assert(!sup.insights.some((i) => i.id === 'warning_over_90d_gap'));
  }
});

test('Stage 6 Warnings — Frequent spotting triggers non-diagnostic warning while single spotting does not', () => {
  const periods = [
    { startDate: '2026-08-01', endDate: '2026-08-05' },
    { startDate: '2026-08-29', endDate: '2026-09-02' },
  ];

  // Single spotting day -> no warning
  const oneSpot = generateCycleInsights(periods, [{ logDate: '2026-08-15', flow: 'spotting' }], {}, '2026-09-05');
  assert(!oneSpot.insights.some((i) => i.id === 'warning_frequent_spotting'));

  // Repeated non-menstrual spotting -> warning
  const freqSpot = generateCycleInsights(
    periods,
    [
      { logDate: '2026-08-14', flow: 'spotting' },
      { logDate: '2026-08-15', flow: 'spotting' },
      { logDate: '2026-09-12', flow: 'spotting' },
      { logDate: '2026-09-13', flow: 'spotting' },
    ],
    {},
    '2026-09-15',
  );
  const warn = freqSpot.insights.find((i) => i.id === 'warning_frequent_spotting');
  assert.ok(warn);
  assert(warn.bodyFa.includes('بهتر است با پزشک مشورت کنی'));
  assert(!FORBIDDEN_DIAGNOSES.test(warn.bodyEn));
});
