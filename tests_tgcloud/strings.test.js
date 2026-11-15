import test from 'node:test';
import assert from 'node:assert/strict';

import { MESSAGES, DISCLAIMER_SHORT, escapeHtml } from '../tgcloud/lib/strings.js';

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
});
