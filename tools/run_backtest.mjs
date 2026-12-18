// tools/run_backtest.mjs — CLI runner for the synthetic walk-forward backtest.
import { runWalkForwardBacktest } from './cycle_simulator.js';

const res = runWalkForwardBacktest({
  seed: 202604,
  subjectsPerProfile: 50,
  cyclesPerSubject: 14,
});

console.log(JSON.stringify(res, null, 2));
