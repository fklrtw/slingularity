import { describe, expect, it } from 'vitest';
import { seededRandom, shuffleInPlace } from './random';

describe('shuffleInPlace', () => {
  it('produces deterministic output for a given seededRandom seed', () => {
    const firstInput = ['a', 'b', 'c', 'd', 'e', 'f'];
    const secondInput = ['a', 'b', 'c', 'd', 'e', 'f'];

    const firstResult = shuffleInPlace(firstInput, seededRandom(42));
    const secondResult = shuffleInPlace(secondInput, seededRandom(42));

    expect(firstResult).toBe(firstInput);
    expect(secondResult).toBe(secondInput);
    expect(firstResult).toEqual(secondResult);
  });

  it('preserves all elements without duplicates or drops', () => {
    const originalItems = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const items = [...originalItems];

    const result = shuffleInPlace(items, seededRandom(1337));

    expect(result).toBe(items);
    expect(result).toHaveLength(originalItems.length);
    expect([...result].sort((left, right) => left - right)).toEqual(originalItems);
  });

  it('handles empty and single-element arrays', () => {
    const emptyArray: number[] = [];
    const singleItemArray = ['only'];

    expect(shuffleInPlace(emptyArray, seededRandom(1))).toBe(emptyArray);
    expect(emptyArray).toEqual([]);
    expect(shuffleInPlace(singleItemArray, seededRandom(1))).toBe(singleItemArray);
    expect(singleItemArray).toEqual(['only']);
  });
});
