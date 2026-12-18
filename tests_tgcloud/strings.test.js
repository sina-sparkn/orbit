import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_LANG,
  resolveLang,
  t,
  COPY,
  MESSAGES,
  DISCLAIMER_SHORT,
  DISCLAIMER_SHORT_FA,
  getDisclaimer,
  getEstimatesFooter,
  escapeHtml,
} from '../tgcloud/lib/strings.js';

const EMOJI_RE = /[\p{Extended_Pictographic}\u2600-\u27BF]/u;

test('Strings — HTML escaping properly sanitizes special characters', () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(''), '');
  assert.equal(escapeHtml('Hello & goodbye'), 'Hello &amp; goodbye');
  assert.equal(escapeHtml('<script>alert("xss")</script>'), '&lt;script&gt;alert("xss")&lt;/script&gt;');
  assert.equal(escapeHtml('User <b>Name</b>'), 'User &lt;b&gt;Name&lt;/b&gt;');
});

test('Strings — Critical message keys exist and are non-empty strings', () => {
  const requiredKeys = [
    'onboarding_welcome',
    'onboarding_privacy',
    'onboarding_consent_declined',
    'consent_declined', // Regression check for Item 4
    'onboarding_age_band_prompt',
    'onboarding_timezone_select_city',
    'onboarding_timezone_type_prompt',
    'onboarding_period_prompt',
    'onboarding_cycle_length_prompt',
    'onboarding_reminders_prompt',
    'privacy_policy',
    'delete_confirm',
    'delete_done',
    'delete_cancelled',
    'history_empty',
    'settings_menu',
    'error_generic',
  ];

  for (const k of requiredKeys) {
    assert(typeof MESSAGES[k] === 'string' && MESSAGES[k].length > 0, `MESSAGES.${k} must exist and be non-empty`);
  }

  assert(DISCLAIMER_SHORT.includes('Estimate only'), 'Short disclaimer must contain estimate disclaimer');
  assert(EMOJI_RE.test(DISCLAIMER_SHORT) && EMOJI_RE.test(DISCLAIMER_SHORT_FA));
  assert(EMOJI_RE.test(getDisclaimer('en')) && EMOJI_RE.test(getDisclaimer('fa')));
  assert(EMOJI_RE.test(getEstimatesFooter('en')) && EMOJI_RE.test(getEstimatesFooter('fa')));

  // Every bilingual template in COPY.en and COPY.fa contains an emoji
  for (const lang of ['en', 'fa']) {
    const catalog = COPY[lang];
    for (const key of Object.keys(catalog)) {
      const val = typeof catalog[key] === 'function'
        ? (key === 'clueReminderPrompt' ? catalog[key](2, '12:00', true) : catalog[key]('Nov 15'))
        : catalog[key];
      assert(typeof val === 'string' && val.length > 0, `COPY.${lang}.${key} must be non-empty`);
      assert(EMOJI_RE.test(val), `COPY.${lang}.${key} must contain an emoji: ${val}`);
    }
  }
});

test('Strings — Default language is Persian (fa) with explicit English opt-in', () => {
  assert.equal(DEFAULT_LANG, 'fa');
  assert.equal(resolveLang(), 'fa');
  assert.equal(resolveLang({}), 'fa');
  assert.equal(resolveLang({ lang: 'en' }), 'en');
  assert.equal(t(), COPY.fa);
  assert.equal(t('en'), COPY.en);
  assert.equal(getDisclaimer(), DISCLAIMER_SHORT_FA);
  assert(getEstimatesFooter().includes('تخمینی'));
});

test('Strings — Persian (fa) copy maintains informal register (no formal verb endings)', () => {
  // Explicit allow-list (empty by default; add only intentional exceptions with justification)
  const ALLOW_LIST = new Set([]);
  const FORMAL_FA_RE =
    /(?<![\u0627-\u06CC])(کنید|بفرمایید|می‌توانید|نمی‌توانید|لطفاً|لطفا|نمایید|دارید|ندارید|می‌کنید|نمی‌کنید|بزنید|بفرستید|بنویسید|بدهید|بگیرید|ببینید|بمانید|بروید|بنوشید|بگویید|بخوانید|بگذارید|بردارید|بپرسید|برگردید|باشید|شوید|آیید|بیایید|خواهید|بخواهید|خواستید|داشتید|بودید|کردید|رفتید|آمدید|هستید|مایلید|کرده‌اید|داده‌اید|رفته‌اید|آمده‌اید|شده‌اید|خوش آمدید)(?![\u0627-\u06CC])/;

  // 1. Check all evaluated COPY.fa strings
  for (const key of Object.keys(COPY.fa)) {
    if (ALLOW_LIST.has(`COPY.fa.${key}`)) continue;
    const val = typeof COPY.fa[key] === 'function'
      ? (key === 'clueReminderPrompt' ? COPY.fa[key](2, '12:00', true) : COPY.fa[key]('Nov 15'))
      : COPY.fa[key];
    const match = val.match(FORMAL_FA_RE);
    assert.equal(
      match,
      null,
      `COPY.fa.${key} contains formal Persian "${match?.[1]}"; use informal register instead.`,
    );
  }

  // 2. Scan all tgcloud/ source files for stray formal endings in inline fa copy
  const walk = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(p));
      else if (entry.name.endsWith('.js')) out.push(p);
    }
    return out;
  };
  for (const file of walk(path.resolve('tgcloud'))) {
    const rel = path.relative(process.cwd(), file);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, idx) => {
      if (/^\s*\/\//.test(line)) return;
      if (ALLOW_LIST.has(`${rel}:${idx + 1}`)) return;
      const match = line.match(FORMAL_FA_RE);
      assert.equal(
        match,
        null,
        `${rel}:${idx + 1} contains formal Persian "${match?.[1]}"; use informal register instead.`,
      );
    });
  }
});
