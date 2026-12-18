// tgcloud/lib/raster.js — Fast analytic anti-aliased 2D software rasteriser on a Uint8Array RGB buffer.
// Every primitive computes tight bounding boxes and blends strictly inside [0..width) x [0..height).

const TWO_PI = Math.PI * 2;

export function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function createBuffer(width, height, bg = [28, 28, 30]) {
  const rgb = new Uint8Array(width * height * 3);
  const [br, bgG, bb] = bg;
  for (let i = 0; i < rgb.length; i += 3) {
    rgb[i] = br;
    rgb[i + 1] = bgG;
    rgb[i + 2] = bb;
  }
  return { width, height, rgb };
}

export function blendPixel(buf, x, y, r, g, b, alpha) {
  if (alpha <= 0) return;
  const { width, height, rgb } = buf;
  if (x < 0 || x >= width || y < 0 || y >= height) return;
  const idx = (y * width + x) * 3;
  if (alpha >= 1) {
    rgb[idx] = r;
    rgb[idx + 1] = g;
    rgb[idx + 2] = b;
    return;
  }
  const inv = 1 - alpha;
  rgb[idx] = Math.round(rgb[idx] * inv + r * alpha);
  rgb[idx + 1] = Math.round(rgb[idx + 1] * inv + g * alpha);
  rgb[idx + 2] = Math.round(rgb[idx + 2] * inv + b * alpha);
}

/**
 * Analytic anti-aliased filled circle.
 */
export function filledCircle(buf, cx, cy, radius, r, g, b, alpha = 1) {
  if (radius <= 0 || alpha <= 0) return;
  const { width, height, rgb } = buf;
  const minX = Math.max(0, Math.floor(cx - radius - 1));
  const maxX = Math.min(width - 1, Math.ceil(cx + radius + 1));
  const minY = Math.max(0, Math.floor(cy - radius - 1));
  const maxY = Math.min(height - 1, Math.ceil(cy + radius + 1));
  const outerR = radius + 0.6;
  const outerR2 = outerR * outerR;
  const innerR = Math.max(0, radius - 0.6);
  const innerR2 = innerR * innerR;

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    let idx = (y * width + minX) * 3;
    for (let x = minX; x <= maxX; x++, idx += 3) {
      const dx = x - cx;
      const d2 = dx * dx + dy2;
      if (d2 >= outerR2) continue;
      let cov;
      if (d2 <= innerR2) {
        cov = 1;
      } else {
        const d = Math.sqrt(d2) - radius;
        cov = 0.5 - d;
        if (cov <= 0) continue;
        if (cov > 1) cov = 1;
      }
      const a = cov * alpha;
      if (a >= 1) {
        rgb[idx] = r;
        rgb[idx + 1] = g;
        rgb[idx + 2] = b;
      } else {
        const inv = 1 - a;
        rgb[idx] = Math.round(rgb[idx] * inv + r * a);
        rgb[idx + 1] = Math.round(rgb[idx + 1] * inv + g * a);
        rgb[idx + 2] = Math.round(rgb[idx + 2] * inv + b * a);
      }
    }
  }
}

function wrapPi(a) {
  let res = (a + Math.PI) % TWO_PI;
  if (res < 0) res += TWO_PI;
  return res - Math.PI;
}

function arcBoundingBox(cx, cy, radius, startAngle, endAngle, pad, width, height) {
  const span = Math.abs(endAngle - startAngle);
  if (span >= TWO_PI - 1e-4) {
    return {
      minX: Math.max(0, Math.floor(cx - radius - pad)),
      maxX: Math.min(width - 1, Math.ceil(cx + radius + pad)),
      minY: Math.max(0, Math.floor(cy - radius - pad)),
      maxY: Math.min(height - 1, Math.ceil(cy + radius + pad)),
    };
  }
  const x0 = cx + radius * Math.sin(startAngle);
  const y0 = cy - radius * Math.cos(startAngle);
  const x1 = cx + radius * Math.sin(endAngle);
  const y1 = cy - radius * Math.cos(endAngle);
  let minPx = Math.min(x0, x1);
  let maxPx = Math.max(x0, x1);
  let minPy = Math.min(y0, y1);
  let maxPy = Math.max(y0, y1);

  const aMin = Math.min(startAngle, endAngle);
  const aMax = Math.max(startAngle, endAngle);
  const normMin = ((aMin % TWO_PI) + TWO_PI) % TWO_PI;
  const checkAngle = (target) => {
    const k = Math.ceil((aMin - target) / TWO_PI);
    const cand = target + k * TWO_PI;
    return cand >= aMin - 1e-6 && cand <= aMax + 1e-6;
  };
  if (checkAngle(0)) minPy = Math.min(minPy, cy - radius);
  if (checkAngle(Math.PI * 0.5)) maxPx = Math.max(maxPx, cx + radius);
  if (checkAngle(Math.PI)) maxPy = Math.max(maxPy, cy + radius);
  if (checkAngle(Math.PI * 1.5)) minPx = Math.min(minPx, cx - radius);
  void normMin;

  return {
    minX: Math.max(0, Math.floor(minPx - pad)),
    maxX: Math.min(width - 1, Math.ceil(maxPx + pad)),
    minY: Math.max(0, Math.floor(minPy - pad)),
    maxY: Math.min(height - 1, Math.ceil(maxPy + pad)),
  };
}

