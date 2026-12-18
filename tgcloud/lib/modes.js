// tgcloud/lib/modes.js — Bilingual (en/fa) tracking modes, pregnancy calculations, and life stage customization.

import {
  parseISODate,
  formatISODate,
  addDays,
  diffDays,
  formatDisplayDate,
  isHormonalContraceptionActive,
} from './cycle.js';
import { DISCLAIMER_SHORT, getDisclaimer, formatLocalizedDate, toPersianDigits } from './i18n.js';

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

export const TRACKING_MODES_FA = {
  tracking: {
    title: 'ردیابی طبیعی چرخه',
    shortLabel: 'ردیابی چرخه',
    description: 'ثبت ریتم طبیعی قاعدگی، تاریخ شروع و پایان و علائم روزانه با پیش‌بینی آرام و بازه‌ای.',
  },
  conceive: {
    title: 'اقدام برای بارداری',
    shortLabel: 'اقدام بارداری',
    description: 'تمرکز بر روزهای اوج باروری، تغییرات ترشحات دهانه رحم و بازه تخمینی تخمک‌گذاری.',
  },
  pregnancy: {
    title: 'حالت بارداری',
    shortLabel: 'بارداری',
    description: 'محاسبه سن بارداری، سه‌ماهه و شمارش معکوس تا زایمان با توقف پیش‌بینی قاعدگی.',
  },
  postpartum: {
    title: 'پس از زایمان و بهبودی',
    shortLabel: 'پس از زایمان',
    description: 'پیگیری روند بهبودی بدن و ثبت زمان بازگشت اولین پریود طبیعی.',
  },
  perimenopause: {
    title: 'پیش‌یائسگی',
    shortLabel: 'پیش‌یائسگی',
    description: 'ردیابی ملایم برای چرخه‌های متغیر، گرگرفتگی، تغییرات خواب و نوسانات هورمونی.',
  },
  contraception: {
    title: 'روش‌های پیشگیری هورمونی / IUD',
    shortLabel: 'پیشگیری دارویی',
    description: 'ثبت خونریزی‌های دوره‌ای، لکه‌بینی و علائم هنگام مصرف قرص، IUD، پچ یا حلقه.',
  },
};

export function getTrackingModeMeta(modeId = 'tracking', lang = 'fa') {
  const base = TRACKING_MODES[modeId] || TRACKING_MODES.tracking;
  if (lang === 'fa' && TRACKING_MODES_FA[base.id]) {
    return { ...base, ...TRACKING_MODES_FA[base.id] };
  }
  return base;
}

export const CONTRACEPTION_TYPES = {
  none: 'None',
  combined_pill: 'Combined Oral Contraceptive (The Pill)',
  progestin_pill: 'Progestin-Only Pill (Mini-Pill)',
  hormonal_iud: 'Hormonal IUD (Mirena, Kyleena, etc.)',
  copper_iud: 'Copper IUD (Non-hormonal)',
  implant: 'Contraceptive Implant (Nexplanon)',
  patch: 'Contraceptive Patch',
  ring: 'Vaginal Ring (NuvaRing)',
  injection: 'Shot (Depo-Provera)',
  condoms: 'Condoms',
  fam: 'Fertility Awareness Method',
  other: 'Other',
};

export const CONTRACEPTION_TYPES_FA = {
  none: 'بدون روش پیشگیری',
  combined_pill: 'قرص ترکیبی ضدبارداری',
  progestin_pill: 'قرص پروژستینی (مینی‌پیل)',
  hormonal_iud: 'آی‌یودی هورمونی (میرنا و ...)',
  copper_iud: 'آی‌یودی مسی (غیرهورمونی)',
  implant: 'ایمپلنت ضدبارداری',
  patch: 'چسب ضدبارداری',
  ring: 'حلقه واژینال',
  injection: 'آمپول ضدبارداری',
  condoms: 'کاندوم',
  fam: 'روش آگاهی از باروری',
  other: 'سایر روش‌ها',
};

export const CLUE_BIRTH_CONTROL_METHODS = [
  { id: 'none', hormonal: false },
  { id: 'combined_pill', hormonal: true },
  { id: 'progestin_pill', hormonal: true },
  { id: 'injection', hormonal: true },
  { id: 'patch', hormonal: true },
  { id: 'ring', hormonal: true },
  { id: 'implant', hormonal: true },
  { id: 'copper_iud', hormonal: false },
  { id: 'hormonal_iud', hormonal: true },
  { id: 'condoms', hormonal: false },
  { id: 'fam', hormonal: false },
  { id: 'other', hormonal: false },
];

