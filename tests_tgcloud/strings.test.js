import test from 'node:test';
import assert from 'node:assert/strict';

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
