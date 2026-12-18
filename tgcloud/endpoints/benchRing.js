// tgcloud/endpoints/benchRing.js — Benchmark ring render + PNG encode and probe V8 isolate APIs via `npx tgcloud run`.

import { buildRingModel } from '../lib/cycle_ring.js';
import { renderRing } from '../lib/ring_image.js';
import { encodePNG, supportsDeflateStream } from '../lib/png.js';

export default async function () {
  const hasCompressionStream = typeof CompressionStream === 'function';
  const deflateWorks = await supportsDeflateStream();
  const hasSetTimeout = typeof setTimeout === 'function';

  let setTimeoutWorks = false;
  if (hasSetTimeout) {
    try {
      await new Promise((resolve) => setTimeout(resolve, 10));
      setTimeoutWorks = true;
    } catch {
      setTimeoutWorks = false;
    }
  }

  const model = buildRingModel(
    { typicalCycleLength: 30, typicalPeriodLength: 5 },
    [{ startDate: '2026-11-09' }],
    '2026-11-15',
  );

  const measureSize = async (size) => {
    const frames = [];
    for (const progress of [0.25, 0.5, 0.75, 1.0]) {
      const t0 = Date.now();
      const { width, height, rgb } = renderRing(model, { progress, lang: 'en', size });
      const t1 = Date.now();
      const png = await encodePNG(width, height, rgb);
      const t2 = Date.now();
      frames.push({
        progress,
        renderMs: t1 - t0,
        encodeMs: t2 - t1,
        totalMs: t2 - t0,
        bytes: png.length,
      });
    }
    return frames;
  };

  const frames640 = await measureSize(640);
  const frames512 = await measureSize(512);

  return {
    isolate: {
      hasCompressionStream,
      deflateWorks,
      hasSetTimeout,
      setTimeoutWorks,
    },
    frames640,
    frames512,
  };
}
