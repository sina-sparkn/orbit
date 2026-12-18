// tgcloud/lib/message_format.js — Centralized Orbit Message Design System.
// Compact, scannable Telegram layout (header, single-newline divider blocks, tight key/value rows),
// HTML-aware Unicode-safe truncation, and Telegram tag validation.

export const SECTION_DIVIDER = '➖➖➖➖➖➖➖➖➖➖';
export const TELEGRAM_MAX_MESSAGE_LEN = 4096;
export const TELEGRAM_MAX_CAPTION_LEN = 1024;

const VOID_HTML_TAGS = new Set(['br', 'hr']);

/**
 * Formats a structured section block:
 * HEADING
 * body lines
 */
export function formatSection({ heading = '', lines = [] } = {}) {
  const cleanLines = (lines || []).filter((l) => l !== null && l !== undefined && String(l).trim() !== '');
  if (!heading && cleanLines.length === 0) return '';
  if (!heading) return cleanLines.join('\n');
  if (cleanLines.length === 0) return `<b>${heading}</b>`;
  return `<b>${heading}</b>\n${cleanLines.join('\n')}`;
}

/**
 * Renders a complete Telegram card with consistent spacing and dividers between major sections.
 */
export function renderStructuredCard({
  header = '',
  subtitle = '',
  sections = [],
  footer = '',
  divider = SECTION_DIVIDER,
  maxLength = TELEGRAM_MAX_MESSAGE_LEN,
  countVisibleOnly = maxLength === TELEGRAM_MAX_CAPTION_LEN,
} = {}) {
  const blocks = [];

  if (header || subtitle) {
    const headParts = [];
    if (header) headParts.push(header);
    if (subtitle) headParts.push(subtitle);
    blocks.push(headParts.join('\n'));
  }

  for (const sec of sections || []) {
    if (!sec) continue;
    const text = typeof sec === 'string' ? sec.trim() : formatSection(sec);
    if (text) blocks.push(text);
  }

  if (footer && String(footer).trim()) {
    blocks.push(String(footer).trim());
  }

  const joined = blocks.join(`\n${divider}\n`);
  return clampTelegramHtml(joined, maxLength, { countVisibleOnly });
}

/**
 * Strips HTML tags to measure visible character length (used for Telegram 1024-char caption limits).
 */
export function plainTextLength(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot);/g, 'x')
    .length;
}

/**
 * Tokenizes Telegram HTML into tag tokens and atomic text units (HTML entities or Unicode code points)
 * so truncation never splits inside an HTML tag, HTML entity, or UTF-16 surrogate pair.
 */
