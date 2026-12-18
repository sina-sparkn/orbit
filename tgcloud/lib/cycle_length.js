// tgcloud/lib/cycle_length.js — Pure cycle length statistics (ported from drip, zero dependencies).

/**
 * Computes summary statistics for an array of numeric cycle lengths.
 * Uses unbiased sample standard deviation (n - 1 denominator).
 *
 * @param {number[]} cycleLengths
 * @returns {{ minimum: number, maximum: number, mean: number, median: number, stdDeviation: number | null }}
 */
export function getCycleLengthStats(cycleLengths) {
  throwIfArgsAreNotInRequiredFormat(cycleLengths);
  const sortedCycleLengths = [...cycleLengths].sort((a, b) => a - b);
  const cycleLengthStats = {};

  cycleLengthStats.minimum = sortedCycleLengths[0];
  cycleLengthStats.maximum = sortedCycleLengths[sortedCycleLengths.length - 1];
  cycleLengthStats.mean =
    Math.round((sortedCycleLengths.reduce(getSum, 0) / sortedCycleLengths.length) * 100) / 100;

  if (sortedCycleLengths.length % 2 === 1) {
    cycleLengthStats.median = sortedCycleLengths[(sortedCycleLengths.length + 1) / 2 - 1];
  } else {
    const middle = sortedCycleLengths.length / 2;
    cycleLengthStats.median =
      (sortedCycleLengths[middle - 1] + sortedCycleLengths[middle]) / 2;
  }

  if (sortedCycleLengths.length > 1) {
    const sumOfSquares = sortedCycleLengths
      .map((cycleLength) => Math.pow(cycleLength - cycleLengthStats.mean, 2))
      .reduce(getSum, 0);
    cycleLengthStats.stdDeviation =
      Math.round(Math.sqrt(sumOfSquares / (sortedCycleLengths.length - 1)) * 100) / 100;
  } else {
    cycleLengthStats.stdDeviation = null;
  }

  return cycleLengthStats;
}

function getSum(total, num) {
  return total + num;
}

function throwIfArgsAreNotInRequiredFormat(cycleLengths) {
  if (!Array.isArray(cycleLengths)) throw new Error('Input should be an array.');
  if (cycleLengths.length < 1) {
    throw new Error('Input array should not be empty.');
  }
  cycleLengths.forEach((cycleLength) => {
    if (typeof cycleLength !== 'number' || Number.isNaN(cycleLength)) {
      throw new Error('Elements in the array should be of type number.');
    }
  });
}
