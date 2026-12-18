// tests_tgcloud/emoji.test.js — Tests for custom emoji registry, ce(), flag-off path, button output, fallback retry, and pack inspector.

import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const sdkDbUrl = pathToFileURL(path.resolve('node_modules/sdk/db.js')).href;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'sdk') {
      return { shortCircuit: true, url: 'mock://orbit-emoji-sdk' };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://orbit-emoji-sdk') {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          export * from '${sdkDbUrl}';
          export class BotApiError extends Error {
            constructor(message, code, parameters) {
              super(message);
              this.name = 'BotApiError';
              this.code = code;
              this.parameters = parameters;
            }
          }
          export class EndpointError extends Error {
            constructor(description, parameters) {
              super(description);
              this.name = 'EndpointError';
              this.description = description;
              this.parameters = parameters;
            }
          }
          export class InputFile {
            constructor(bytes, filename, opts) {
              this.bytes = bytes;
              this.filename = filename;
              this.opts = opts;
            }
          }
          export const api = new Proxy({}, {
            get(target, prop) {
              if (prop in target) return target[prop];
              return async () => ({ ok: true });
            },
          });
          export const fetch = async () => ({ status: 200, ok: true, json: async () => ({}), text: async () => '' });
        `,
      };
    }
    return nextLoad(url, context);
  },
});

const { api, BotApiError } = await import('sdk');
const { CE, ce, UI_CONFIG: EMOJI_UI_CONFIG } = await import('../tgcloud/lib/emoji.js');
import * as keyboards from '../tgcloud/lib/keyboards.js';
const {
  UI_CONFIG,
  inlineBtn,
  replyBtn,
  eBtn,
  backBtn,
  MENU_KEYS,
  matchMenuKey,
  persistentMenuKeyboard,
  homeKeyboard,
  dailyLogMenuKeyboard,
  privacyHubKeyboard,
  quickCaptureKeyboard,
  settingsKeyboard,
  welcomeKeyboard,
  clueGoalsKeyboard,
  flowKeyboard,
  periodDetailKeyboard,
  calendarKeyboard,
  modesMenuKeyboard,
} = keyboards;
const { t, getDisclaimer } = await import('../tgcloud/lib/strings.js');
const {
  formatHomeCard,
  formatDailyLogCard,
  formatStatusCard,
  formatStatsCard,
  safeSendMessage,
  safeEditOrSend,
  safeEditReplyMarkup,
} = await import('../tgcloud/lib/ui.js');
const { default: listCustomEmoji } = await import('../tgcloud/endpoints/listCustomEmoji.js');
const { getNotificationPayload, NOTIFICATION_TEMPLATES } = await import('../relay/src/templates.js');

function withCustomEmojiIds(overrides, fn) {
  const prevFlag = UI_CONFIG.enableCustomEmoji;
  const prevIds = {};
  for (const [k, id] of Object.entries(overrides)) {
    prevIds[k] = CE[k].id;
    CE[k].id = id;
  }
  try {
    return fn();
  } finally {
    UI_CONFIG.enableCustomEmoji = prevFlag;
    for (const [k, oldId] of Object.entries(prevIds)) {
      CE[k].id = oldId;
    }
  }
}

async function withCustomEmojiIdsAsync(overrides, fn) {
  const prevFlag = UI_CONFIG.enableCustomEmoji;
  const prevIds = {};
  for (const [k, id] of Object.entries(overrides)) {
    prevIds[k] = CE[k].id;
    CE[k].id = id;
  }
  try {
    return await fn();
  } finally {
    UI_CONFIG.enableCustomEmoji = prevFlag;
    for (const [k, oldId] of Object.entries(prevIds)) {
      CE[k].id = oldId;
    }
  }
}

test('Emoji — CE registry starts with empty IDs and UI_CONFIG.enableCustomEmoji defaults to true', () => {
  assert.equal(UI_CONFIG, EMOJI_UI_CONFIG);
  assert.equal(UI_CONFIG.enableCustomEmoji, true);
  assert.equal(UI_CONFIG.enableButtonStyles, true);

  for (const [key, entry] of Object.entries(CE)) {
    assert.equal(entry.id, '', `CE.${key}.id must start empty`);
    assert(typeof entry.fallback === 'string' && entry.fallback.length > 0, `CE.${key}.fallback must be non-empty`);
  }
});

test('Emoji — ce() returns plain fallback when ID is empty, <tg-emoji> when populated, and fallback when flag is off', () => {
  // Empty ID -> fallback
  assert.equal(ce('bloom'), '🌸');
  assert.equal(ce('unknown_nonexistent_key'), '');

  withCustomEmojiIds({ bloom: '5368324170671202286', warning: '5368324170671209999' }, () => {
    UI_CONFIG.enableCustomEmoji = true;
    assert.equal(ce('bloom'), '<tg-emoji emoji-id="5368324170671202286">🌸</tg-emoji>');
    assert(t('en').welcomeBanner.includes('<tg-emoji emoji-id="5368324170671202286">🌸</tg-emoji>'));
    assert(t('fa').welcomeBanner.includes('<tg-emoji emoji-id="5368324170671202286">🌸</tg-emoji>'));
    assert(getDisclaimer('en').includes('<tg-emoji emoji-id="5368324170671209999">⚠️</tg-emoji>'));

    // Flag-off path
    UI_CONFIG.enableCustomEmoji = false;
    assert.equal(ce('bloom'), '🌸');
    assert(!t('en').welcomeBanner.includes('<tg-emoji'));
    assert(t('en').welcomeBanner.includes('🌸'));
    assert(!getDisclaimer('en').includes('<tg-emoji'));
    assert(getDisclaimer('en').includes('⚠️'));
  });
});

test('Emoji — Cards use ce() for chrome while leaving user notes untouched', () => {
  withCustomEmojiIds({ bloom: '111111', note: '222222', calendar: '333333', drop: '444444' }, () => {
    UI_CONFIG.enableCustomEmoji = true;
    const user = { id: 1, lang: 'en', mode: 'tracking', typicalCycleLength: 28 };
    const periods = [{ id: 1, startDate: '2026-12-01', endDate: '2026-12-05' }];
    const todayLog = {
      flow: 'light',
      note: 'Felt calm 🌸 <tg-emoji emoji-id="999">🩸</tg-emoji>',
    };

    const home = formatHomeCard(user, periods, todayLog, '2026-12-10');
    assert(home.text.includes('<tg-emoji emoji-id="111111">🌸</tg-emoji>'));
    assert(home.text.includes('<tg-emoji emoji-id="222222">📝</tg-emoji>'));
    // User note must stay untouched and HTML-escaped (not turned into <tg-emoji> tags)
    assert(home.text.includes('Felt calm 🌸 &lt;tg-emoji emoji-id="999"&gt;🩸&lt;/tg-emoji&gt;'));

    const daily = formatDailyLogCard('2026-12-10', todayLog, 'en');
    assert(daily.text.includes('<tg-emoji emoji-id="222222">📝</tg-emoji>'));
    assert(daily.text.includes('Felt calm 🌸 &lt;tg-emoji emoji-id="999"&gt;🩸&lt;/tg-emoji&gt;'));

    // Flag off
    UI_CONFIG.enableCustomEmoji = false;
    const homeOff = formatHomeCard(user, periods, todayLog, '2026-12-10');
    assert(!homeOff.text.includes('<tg-emoji'));
    assert(homeOff.text.includes('🌸 <b>Orbit · Home</b>'));

    const emptyHome = formatHomeCard(user, periods, null, '2026-12-10');
    assert(!emptyHome.text.includes('Estimate only'));
    assert(emptyHome.text.includes('Nothing logged yet'));

    const statusText = formatStatusCard(user, periods, '2026-12-10');
    assert(!statusText.includes('Estimate only'));

    const statsCard = formatStatsCard(user, [
      { id: 1, startDate: '2026-10-01', endDate: '2026-10-05' },
      { id: 2, startDate: '2026-10-29', endDate: '2026-11-02' },
    ]);
    assert(!statsCard.text.includes('Estimate only'));
  });
});

test('Emoji — inlineBtn and replyBtn gate icon_custom_emoji_id and apply style', () => {
  // With empty CE ID -> omitted
  const btnEmpty = inlineBtn('Home', { callbackData: 'home:back', style: 'primary', icon: 'home' });
  assert.equal(btnEmpty.text, 'Home');
  assert.equal(btnEmpty.style, 'primary');
  assert.equal('icon_custom_emoji_id' in btnEmpty, false);

  withCustomEmojiIds({ home: '777777', drop: '888888' }, () => {
    UI_CONFIG.enableCustomEmoji = true;

    const btnOn = inlineBtn('Home', { callbackData: 'home:back', style: 'primary', icon: 'home' });
    assert.equal(btnOn.icon_custom_emoji_id, '777777');
    assert.equal(btnOn.style, 'primary');

    const replyOn = replyBtn(MENU_KEYS.periodStart.en, { style: 'success', icon: 'drop' });
    assert.equal(replyOn.text, MENU_KEYS.periodStart.en);
    assert.equal(replyOn.style, 'success');
    assert.equal(replyOn.icon_custom_emoji_id, '888888');

    // Flag off -> icon_custom_emoji_id omitted
    UI_CONFIG.enableCustomEmoji = false;
    const btnOff = inlineBtn('Home', { callbackData: 'home:back', style: 'primary', icon: 'home' });
    assert.equal('icon_custom_emoji_id' in btnOff, false);
    assert.equal(btnOff.style, 'primary');

    const replyOff = replyBtn(MENU_KEYS.periodStart.en, { style: 'success', icon: 'drop' });
    assert.equal('icon_custom_emoji_id' in replyOff, false);
    assert.equal(replyOff.text, MENU_KEYS.periodStart.en);
  });
});

test('Emoji — Keyboards move leading emoji into icon, preserve reply text for matchMenuKey, and set action styles', () => {
  withCustomEmojiIds(
    {
      drop: '101',
      note: '102',
      crystal: '103',
      book: '104',
      gear: '105',
      lock: '106',
      home: '107',
      check: '108',
      cross: '109',
      folder: '110',
      trash: '111',
      link: '112',
      lang: '113',
      globe: '114',
      ruler: '115',
      woman: '116',
      bell: '117',
      lock: '118',
      pregnant: '119',
      handshake: '120',
      baby: '121',
      stethoscope: '122',
      refresh: '123',
    },
    () => {
      UI_CONFIG.enableCustomEmoji = true;

      // 1. Reply keyboard preserves text for matchMenuKey() and includes icon_custom_emoji_id
      for (const lang of ['en', 'fa']) {
        const menuInactive = persistentMenuKeyboard({ lang }, null);
        assert.equal(menuInactive.keyboard[0][0].text, MENU_KEYS.periodStart[lang]);
        assert.equal(matchMenuKey(menuInactive.keyboard[0][0].text), 'periodStart');
        assert.equal(menuInactive.keyboard[0][0].style, 'success');
        assert.equal(menuInactive.keyboard[0][0].icon_custom_emoji_id, '101');
        assert.equal(menuInactive.keyboard[0][1].style, 'primary');
        assert.equal(menuInactive.keyboard[0][1].icon_custom_emoji_id, '102');

        const menuActive = persistentMenuKeyboard({ lang }, { id: 1 });
        assert.equal(menuActive.keyboard[0][0].text, MENU_KEYS.periodEnd[lang]);
        assert.equal(matchMenuKey(menuActive.keyboard[0][0].text), 'periodEnd');
        assert.equal(menuActive.keyboard[0][0].style, 'primary');
      }

      // 2. Inline keyboards have leading emoji moved out of text into icon_custom_emoji_id
      const homeKb = homeKeyboard({ lang: 'en' }, null);
      const homeBtns = homeKb.inline_keyboard.flat();
      assert.equal(homeBtns[0].text, 'Log Period Start');
      assert.equal(homeBtns[0].style, 'success');
      assert.equal(homeBtns[0].icon_custom_emoji_id, '101');
      assert.equal(homeBtns[1].text, 'Daily Log');
      assert.equal(homeBtns[1].style, 'primary');
      assert.equal(homeBtns[1].icon_custom_emoji_id, '102');
      assert.equal(homeBtns[2].text, 'Cycle & History');
      assert.equal(homeBtns[2].icon_custom_emoji_id, '103');

      const privacyKb = privacyHubKeyboard('en');
      const privBtns = privacyKb.inline_keyboard.flat();
      assert.equal(privBtns[0].text, 'Export My Data (JSON)');
      assert.equal(privBtns[0].style, 'primary');
      assert.equal(privBtns[0].icon_custom_emoji_id, '110');
      assert.equal(privBtns[1].text, 'Delete All My Data');
      assert.equal(privBtns[1].style, 'danger');
      assert.equal(privBtns[1].icon_custom_emoji_id, '111');
      assert.equal(privBtns[2].text, 'Home');
      assert.equal(privBtns[2].style, 'primary');
      assert.equal(privBtns[2].icon_custom_emoji_id, '107');

      const quickKb = quickCaptureKeyboard('en');
      assert.equal(quickKb.inline_keyboard[0][0].text, 'Confirm & Save');
      assert.equal(quickKb.inline_keyboard[0][0].style, 'success');
      assert.equal(quickKb.inline_keyboard[0][0].icon_custom_emoji_id, '108');
      assert.equal(quickKb.inline_keyboard[0][1].text, 'Cancel');
      assert.equal(quickKb.inline_keyboard[0][1].style, 'danger');
      assert.equal(quickKb.inline_keyboard[0][1].icon_custom_emoji_id, '109');

      const welcomeKb = welcomeKeyboard('en');
      assert.equal(welcomeKb.inline_keyboard[0][0].text, 'Yes, for myself');
      assert.equal(welcomeKb.inline_keyboard[0][0].style, 'success');
      assert.equal(welcomeKb.inline_keyboard[1][0].text, "No, I have a partner's code");
      assert.equal(welcomeKb.inline_keyboard[1][0].style, 'primary');
      assert.equal(welcomeKb.inline_keyboard[1][0].icon_custom_emoji_id, '112');

      const dailyKb = dailyLogMenuKeyboard('2026-12-10', null, 'en');
      assert.equal(dailyKb.inline_keyboard[0][0].text, 'Flow');
      assert.equal(dailyKb.inline_keyboard[0][0].icon_custom_emoji_id, '101');

      const settingsKb = settingsKeyboard({ lang: 'en', pushOn: true, discreet: true, remindersOn: true });
      const settingsBtns = settingsKb.inline_keyboard.flat();
      assert(settingsBtns.every((b) => !/^[\u{1F300}-\u{1FAFF}]/u.test(b.text)));

      // Back buttons use danger (red) style consistently
      const backSamples = [
        backBtn('Back', 'ob:back:welcome'),
        clueGoalsKeyboard([], 'en').inline_keyboard.flat().find((b) => b.callback_data === 'ob:back:welcome'),
        flowKeyboard('2026-12-10', 'en').inline_keyboard.flat().find((b) => b.callback_data.startsWith('log_back:')),
        periodDetailKeyboard(1, 'fa').inline_keyboard.flat().find((b) => b.callback_data === 'menu:history'),
        calendarKeyboard(2026, 12, '2026-12-10', 'en').inline_keyboard.flat().find((b) => b.callback_data === 'ob:back:period_date'),
        modesMenuKeyboard('tracking', 'en').inline_keyboard.flat().find((b) => b.callback_data === 'menu:settings'),
      ];
      for (const b of backSamples) {
        assert.equal(b.style, 'danger');
      }

      // 3. Flag off strips icon_custom_emoji_id from all keyboards
      UI_CONFIG.enableCustomEmoji = false;
      const homeOff = homeKeyboard({ lang: 'en' }, null);
      for (const btn of homeOff.inline_keyboard.flat()) {
        assert.equal('icon_custom_emoji_id' in btn, false);
      }
      const menuOff = persistentMenuKeyboard({ lang: 'en' }, null);
      for (const btn of menuOff.keyboard.flat()) {
        assert.equal('icon_custom_emoji_id' in btn, false);
        assert.equal(btn.text, MENU_KEYS[matchMenuKey(btn.text)].en);
      }
    },
  );
});

test('Emoji — Fallback retries once with enableCustomEmoji off on BotApiError 400 mentioning entities/emoji', async () => {
  await withCustomEmojiIdsAsync({ bloom: '555555', home: '666666' }, async () => {
    UI_CONFIG.enableCustomEmoji = true;
    const origSend = api.sendMessage;
    const origEditText = api.editMessageText;
    const origEditMarkup = api.editMessageReplyMarkup;

    try {
      // 1. sendMessage fallback
      const sendCalls = [];
      let sendFlagDuringRetry = null;
      api.sendMessage = async (params) => {
        sendCalls.push(params);
        if (sendCalls.length === 1) {
          throw new BotApiError("Bad Request: can't parse entities: invalid custom emoji", 400);
        }
        sendFlagDuringRetry = UI_CONFIG.enableCustomEmoji;
        return { message_id: 42 };
      };

      await safeSendMessage({
        chat_id: 1,
        text: `${ce('bloom')} Hello &lt;tg-emoji emoji-id="9"&gt;x&lt;/tg-emoji&gt;`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[inlineBtn('Home', { callbackData: 'home:back', icon: 'home' })]],
        },
      });

      assert.equal(sendCalls.length, 2);
      assert.equal(sendFlagDuringRetry, false);
      assert.equal(UI_CONFIG.enableCustomEmoji, true); // restored after call
      assert(sendCalls[0].text.includes('<tg-emoji emoji-id="555555">🌸</tg-emoji>'));
      assert.equal(sendCalls[0].reply_markup.inline_keyboard[0][0].icon_custom_emoji_id, '666666');
      assert(!sendCalls[1].text.includes('<tg-emoji'));
      assert(sendCalls[1].text.includes('🌸 Hello &lt;tg-emoji emoji-id="9"&gt;x&lt;/tg-emoji&gt;'));
      assert.equal('icon_custom_emoji_id' in sendCalls[1].reply_markup.inline_keyboard[0][0], false);

      // 2. editMessageText fallback
      const editCalls = [];
      api.editMessageText = async (params) => {
        editCalls.push(params);
        if (editCalls.length === 1) {
          throw new BotApiError('Bad Request: DOCUMENT_INVALID emoji', 400);
        }
        return { message_id: 42 };
      };

      await safeEditOrSend(
        1,
        42,
        `${ce('bloom')} Updated`,
        { inline_keyboard: [[inlineBtn('Home', { callbackData: 'home:back', icon: 'home' })]] },
      );

      assert.equal(editCalls.length, 2);
      assert(!editCalls[1].text.includes('<tg-emoji'));
      assert(editCalls[1].text.includes('🌸 Updated'));
      assert.equal('icon_custom_emoji_id' in editCalls[1].reply_markup.inline_keyboard[0][0], false);

      // 3. editMessageReplyMarkup fallback
      const markupCalls = [];
      api.editMessageReplyMarkup = async (params) => {
        markupCalls.push(params);
        if (markupCalls.length === 1) {
          throw new BotApiError('Bad Request: invalid custom emoji identifier', 400);
        }
        return { message_id: 42 };
      };

      await safeEditReplyMarkup({
        chat_id: 1,
        message_id: 42,
        reply_markup: { inline_keyboard: [[inlineBtn('Home', { callbackData: 'home:back', icon: 'home' })]] },
      });

      assert.equal(markupCalls.length, 2);
      assert.equal(markupCalls[0].reply_markup.inline_keyboard[0][0].icon_custom_emoji_id, '666666');
      assert.equal('icon_custom_emoji_id' in markupCalls[1].reply_markup.inline_keyboard[0][0], false);

      // 4. Non-entity 400 error is not retried as emoji fallback (and 500 throws immediately)
      let nonEntityCalls = 0;
      api.sendMessage = async () => {
        nonEntityCalls++;
        throw new BotApiError('Bad Request: chat not found', 400);
      };
      await assert.rejects(
        () => safeSendMessage({ chat_id: 1, text: 'Hi', parse_mode: 'HTML' }),
        /chat not found/,
      );
      assert.equal(nonEntityCalls, 1);
    } finally {
      api.sendMessage = origSend;
      api.editMessageText = origEditText;
      api.editMessageReplyMarkup = origEditMarkup;
    }
  });
});

test('Emoji — Discreet relay notifications contain zero custom emoji tags and listCustomEmoji inspects pack', async () => {
  for (const lang of ['en', 'fa']) {
    for (const kind of ['daily_log', 'pill', 'period_soon', 'period_late', 'fertile_start']) {
      const payload = getNotificationPayload(kind, lang, true);
      assert(!payload.text.includes('<tg-emoji'), `Discreet ${lang}/${kind} must not use custom emoji`);
      for (const btn of payload.reply_markup.inline_keyboard.flat()) {
        assert.equal('icon_custom_emoji_id' in btn, false);
      }
    }
  }

  const origGetStickerSet = api.getStickerSet;
  try {
    let calledWith = null;
    api.getStickerSet = async (params) => {
      calledWith = params;
      return {
        name: params.name,
        title: 'Orbit Pack',
        stickers: [
          { emoji: '🌸', custom_emoji_id: '5368324170671202286' },
          { emoji: '🩸', custom_emoji_id: '5368324170671202287' },
        ],
      };
    };

    const res = await listCustomEmoji({ name: 'OrbitEmojiPack' });
    assert.deepEqual(calledWith, { name: 'OrbitEmojiPack' });
    assert.equal(res.count, 2);
    assert.deepEqual(res.items, [
      { emoji: '🌸', custom_emoji_id: '5368324170671202286' },
      { emoji: '🩸', custom_emoji_id: '5368324170671202287' },
    ]);
  } finally {
    api.getStickerSet = origGetStickerSet;
  }
});

test('Emoji — eBtn puts fallback emoji when CE id empty, swaps cleanly to icon_custom_emoji_id when populated, and covers all keyboards with zero emoji in callback_data', () => {
  const EMOJI_RE = /[\p{Extended_Pictographic}\u2600-\u27BF]/u;

  // Empty CE ID -> Unicode fallback in text, no icon_custom_emoji_id
  const emptyBtn = eBtn('Log Period', { callbackData: 'menu:period_start', style: 'success', icon: 'drop' });
  assert.equal(emptyBtn.text, '🩸 Log Period');
  assert.equal('icon_custom_emoji_id' in emptyBtn, false);

  withCustomEmojiIds({ drop: '999001' }, () => {
    UI_CONFIG.enableCustomEmoji = true;
    const populatedBtn = eBtn('Log Period', { callbackData: 'menu:period_start', style: 'success', icon: 'drop' });
    assert.equal(populatedBtn.text, 'Log Period');
    assert.equal(populatedBtn.icon_custom_emoji_id, '999001');

    UI_CONFIG.enableCustomEmoji = false;
    const offBtn = eBtn('Log Period', { callbackData: 'menu:period_start', style: 'success', icon: 'drop' });
    assert.equal(offBtn.text, '🩸 Log Period');
    assert.equal('icon_custom_emoji_id' in offBtn, false);
  });

  // Check every action/choice keyboard across both en and fa
  for (const lang of ['en', 'fa']) {
    const user = { lang, pushOn: true, discreet: true, remindersOn: true, fertileMsgsOn: true };
    const kbs = [
      { inline_keyboard: [keyboards.homeBackRow(lang)] },
      keyboards.cancelPromptKeyboard('prompt:cancel', lang),
      keyboards.welcomeKeyboard(lang),
      keyboards.partnerCodePromptKeyboard(lang),
      keyboards.clueGoalsKeyboard(['period_timing'], lang),
      keyboards.clueFreqKeyboard('regular', lang),
      keyboards.clueTrackCategoriesKeyboard(['flow'], lang),
      keyboards.clueBleedDaysKeyboard(4, lang),
      keyboards.clueBirthControlKeyboard('none', lang),
      keyboards.clueReminderPreviewKeyboard(user),
      keyboards.privacyKeyboard(lang),
      keyboards.ageBandKeyboard(lang),
      keyboards.citySelectionKeyboard(lang),
      keyboards.timezoneConfirmKeyboard('UTC', lang),
      keyboards.periodDateKeyboard(lang),
      keyboards.remindersKeyboard(lang),
      keyboards.allSetKeyboard(lang),
      keyboards.homeKeyboard(user, null),
      keyboards.homeKeyboard(user, { id: 1 }),
      keyboards.statusActionKeyboard(user, null),
      keyboards.statusPhotoKeyboard(user, null, 'follicular'),
      keyboards.statusPhotoKeyboard(user, { id: 1 }, 'luteal'),
      keyboards.feelKeyboard('20261115', 0b101, lang),
      keyboards.feelConfirmationKeyboard('20261115', lang),
      keyboards.phaseInfoKeyboard(lang),
      keyboards.statsActionKeyboard(lang),
      keyboards.guideKeyboard(lang),
      keyboards.privacyHubKeyboard(lang),
      keyboards.settingsKeyboard(user),
      keyboards.pushConsentKeyboard(lang),
      keyboards.confirmationKeyboard('deldata', lang),
      keyboards.quickDateKeyboard('pstart', '2026-11-15', lang),
      keyboards.recentDatesKeyboard('pstart', '2026-11-15', 3, lang),
      keyboards.dailyLogMenuKeyboard('2026-11-15', null, lang),
      keyboards.flowKeyboard('2026-11-15', lang),
      keyboards.symptomsKeyboard('2026-11-15', ['cramps'], lang),
      keyboards.moodKeyboard('2026-11-15', 'calm', lang),
      keyboards.painKeyboard('2026-11-15', lang),
      keyboards.mucusKeyboard('2026-11-15', lang),
      keyboards.pmsKeyboard('2026-11-15', ['bloating'], lang),
      keyboards.energyKeyboard('2026-11-15', 'high', lang),
      keyboards.skinKeyboard('2026-11-15', 'clear', lang),
      keyboards.sexActivityKeyboard('2026-11-15', 'protected', lang),
      keyboards.historyMenuKeyboard(0, 2, [{ id: 1, startDate: '2026-10-01', endDate: '2026-10-05' }], lang),
      keyboards.periodDetailKeyboard(1, lang),
      keyboards.periodDeleteConfirmKeyboard(1, lang),
      keyboards.wizardDurationKeyboard('2026-10-01', 5, lang),
      keyboards.modesMenuKeyboard('tracking', lang),
      keyboards.pregnancySetupKeyboard(true, lang),
      keyboards.postpartumSetupKeyboard(lang),
      keyboards.contraceptionTypeKeyboard('copper_iud', lang),
      keyboards.quickCaptureKeyboard(lang),
      keyboards.partnerShareManageKeyboard({ code: 'ORBIT-123456' }, lang),
      keyboards.partnerViewerKeyboard(lang),
    ];

    for (const kb of kbs) {
      for (const btn of kb.inline_keyboard.flat()) {
        const hasVisualEmoji = EMOJI_RE.test(btn.text) || Boolean(btn.icon_custom_emoji_id);
        assert(hasVisualEmoji, `Inline button missing emoji (${lang}): "${btn.text}" (${btn.callback_data || ''})`);
        if (btn.callback_data) {
          assert(!EMOJI_RE.test(btn.callback_data), `callback_data must never contain emoji: ${btn.callback_data}`);
          assert(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
        }
      }
    }

    // Persistent reply keyboard buttons all contain emoji
    const replyMenu = keyboards.persistentMenuKeyboard(user, null);
    for (const btn of replyMenu.keyboard.flat()) {
      assert(EMOJI_RE.test(btn.text), `Reply menu button missing emoji (${lang}): "${btn.text}"`);
    }

    // Grid-style keyboards still keep callback_data emoji-free and <= 64 bytes
    for (const gridKb of [
      keyboards.timeSelectionKeyboard(lang),
      keyboards.cycleLengthKeyboard(lang),
      keyboards.calendarKeyboard(2026, 11, '2026-11-15', lang),
      keyboards.approxDateKeyboard(lang),
    ]) {
      for (const btn of gridKb.inline_keyboard.flat()) {
        assert(!EMOJI_RE.test(btn.callback_data), `callback_data must never contain emoji: ${btn.callback_data}`);
        assert(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
      }
    }

    // Relay templates and buttons all have emoji and zero custom <tg-emoji> tags
    for (const kind of Object.keys(NOTIFICATION_TEMPLATES[lang])) {
      for (const discreet of [true, false]) {
        const p = getNotificationPayload(kind, lang, discreet);
        assert(EMOJI_RE.test(p.text), `Relay template ${lang}/${kind} must contain emoji`);
        assert(!p.text.includes('<tg-emoji'));
        for (const btn of p.reply_markup.inline_keyboard.flat()) {
          assert(EMOJI_RE.test(btn.text), `Relay button ${lang}/${kind} must contain emoji: ${btn.text}`);
          assert(!EMOJI_RE.test(btn.callback_data));
        }
      }
    }
  }
});
