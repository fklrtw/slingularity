/**
 * Simple seedable pseudo-random number generator (Mulberry32)
 *
 * @param a The seed value.
 * @returns A function that returns a random number between 0 and 1.
 */
export function seededRandom(a: number) {
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Randomly permutes an array in place using the unbiased Fisher-Yates algorithm
 * @param items - mutable array to shuffle in place
 * @param random - random number generator returning values in [0, 1)
 */
export function shuffleInPlace<T>(items: T[], random: () => number): T[] {
  for (let currentIndex = items.length - 1; currentIndex > 0; currentIndex--) {
    const swapIndex = Math.floor(random() * (currentIndex + 1));
    // swap current element with a uniformly chosen earlier (or equal) index
    const temporaryItem = items[currentIndex];
    items[currentIndex] = items[swapIndex];
    items[swapIndex] = temporaryItem;
  }
  return items;
}
