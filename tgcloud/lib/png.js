// tgcloud/lib/png.js — Pure zero-dependency 8-bit RGB PNG encoder for V8 isolates.
// Probes CompressionStream('deflate') once and falls back to stored DEFLATE blocks if unavailable.

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function adler32(bytes) {
  const MOD = 65521;
  let s1 = 1;
  let s2 = 0;
  let i = 0;
  const len = bytes.length;
  // Process in chunks of 5552 bytes to avoid 32-bit overflow before modulo
  while (i < len) {
    const chunkEnd = Math.min(len, i + 5552);
    for (; i < chunkEnd; i++) {
      s1 += bytes[i];
      s2 += s1;
    }
    s1 %= MOD;
    s2 %= MOD;
  }
  return (((s2 << 16) | s1) >>> 0);
}

function writeU32BE(arr, offset, value) {
  arr[offset] = (value >>> 24) & 0xff;
  arr[offset + 1] = (value >>> 16) & 0xff;
  arr[offset + 2] = (value >>> 8) & 0xff;
  arr[offset + 3] = value & 0xff;
}

function makeChunk(typeStr, data) {
  const dataLen = data ? data.length : 0;
  const chunk = new Uint8Array(12 + dataLen);
  writeU32BE(chunk, 0, dataLen);
  chunk[4] = typeStr.charCodeAt(0);
  chunk[5] = typeStr.charCodeAt(1);
  chunk[6] = typeStr.charCodeAt(2);
  chunk[7] = typeStr.charCodeAt(3);
  if (dataLen > 0) {
    chunk.set(data, 8);
  }
  const crc = crc32(chunk, 4, 8 + dataLen);
  writeU32BE(chunk, 8 + dataLen, crc);
  return chunk;
}

function buildScanlines(width, height, rgbBytes, filterType = 0) {
  const rowBytes = width * 3;
  const expected = height * rowBytes;
  if (!rgbBytes || rgbBytes.length !== expected) {
    throw new Error(`Invalid RGB buffer length: expected ${expected}, got ${rgbBytes?.length || 0}`);
  }
  const stride = 1 + rowBytes;
  const raw = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const srcOff = y * rowBytes;
    const dstOff = y * stride;
    raw[dstOff] = filterType;
    if (filterType === 1) {
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= 3 ? rgbBytes[srcOff + i - 3] : 0;
        raw[dstOff + 1 + i] = (rgbBytes[srcOff + i] - left) & 0xff;
      }
    } else {
      raw.set(rgbBytes.subarray(srcOff, srcOff + rowBytes), dstOff + 1);
    }
  }
  return raw;
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EX = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

/**
 * Pure-JS RFC 1951 LZ77 + Fixed-Huffman DEFLATE wrapped in RFC 1950 zlib framing.
 * Used when CompressionStream('deflate') is unavailable in the V8 isolate.
 */
export function deflateFixedHuffman(raw) {
  const rawLen = raw.length;
  const bitOut = [];
  let bitBuf = 0;
  let bitCnt = 0;

  const writeLSB = (val, n) => {
    for (let i = 0; i < n; i++) {
      bitBuf |= ((val >> i) & 1) << bitCnt++;
      if (bitCnt === 8) {
        bitOut.push(bitBuf);
        bitBuf = 0;
        bitCnt = 0;
      }
    }
  };
  const writeMSB = (val, n) => {
    for (let i = n - 1; i >= 0; i--) {
      bitBuf |= ((val >> i) & 1) << bitCnt++;
      if (bitCnt === 8) {
        bitOut.push(bitBuf);
        bitBuf = 0;
        bitCnt = 0;
      }
    }
  };
  const writeLit = (sym) => {
    if (sym <= 143) writeMSB(0x30 + sym, 8);
    else if (sym <= 255) writeMSB(0x190 + (sym - 144), 9);
    else if (sym <= 279) writeMSB(sym - 256, 7);
    else writeMSB(0xc0 + (sym - 280), 8);
  };

  writeLSB(1, 1); // BFINAL = 1
  writeLSB(1, 2); // BTYPE = 01 (Fixed Huffman)

  const HASH_SIZE = 1 << 15;
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(rawLen).fill(-1);
  const hash3 = (i) => ((raw[i] << 10) ^ (raw[i + 1] << 5) ^ raw[i + 2]) & (HASH_SIZE - 1);

  let pos = 0;
  while (pos < rawLen) {
    let bestLen = 0;
    let bestDist = 0;
    if (pos + 2 < rawLen) {
      const h = hash3(pos);
      let cand = head[h];
      prev[pos] = cand;
      head[h] = pos;
      let chain = 0;
      const minPos = Math.max(0, pos - 16384);
      while (cand >= minPos && chain++ < 10) {
        if (raw[cand + bestLen] === raw[pos + bestLen]) {
          let m = 0;
          const maxM = Math.min(258, rawLen - pos);
          while (m < maxM && raw[cand + m] === raw[pos + m]) m++;
          if (m >= 3 && m > bestLen) {
            bestLen = m;
            bestDist = pos - cand;
            if (m === 258) break;
          }
        }
        cand = prev[cand];
      }
    }

    if (bestLen >= 3) {
      let lIdx = 0;
      while (lIdx < LEN_BASE.length - 1 && bestLen >= LEN_BASE[lIdx + 1]) lIdx++;
      writeLit(257 + lIdx);
      if (LEN_EX[lIdx]) writeLSB(bestLen - LEN_BASE[lIdx], LEN_EX[lIdx]);

      let dIdx = 0;
      while (dIdx < DIST_BASE.length - 1 && bestDist >= DIST_BASE[dIdx + 1]) dIdx++;
      writeMSB(dIdx, 5);
      if (DIST_EX[dIdx]) writeLSB(bestDist - DIST_BASE[dIdx], DIST_EX[dIdx]);

      for (let k = 1; k < bestLen && pos + k + 2 < rawLen; k++) {
        const h = hash3(pos + k);
        prev[pos + k] = head[h];
        head[h] = pos + k;
      }
      pos += bestLen;
    } else {
      writeLit(raw[pos]);
      pos++;
    }
  }
  writeLit(256); // EOB
  if (bitCnt > 0) bitOut.push(bitBuf);

  const out = new Uint8Array(2 + bitOut.length + 4);
  out[0] = 0x78;
  out[1] = 0x9c;
  out.set(bitOut, 2);
  writeU32BE(out, 2 + bitOut.length, adler32(raw));
  return out;
}

