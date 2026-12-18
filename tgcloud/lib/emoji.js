// tgcloud/lib/emoji.js — Custom emoji registry, feature flags, and HTML <tg-emoji> helper.

export const UI_CONFIG = {
  enableButtonStyles: true,
  enableCustomEmoji: true,
};

export const CE = {
  bloom: { id: '', fallback: '🌸' },
  drop: { id: '', fallback: '🩸' },
  note: { id: '', fallback: '📝' },
  crystal: { id: '', fallback: '🔮' },
  book: { id: '', fallback: '📚' },
  gear: { id: '', fallback: '⚙️' },
  lock: { id: '', fallback: '🔒' },
  unlock: { id: '', fallback: '🔓' },
  home: { id: '', fallback: '🏠' },
  calendar: { id: '', fallback: '📅' },
  chart: { id: '', fallback: '📊' },
  trend: { id: '', fallback: '📈' },
  scroll: { id: '', fallback: '📜' },
  sparkle: { id: '', fallback: '✨' },
  bell: { id: '', fallback: '🔔' },
  bellOff: { id: '', fallback: '🔕' },
  warning: { id: '', fallback: '⚠️' },
  check: { id: '', fallback: '✅' },
  cross: { id: '', fallback: '❌' },
  info: { id: '', fallback: 'ℹ️' },
  link: { id: '', fallback: '🔗' },
  handshake: { id: '', fallback: '🤝' },
  key: { id: '', fallback: '🔑' },
  pill: { id: '', fallback: '💊' },
  pregnant: { id: '', fallback: '🤰' },
  baby: { id: '', fallback: '🍼' },
  leaf: { id: '', fallback: '🌿' },
  globe: { id: '', fallback: '🌍' },
  lang: { id: '', fallback: '🌐' },
  clock: { id: '', fallback: '🕐' },
  alarm: { id: '', fallback: '⏰' },
  edit: { id: '', fallback: '✏️' },
  write: { id: '', fallback: '✍️' },
  pause: { id: '', fallback: '⏸' },
  play: { id: '', fallback: '▶️' },
  plus: { id: '', fallback: '➕' },
  refresh: { id: '', fallback: '🔄' },
  folder: { id: '', fallback: '📁' },
  trash: { id: '', fallback: '🗑' },
  shield: { id: '', fallback: '🛡' },
  target: { id: '', fallback: '🎯' },
  wave: { id: '', fallback: '👋' },
  think: { id: '', fallback: '🤔' },
  pointDown: { id: '', fallback: '👇' },
  ruler: { id: '', fallback: '📏' },
  numbers: { id: '', fallback: '🔢' },
  spiralCal: { id: '', fallback: '🗓' },
  back: { id: '', fallback: '⬅️' },
  next: { id: '', fallback: '➡️' },
  skip: { id: '', fallback: '⏭' },
  moon: { id: '', fallback: '🌙' },
  phone: { id: '', fallback: '📲' },
  dotGreen: { id: '', fallback: '🟢' },
  dotYellow: { id: '', fallback: '🟡' },
  dotWhite: { id: '', fallback: '⚪' },
  dotOrange: { id: '', fallback: '🟠' },
  girl: { id: '', fallback: '👧' },
  woman: { id: '', fallback: '👩' },
  pain: { id: '', fallback: '💢' },
  mood: { id: '', fallback: '🙂' },
  energy: { id: '', fallback: '⚡' },
  heart: { id: '', fallback: '❤️' },
  clipboard: { id: '', fallback: '📋' },
  fluid: { id: '', fallback: '💧' },
  search: { id: '', fallback: '🔎' },
  stethoscope: { id: '', fallback: '🩺' },
  ban: { id: '', fallback: '🚫' },
  wavy: { id: '', fallback: '〰️' },
  question: { id: '', fallback: '❔' },
  checkBox: { id: '', fallback: '☑️' },
  orangeHeart: { id: '', fallback: '🧡' },
  bulb: { id: '', fallback: '💡' },
  egg: { id: '', fallback: '🥚' },
  pin: { id: '', fallback: '📍' },
  goodMood: { id: '', fallback: '😊' },
  sleepy: { id: '', fallback: '😴' },
  crampFace: { id: '', fallback: '😣' },
  balloon: { id: '', fallback: '🎈' },
  pleading: { id: '', fallback: '🥺' },
  pizza: { id: '', fallback: '🍕' },
  heartEyes: { id: '', fallback: '😍' },
  yawn: { id: '', fallback: '🥱' },
  headacheFace: { id: '', fallback: '🤕' },
  brain: { id: '', fallback: '🧠' },
  stop: { id: '', fallback: '🛑' },
  thought: { id: '', fallback: '💭' },
  siren: { id: '', fallback: '🚨' },
  dotPurple: { id: '', fallback: '🟣' },
  party: { id: '', fallback: '🎉' },
  milk: { id: '', fallback: '🥛' },
  partner: { id: '', fallback: '👥' },
};

function escapeAttr(val) {
  return String(val).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/**
 * Returns `<tg-emoji emoji-id="ID">fallback</tg-emoji>` when custom emoji is enabled and ID is non-empty,
 * otherwise returns the plain Unicode fallback emoji.
 */
export function ce(key) {
  const entry = CE[key];
  if (!entry) return '';
  const id = entry.id ? String(entry.id).trim() : '';
  if (!UI_CONFIG.enableCustomEmoji || !id) {
    return entry.fallback;
  }
  return `<tg-emoji emoji-id="${escapeAttr(id)}">${entry.fallback}</tg-emoji>`;
}

/**
 * Resolves a CE key or explicit custom emoji ID string when UI_CONFIG.enableCustomEmoji is true.
 */
export function resolveCustomEmojiId(keyOrId) {
  if (!UI_CONFIG.enableCustomEmoji || !keyOrId) return '';
  if (Object.prototype.hasOwnProperty.call(CE, keyOrId)) {
    const id = CE[keyOrId]?.id;
    return id ? String(id).trim() : '';
  }
  const raw = String(keyOrId).trim();
  return raw || '';
}
