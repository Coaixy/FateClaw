// The three faces are kept only in this sheet. Submit their sums to the
// existing six-line API, in casting order from the bottom to the top.
type Face = 2 | 3;
export type Toss = readonly [Face, Face, Face];

export function tossCoins(): Toss {
  const flip = () => (Math.random() < 0.5 ? 2 : 3);
  return [flip(), flip(), flip()];
}

export function readTosses(draft: Record<string, unknown>): Toss[] {
  const rolls = draft.$tosses;
  return Array.isArray(rolls) &&
    rolls.length <= 6 &&
    rolls.every(
      (roll) =>
        Array.isArray(roll) &&
        roll.length === 3 &&
        roll.every((face) => face === 2 || face === 3),
    )
    ? rolls
    : [];
}

export function lineValue([first, second, third]: Toss) {
  return String(first + second + third) as '6' | '7' | '8' | '9';
}