function deflateStored(raw) {
  const MAX_BLOCK = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const totalLen = 2 + raw.length + numBlocks * 5 + 4;
  const out = new Uint8Array(totalLen);

  // Zlib header: CMF = 0x78 (deflate, 32K window), FLG = 0x01 (check bits)
  out[0] = 0x78;
  out[1] = 0x01;

  let pos = 2;
  let offset = 0;
  for (let b = 0; b < numBlocks; b++) {
    const isFinal = b === numBlocks - 1;
    const blockLen = Math.min(MAX_BLOCK, raw.length - offset);
    const nlen = (~blockLen) & 0xffff;

    out[pos++] = isFinal ? 0x01 : 0x00;
    out[pos++] = blockLen & 0xff;
    out[pos++] = (blockLen >>> 8) & 0xff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;

    if (blockLen > 0) {
      out.set(raw.subarray(offset, offset + blockLen), pos);
      pos += blockLen;
      offset += blockLen;
    }
  }

  writeU32BE(out, pos, adler32(raw));
  return out;
}

let probedCompressionStream = null;

async function compressWithStream(raw) {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  const writePromise = (async () => {
    await writer.write(raw);
    await writer.close();
  })();

  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value && value.length > 0) {
      chunks.push(value);
      total += value.length;
    }
  }
  await writePromise;

  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/**
 * Probes once whether CompressionStream('deflate') produces valid zlib-framed output.
 */
export async function supportsDeflateStream() {
  if (probedCompressionStream !== null) return probedCompressionStream;
  if (typeof CompressionStream !== 'function') {
    probedCompressionStream = false;
    return false;
  }
  try {
    const sample = await compressWithStream(new Uint8Array([0, 1, 2, 3, 4]));
    // RFC 1950 zlib header check: (CMF * 256 + FLG) % 31 === 0 and CM === 8
    const validZlib =
      sample instanceof Uint8Array &&
      sample.length >= 6 &&
      (sample[0] & 0x0f) === 8 &&
      (((sample[0] << 8) | sample[1]) % 31 === 0);
    probedCompressionStream = validZlib;
  } catch {
    probedCompressionStream = false;
  }
  return probedCompressionStream;
}

function assemblePNG(width, height, zlibBytes) {
  const ihdr = new Uint8Array(13);
  writeU32BE(ihdr, 0, width);
  writeU32BE(ihdr, 4, height);
  ihdr[8] = 8; // Bit depth 8
  ihdr[9] = 2; // Color type 2: RGB
  ihdr[10] = 0; // Compression method 0
  ihdr[11] = 0; // Filter method 0
  ihdr[12] = 0; // Interlace 0

  const cIHDR = makeChunk('IHDR', ihdr);
  const cIDAT = makeChunk('IDAT', zlibBytes);
  const cIEND = makeChunk('IEND', null);

  const out = new Uint8Array(PNG_SIGNATURE.length + cIHDR.length + cIDAT.length + cIEND.length);
  let off = 0;
  out.set(PNG_SIGNATURE, off); off += PNG_SIGNATURE.length;
  out.set(cIHDR, off); off += cIHDR.length;
  out.set(cIDAT, off); off += cIDAT.length;
  out.set(cIEND, off);
  return out;
}

/**
 * Synchronous PNG encoder using stored (uncompressed) DEFLATE blocks.
 */
export function encodePNGStored(width, height, rgbBytes) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid PNG dimensions');
  }
  const raw = buildScanlines(width, height, rgbBytes);
  const zlibBytes = deflateStored(raw);
  return assemblePNG(width, height, zlibBytes);
}

/**
 * Encodes an 8-bit RGB image buffer to PNG.
 * Uses CompressionStream('deflate') if available in the isolate, falling back to stored DEFLATE blocks.
 */
export async function encodePNG(width, height, rgbBytes) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid PNG dimensions');
  }
  const canStream = await supportsDeflateStream();
  let zlibBytes;
  if (canStream) {
    try {
      const raw = buildScanlines(width, height, rgbBytes, 0);
      zlibBytes = await compressWithStream(raw);
    } catch {
      probedCompressionStream = false;
      zlibBytes = deflateFixedHuffman(buildScanlines(width, height, rgbBytes, 1));
    }
  } else {
    zlibBytes = deflateFixedHuffman(buildScanlines(width, height, rgbBytes, 1));
  }
  return assemblePNG(width, height, zlibBytes);
}
