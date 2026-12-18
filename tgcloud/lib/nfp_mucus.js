// tgcloud/lib/nfp_mucus.js — NFP mucus scoring (ported from drip) and Orbit cervicalMucus mapping.

/**
 * Computes Sensiplan NFP mucus quality score (0..4) from feeling (0..3) and texture (0..2).
 * Returns null if either input is missing or not a number.
 *
 * @param {number} feeling - 0: dry, 1: nothing/no sensation, 2: wet, 3: slippery
 * @param {number} texture - 0: none, 1: creamy, 2: egg-white/stretchy
 * @returns {number | null}
 */
export default function getNfpMucus(feeling, texture) {
  if (typeof feeling !== 'number' || typeof texture !== 'number') return null;

  const feelingMapping = {
    0: 0,
    1: 1,
    2: 2,
    3: 4,
  };
  const textureMapping = {
    0: 0,
    1: 3,
    2: 4,
  };
  const nfpFeelingValue = feelingMapping[feeling];
  const nfpTextureValue = textureMapping[texture];
  if (nfpFeelingValue === undefined || nfpTextureValue === undefined) return null;
  return Math.max(nfpFeelingValue, nfpTextureValue);
}

const ORBIT_MUCUS_MAP = {
  dry: 0,      // t
  none: 1,     // Ø
  sticky: 2,   // f
  creamy: 3,   // S
  watery: 4,   // S+
  egg_white: 4, // S+
};

/**
 * Maps Orbit's `dailyLogs.cervicalMucus` string enum to a Sensiplan NFP mucus integer (0..4).
 *
 * @param {string | number | null | undefined} value
 * @returns {number | null}
 */
export function mapOrbitMucusToNfp(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 4) {
    return value;
  }
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  return key in ORBIT_MUCUS_MAP ? ORBIT_MUCUS_MAP[key] : null;
}