function tokenizeTelegramHtml(html) {
  const tokens = [];
  const str = String(html || '');
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g;
  let lastIndex = 0;
  let match;

  const pushTextUnits = (segment) => {
    const entityRegex = /&(?:amp|lt|gt|quot|#\d+|#x[0-9a-fA-F]+);/g;
    let segIdx = 0;
    let eMatch;
    while ((eMatch = entityRegex.exec(segment)) !== null) {
      if (eMatch.index > segIdx) {
        for (const ch of Array.from(segment.slice(segIdx, eMatch.index))) {
          tokens.push({ type: 'text', raw: ch, visibleLen: 1 });
        }
      }
      tokens.push({ type: 'text', raw: eMatch[0], visibleLen: 1 });
      segIdx = entityRegex.lastIndex;
    }
    if (segIdx < segment.length) {
      for (const ch of Array.from(segment.slice(segIdx))) {
        tokens.push({ type: 'text', raw: ch, visibleLen: 1 });
      }
    }
  };

  while ((match = tagRegex.exec(str)) !== null) {
    if (match.index > lastIndex) {
      pushTextUnits(str.slice(lastIndex, match.index));
    }
    const rawTag = match[0];
    const tagName = match[1].toLowerCase();
    const isClose = rawTag.startsWith('</');
    const isSelfClose = rawTag.endsWith('/>') || VOID_HTML_TAGS.has(tagName);
    tokens.push({
      type: isClose ? 'close' : isSelfClose ? 'void' : 'open',
      tagName,
      raw: rawTag,
    });
    lastIndex = tagRegex.lastIndex;
  }

  if (lastIndex < str.length) {
    pushTextUnits(str.slice(lastIndex));
  }

  return tokens;
}

/**
 * Safely truncates Telegram HTML while preserving tag balance, HTML entities, and Unicode surrogate pairs.
 */
export function clampTelegramHtml(
  html,
  maxLength = TELEGRAM_MAX_MESSAGE_LEN,
  { countVisibleOnly = false } = {},
) {
  const str = String(html || '');
  const currentLen = countVisibleOnly ? plainTextLength(str) : str.length;
  if (currentLen <= maxLength) return str;

  const tokens = tokenizeTelegramHtml(str);
  const ellipsis = '…';
  const openStack = [];
  let out = '';
  let usedVisible = 0;
  let lastSafeState = { out: '', stack: [] };

  const closingLen = (stack) =>
    stack.reduce((acc, tag) => acc + `</${tag}>`.length, 0);

  for (const tok of tokens) {
    if (tok.type === 'open') {
      const nextStack = [...openStack, tok.tagName];
      const nextRawLen = out.length + tok.raw.length + ellipsis.length + closingLen(nextStack);
      if (!countVisibleOnly && nextRawLen > maxLength) break;
      out += tok.raw;
      openStack.push(tok.tagName);
      continue;
    }

    if (tok.type === 'close') {
      const idx = openStack.lastIndexOf(tok.tagName);
      if (idx !== -1) {
        const nextStack = openStack.slice(0, idx);
        const nextRawLen = out.length + tok.raw.length + ellipsis.length + closingLen(nextStack);
        if (!countVisibleOnly && nextRawLen > maxLength) break;
        out += tok.raw;
        openStack.splice(idx);
      }
      if (openStack.length === 0) {
        lastSafeState = { out, stack: [] };
      }
      continue;
    }

    if (tok.type === 'void') {
      const nextRawLen = out.length + tok.raw.length + ellipsis.length + closingLen(openStack);
      if (!countVisibleOnly && nextRawLen > maxLength) break;
      out += tok.raw;
      continue;
    }

    // Text unit
    const nextVisible = usedVisible + tok.visibleLen;
    const nextRawLen = out.length + tok.raw.length + ellipsis.length + closingLen(openStack);
    if (countVisibleOnly) {
      if (nextVisible + 1 > maxLength) break;
    } else {
      if (nextRawLen > maxLength) break;
    }

    out += tok.raw;
    usedVisible = nextVisible;

    if (tok.raw === '\n' || tok.raw === ' ') {
      lastSafeState = { out, stack: [...openStack] };
    }
  }

  // Prefer breaking cleanly at a word/newline boundary if we've captured >= 60% of budget
  let chosenOut = out;
  let chosenStack = openStack;
  const targetMin = Math.floor(maxLength * 0.6);
  const candidateMeasure = countVisibleOnly
    ? plainTextLength(lastSafeState.out)
    : lastSafeState.out.length;
  if (lastSafeState.out && candidateMeasure >= targetMin) {
    chosenOut = lastSafeState.out.trimEnd();
    chosenStack = lastSafeState.stack;
  } else {
    chosenOut = chosenOut.trimEnd();
  }

  const closingTags = [...chosenStack].reverse().map((tag) => `</${tag}>`).join('');
  return `${chosenOut}${ellipsis}${closingTags}`;
}

/**
 * Validates that a Telegram HTML string has balanced tags, no dangling `<`,
 * and no broken UTF-16 surrogate pairs.
 */
export function validateTelegramHtml(html) {
  const str = String(html || '');
  const errors = [];

  // Check for lone UTF-16 surrogates
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = str.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        errors.push(`Unpaired high surrogate at index ${i}`);
      } else {
        i++;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      errors.push(`Unpaired low surrogate at index ${i}`);
    }
  }

  // Strip valid tags and inspect remaining text for unescaped '<'
  const stripped = str.replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>/g, '');
  if (stripped.includes('<') || stripped.includes('>')) {
    errors.push('Unescaped < or > outside valid HTML tag');
  }

  const stack = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g;
  let m;
  while ((m = tagRegex.exec(str)) !== null) {
    const raw = m[0];
    const name = m[1].toLowerCase();
    if (VOID_HTML_TAGS.has(name) || raw.endsWith('/>')) continue;
    if (raw.startsWith('</')) {
      const top = stack.pop();
      if (top !== name) {
        errors.push(`Mismatched closing tag </${name}> (expected ${top ? `</${top}>` : 'none'})`);
      }
    } else {
      stack.push(name);
    }
  }
  if (stack.length > 0) {
    errors.push(`Unclosed start tag(s): ${stack.join(', ')}`);
  }

  return { valid: errors.length === 0, errors };
}