export const CONTRACEPTION_DESCRIPTIONS = {
  en: {
    none: 'No birth control method selected.',
    combined_pill: 'Contains estrogen and progestin; pauses natural ovulation predictions.',
    progestin_pill: 'Contains progestin only (minipill).',
    injection: 'Progestin injection given periodically.',
    patch: 'Skin patch releasing estrogen and progestin.',
    ring: 'Vaginal ring releasing estrogen and progestin.',
    implant: 'Thin upper-arm rod releasing progestin.',
    copper_iud: 'Hormone-free IUD; keeps natural cycle & ovulation tracking.',
    hormonal_iud: 'Local progestin IUD; suppresses standard ovulation predictions.',
    condoms: 'Barrier method; keeps natural cycle tracking active.',
    fam: 'Informational fertile window tracking only (never rely on app estimates for contraception).',
    other: 'Barrier, sponge, spermicide, diaphragm, or other method.',
  },
  fa: {
    none: 'از هیچ روش پیشگیری استفاده نمی‌کنم.',
    combined_pill: 'دارای استروژن و پروژستین؛ پیش‌بینی تخمک‌گذاری متوقف می‌شود.',
    progestin_pill: 'فقط دارای پروژستین (مینی‌پیل).',
    injection: 'تزریق دوره‌ای هورمون پروژستین.',
    patch: 'چسب پوستی حاوی استروژن و پروژستین.',
    ring: 'حلقه واژینال حاوی استروژن و پروژستین.',
    implant: 'کپسول کاشتنی بازو حاوی پروژستین.',
    copper_iud: 'آی‌یودی غیرهورمونی؛ ردیابی طبیعی چرخه ادامه می‌یابد.',
    hormonal_iud: 'آی‌یودی هورمونی؛ پیش‌بینی استاندارد تخمک‌گذاری متوقف می‌شود.',
    condoms: 'روش سدی؛ ردیابی طبیعی چرخه فعال می‌ماند.',
    fam: 'فقط نمایش بازه باروری (تخمین‌های برنامه هرگز جایگزین روش پیشگیری مطمئن نیستند).',
    other: 'سایر روش‌ها مثل دیافراگم، اسفنج یا ژل.',
  },
};

export function isHormonalContraceptionMethod(type) {
  const entry = CLUE_BIRTH_CONTROL_METHODS.find((m) => m.id === type);
  return entry ? entry.hormonal : false;
}

export { isHormonalContraceptionActive };

export function getContraceptionLabel(type, lang = 'fa') {
  if (lang === 'fa') return CONTRACEPTION_TYPES_FA[type] || 'روش پیشگیری';
  return CONTRACEPTION_TYPES[type] || 'Hormonal Contraception';
}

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
  let trimesterNameFa = 'سه‌ماهه اول';
  if (weeks >= 27) {
    trimester = 3;
    trimesterName = '3rd Trimester';
    trimesterNameFa = 'سه‌ماهه سوم';
  } else if (weeks >= 13) {
    trimester = 2;
    trimesterName = '2nd Trimester';
    trimesterNameFa = 'سه‌ماهه دوم';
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
    trimesterNameFa,
    formattedAge: `${weeks} week${weeks === 1 ? '' : 's'}, ${days} day${days === 1 ? '' : 's'}`,
    formattedAgeFa: `${toPersianDigits(weeks)} هفته و ${toPersianDigits(days)} روز`,
  };
}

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
    formattedAgeFa: `${toPersianDigits(weeks)} هفته و ${toPersianDigits(days)} روز`,
  };
}

export function getModeBanner(user, prediction = null) {
  const lang = user?.lang === 'en' ? 'en' : 'fa';
  const mode = user?.mode || 'tracking';

  if (lang === 'fa') {
    switch (mode) {
      case 'conceive':
        if (prediction && prediction.fertileRange) {
          return (
            `✨ <b>حالت اقدام به بارداری:</b> پنجره باروری تخمینی شما از <b>${formatLocalizedDate(
              prediction.fertileRange.start,
              'fa',
            )} تا ${formatLocalizedDate(prediction.fertileRange.end, 'fa')}</b> است.\n` +
            `ترشحات دهانه رحم را ثبت کنید (ترشحات سفیده تخم‌مرغی نشانه اوج باروری است).`
          );
        }
        return '✨ <b>حالت اقدام به بارداری فعال است:</b> تاریخ پریودها و ترشحات را ثبت کنید تا روزهای بارور مشخص شود.';

      case 'contraception': {
        const typeLabel = getContraceptionLabel(user.contraceptionType, 'fa');
        return (
          `💊 <b>حالت پیشگیری (${typeLabel}):</b> پیش‌بینی تخمک‌گذاری در این حالت متوقف است.\n` +
          `خونریزی‌های دوره‌ای و علائم روزانه خود را اینجا ثبت کنید.`
        );
      }

      case 'perimenopause':
        return (
          `🌿 <b>حالت پیش‌یائسگی:</b> تغییر و نامنظمی طول چرخه در این دوران کاملاً طبیعی است.\n` +
          `هشدارهای نامنظمی ملایم‌تر شده‌اند و علائم مرتبط مثل گرگرفتگی را می‌توانید ثبت کنید.`
        );

      case 'postpartum':
        return (
          `🍼 <b>حالت پس از زایمان:</b> پیش‌بینی چرخه تا زمان بهبودی بدن متوقف است.\n` +
          `هر زمان اولین پریود طبیعی شروع شد آن را ثبت کنید.`
        );

      default:
        return null;
    }
  }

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
