// tgcloud/endpoints/listCustomEmoji.js — Inspect a Telegram custom emoji sticker set via `npx tgcloud run`.
// Usage: npx tgcloud run endpoints/listCustomEmoji '{"name":"<PACK_NAME>"}'

import { api } from 'sdk';

export default async function (input = {}) {
  const name = String(input?.name || '<PACK_NAME>').trim();
  const set = await api.getStickerSet({ name });
  const stickers = Array.isArray(set?.stickers) ? set.stickers : [];
  const items = stickers.map((s) => ({
    emoji: s.emoji || '',
    custom_emoji_id: s.custom_emoji_id || '',
  }));

  for (const item of items) {
    console.log(`${item.emoji}  ${item.custom_emoji_id}`);
  }

  return {
    name: set?.name || name,
    title: set?.title || '',
    count: items.length,
    items,
  };
}
