// tgcloud/lib/modes.js — Tracking modes, pregnancy calculations, and life stage customization.
// Pure module: pure math and configuration, zero side-effects.

import { parseISODate, formatISODate, addDays, diffDays, formatDisplayDate } from './cycle.js';
import { DISCLAIMER_SHORT } from './i18n.js';

export const TRACKING_MODES = {
  tracking: {
    id: 'tracking',
    title: 'Natural Cycle Tracking',
    icon: '🌸',
    shortLabel: 'Cycle Tracking',
    description: 'Track your natural menstrual rhythm, period start/end, and cycle symptoms with calm predictions.',
    enablesCyclePredictions: true,
    enablesFertileWindow: true,
  },
  conceive: {
    id: 'conceive',
    title: 'Trying to Conceive',
    icon: '✨',
    shortLabel: 'Conceive',
    description: 'Focus on peak fertile days, cervical fluid changes, and ovulation timing guidance.',
    enablesCyclePredictions: true,
    enablesFertileWindow: true,
  },
  avoid: {
    id: 'avoid',
    title: 'Avoiding Pregnancy',
    icon: '🛡️',
    shortLabel: 'Avoid Pregnancy',
    description: 'Monitor fertile window caution windows. (Calendar estimates are never contraception).',
    enablesCyclePredictions: true,
    enablesFertileWindow: true,
  },
  pregnancy: {
    id: 'pregnancy',
    title: 'Pregnancy Mode',
    icon: '🤰',
    shortLabel: 'Pregnancy',
    description: 'Track gestational progress, trimester countdown, and pause menstrual cycle predictions.',
    enablesCyclePredictions: false,
    enablesFertileWindow: false,
  },
  postpartum: {
    id: 'postpartum',
    title: 'Postpartum & Recovery',
    icon: '🍼',
    shortLabel: 'Postpartum',
    description: 'Monitor your body as it heals and track the natural return of your first period.',
    enablesCyclePredictions: false,
    enablesFertileWindow: false,
  },
  perimenopause: {
    id: 'perimenopause',
    title: 'Perimenopause',
    icon: '🌿',
    shortLabel: 'Perimenopause',
    description: 'Calm tracking tailored for cycle variability, hot flashes, sleep changes, and shifting hormones.',
    enablesCyclePredictions: true,
    enablesFertileWindow: false,
  },
  contraception: {
    id: 'contraception',
    title: 'Hormonal Contraception',
    icon: '💊',
    shortLabel: 'Contraception',
    description: 'Track scheduled withdrawal bleeds, spotting, and symptoms while on the pill, IUD, patch, or ring.',
    enablesCyclePredictions: false,
    enablesFertileWindow: false,
  },
};

export const CONTRACEPTION_TYPES = {
  combined_pill: 'Combined Oral Contraceptive (The Pill)',
  progestin_pill: 'Progestin-Only Pill (Mini-Pill)',
  hormonal_iud: 'Hormonal IUD (Mirena, Kyleena, etc.)',
  copper_iud: 'Copper IUD (Non-hormonal)',
  implant: 'Contraceptive Implant (Nexplanon)',
  patch: 'Contraceptive Patch',
  ring: 'Vaginal Ring (NuvaRing)',
  injection: 'Depo-Provera Shot',
  other: 'Other Contraception',
};

/**
 * Calculates gestational age from LMP or due date.
 *
 * @param {string|Date} lmpOrDueDate - ISO date
 * @param {string|Date} today - ISO date
 * @param {boolean} isDueDate - If true, calculates backward from due date
 * @returns {Object} Gestational progress
 */
export function calculateGestationalAge(lmpOrDueDate, today, isDueDate = false) {
  const refDate = parseISODate(lmpOrDueDate);
  const todayDate = parseISODate(today);
  if (!refDate || !todayDate) return null;

  let lmpDate = refDate;
  let dueDate = null;

  if (isDueDate) {
    dueDate = refDate;
    lmpDate = addDays(dueDate, -280);
  } else {
    dueDate = addDays(lmpDate, 280);
  }

  const totalDaysPregnant = diffDays(lmpDate, todayDate);
  const daysUntilDue = diffDays(todayDate, dueDate);

  const weeks = Math.max(0, Math.floor(totalDaysPregnant / 7));
  const days = Math.max(0, totalDaysPregnant % 7);

  let trimester = 1;
  let trimesterName = '1st Trimester';
  if (weeks >= 27) {
    trimester = 3;
    trimesterName = '3rd Trimester';
  } else if (weeks >= 13) {
    trimester = 2;
    trimesterName = '2nd Trimester';
  }

  return {
    weeks,
    days,
    totalDays: totalDaysPregnant,
    daysUntilDue,
    dueDate: formatISODate(dueDate),
    lmpDate: formatISODate(lmpDate),
    trimester,
    trimesterName,
    formattedAge: `${weeks} week${weeks === 1 ? '' : 's'}, ${days} day${days === 1 ? '' : 's'}`,
  };
}

/**
 * Calculates postpartum duration in weeks and days.
 */
export function calculatePostpartumAge(postpartumDate, today) {
  const birth = parseISODate(postpartumDate);
  const now = parseISODate(today);
  if (!birth || !now) return null;

  const totalDays = Math.max(0, diffDays(birth, now));
  const weeks = Math.floor(totalDays / 7);
  const days = totalDays % 7;

  return {
    totalDays,
    weeks,
    days,
    formattedAge: `${weeks} week${weeks === 1 ? '' : 's'}, ${days} day${days === 1 ? '' : 's'}`,
  };
}

/**
 * Returns customized guidance banner text for the active tracking mode.
 */
export function getModeBanner(user, prediction = null) {
  const mode = user.mode || 'tracking';

  switch (mode) {
    case 'conceive':
      if (prediction && prediction.fertileRange) {
        return (
          `✨ <b>Conceive Mode:</b> Your estimated fertile window is <b>${formatDisplayDate(
            prediction.fertileRange.start
          )} – ${formatDisplayDate(prediction.fertileRange.end)}</b>.\n` +
          `Track cervical fluid consistency (egg-white fluid indicates peak fertility).`
        );
      }
      return '✨ <b>Conceive Mode Active:</b> Log your periods and cervical fluid to map your fertile days.';

    case 'avoid':
      return (
        `🛡️ <b>Avoid Pregnancy Mode:</b> Calendar cycle calculations are mathematical estimates only.\n` +
        `<i>${DISCLAIMER_SHORT}</i>`
      );

    case 'contraception': {
      const typeLabel = CONTRACEPTION_TYPES[user.contraceptionType] || 'Hormonal Contraception';
      return (
        `💊 <b>Contraception Mode (${typeLabel}):</b> Standard ovulation predictions are paused while on contraception.\n` +
        `Track your scheduled withdrawal bleeds and daily symptoms here.`
      );
    }

    case 'perimenopause':
      return (
        `🌿 <b>Perimenopause Mode:</b> Cycle variability is completely natural during this phase.\n` +
        `Irregular cycle warnings are softened, and symptom tracking includes hot flashes and sleep patterns.`
      );

    case 'postpartum':
      return (
        `🍼 <b>Postpartum Mode:</b> Cycle predictions are paused while your body recovers and adapts.\n` +
        `Use /period_start whenever your first natural period returns.`
      );

    default:
      return null;
  }
}