/**
 * Anti-aliased arc stroke using 12-o'clock-clockwise angle convention (0 = top, +PI/2 = right).
 */
export function arcStroke(
  buf,
  cx,
  cy,
  radius,
  startAngle,
  endAngle,
  strokeWidth,
  r,
  g,
  b,
  alpha = 1,
  roundCaps = true,
) {
  if (alpha <= 0 || strokeWidth <= 0 || radius <= 0) return;
  const a0 = Math.min(startAngle, endAngle);
  const a1 = Math.max(startAngle, endAngle);
  const span = a1 - a0;
  if (span <= 1e-5 && !roundCaps) return;

  const { width, height, rgb } = buf;
  const halfW = strokeWidth * 0.5;
  const pad = halfW + 1.5;
  const isFull = span >= TWO_PI - 1e-4;
  const { minX, maxX, minY, maxY } = arcBoundingBox(cx, cy, radius, a0, a1, pad, width, height);

  const outerMax = radius + pad;
  const innerMin = Math.max(0, radius - pad);
  const outerMax2 = outerMax * outerMax;
  const innerMin2 = innerMin * innerMin;

  const mid = 0.5 * (a0 + a1);
  const halfSpan = 0.5 * span;
  const cap0x = cx + radius * Math.sin(a0);
  const cap0y = cy - radius * Math.cos(a0);
  const cap1x = cx + radius * Math.sin(a1);
  const cap1y = cy - radius * Math.cos(a1);

  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    let idx = (y * width + minX) * 3;
    for (let x = minX; x <= maxX; x++, idx += 3) {
      const dx = x - cx;
      const d2 = dx * dx + dy2;
      if (d2 > outerMax2 || d2 < innerMin2) continue;

      const distR = Math.sqrt(d2);
      const radialDist = Math.abs(distR - radius);
      let cov;

      if (isFull) {
        cov = 0.5 - (radialDist - halfW);
      } else {
        const theta = Math.atan2(dx, -dy);
        const rel = wrapPi(theta - mid);
        if (Math.abs(rel) <= halfSpan) {
          cov = 0.5 - (radialDist - halfW);
        } else if (roundCaps) {
          const dCap0 = Math.hypot(x - cap0x, y - cap0y);
          const dCap1 = Math.hypot(x - cap1x, y - cap1y);
          const dist = Math.min(dCap0, dCap1);
          cov = 0.5 - (dist - halfW);
        } else {
          const radCov = clamp01(0.5 - (radialDist - halfW));
          const angExcess = (Math.abs(rel) - halfSpan) * radius;
          const angCov = clamp01(0.5 - angExcess);
          cov = radCov * angCov;
        }
      }

      if (cov <= 0) continue;
      if (cov > 1) cov = 1;
      const a = cov * alpha;
      if (a >= 1) {
        rgb[idx] = r;
        rgb[idx + 1] = g;
        rgb[idx + 2] = b;
      } else {
        const inv = 1 - a;
        rgb[idx] = Math.round(rgb[idx] * inv + r * a);
        rgb[idx + 1] = Math.round(rgb[idx + 1] * inv + g * a);
        rgb[idx + 2] = Math.round(rgb[idx + 2] * inv + b * a);
      }
    }
  }
}

/**
 * Anti-aliased dashed arc stroke split into individual rounded dashes.
 */
export function dashedArcStroke(
  buf,
  cx,
  cy,
  radius,
  startAngle,
  endAngle,
  strokeWidth,
  dashAngle,
  gapAngle,
  r,
  g,
  b,
  alpha = 1,
) {
  const a0 = Math.min(startAngle, endAngle);
  const a1 = Math.max(startAngle, endAngle);
  if (a1 <= a0 || dashAngle <= 0 || alpha <= 0) return;
  const step = dashAngle + Math.max(0.01, gapAngle);
  for (let cur = a0; cur < a1 - 1e-4; cur += step) {
    const end = Math.min(a1, cur + dashAngle);
    arcStroke(buf, cx, cy, radius, cur, end, strokeWidth, r, g, b, alpha, true);
  }
}

/**
 * Analytic anti-aliased line segment with round caps.
 */
export function segmentStroke(buf, x1, y1, x2, y2, strokeWidth, r, g, b, alpha = 1) {
  if (alpha <= 0 || strokeWidth <= 0) return;
  const { width, height, rgb } = buf;
  const halfW = strokeWidth * 0.5;
  const pad = halfW + 1.2;
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - pad));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(x1, x2) + pad));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - pad));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(y1, y2) + pad));

  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  const maxDist = halfW + 0.6;
  const maxDist2 = maxDist * maxDist;

  for (let y = minY; y <= maxY; y++) {
    let idx = (y * width + minX) * 3;
    for (let x = minX; x <= maxX; x++, idx += 3) {
      let t = len2 > 0 ? ((x - x1) * vx + (y - y1) * vy) / len2 : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const dx = x - (x1 + t * vx);
      const dy = y - (y1 + t * vy);
      const d2 = dx * dx + dy * dy;
      if (d2 >= maxDist2) continue;
      const d = Math.sqrt(d2) - halfW;
      let cov = 0.5 - d;
      if (cov <= 0) continue;
      if (cov > 1) cov = 1;
      const a = cov * alpha;
      if (a >= 1) {
        rgb[idx] = r;
        rgb[idx + 1] = g;
        rgb[idx + 2] = b;
      } else {
        const inv = 1 - a;
        rgb[idx] = Math.round(rgb[idx] * inv + r * a);
        rgb[idx + 1] = Math.round(rgb[idx + 1] * inv + g * a);
        rgb[idx + 2] = Math.round(rgb[idx + 2] * inv + b * a);
      }
    }
  }
}

/**
 * Analytic anti-aliased convex/concave polygon fill bounded tightly to vertex bbox.
 */
export function polygonFill(buf, points, r, g, b, alpha = 1) {
  if (!Array.isArray(points) || points.length < 3 || alpha <= 0) return;
  const { width, height, rgb } = buf;
  let minPx = Infinity;
  let maxPx = -Infinity;
  let minPy = Infinity;
  let maxPy = -Infinity;
  for (const [px, py] of points) {
    if (px < minPx) minPx = px;
    if (px > maxPx) maxPx = px;
    if (py < minPy) minPy = py;
    if (py > maxPy) maxPy = py;
  }

  const minX = Math.max(0, Math.floor(minPx - 1));
  const maxX = Math.min(width - 1, Math.ceil(maxPx + 1));
  const minY = Math.max(0, Math.floor(minPy - 1));
  const maxY = Math.min(height - 1, Math.ceil(maxPy + 1));
  const n = points.length;

  for (let y = minY; y <= maxY; y++) {
    let idx = (y * width + minX) * 3;
    for (let x = minX; x <= maxX; x++, idx += 3) {
      let inside = false;
      let minDist2 = Infinity;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
          inside = !inside;
        }
        const vx = xj - xi;
        const vy = yj - yi;
        const len2 = vx * vx + vy * vy;
        let t = len2 > 0 ? ((x - xi) * vx + (y - yi) * vy) / len2 : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const dx = x - (xi + t * vx);
        const dy = y - (yi + t * vy);
        const d2 = dx * dx + dy * dy;
        if (d2 < minDist2) minDist2 = d2;
      }
      const dist = Math.sqrt(minDist2);
      const sd = inside ? -dist : dist;
      let cov = 0.5 - sd;
      if (cov <= 0) continue;
      if (cov > 1) cov = 1;
      const a = cov * alpha;
      if (a >= 1) {
        rgb[idx] = r;
        rgb[idx + 1] = g;
        rgb[idx + 2] = b;
      } else {
        const inv = 1 - a;
        rgb[idx] = Math.round(rgb[idx] * inv + r * a);
        rgb[idx + 1] = Math.round(rgb[idx + 1] * inv + g * a);
        rgb[idx + 2] = Math.round(rgb[idx + 2] * inv + b * a);
      }
    }
  }
}
