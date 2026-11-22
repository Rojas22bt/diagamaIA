export interface Multiplicity { lower: bigint; upper: bigint | null }

export function multiplicity(value: string): Multiplicity | null {
  if (!value) return { lower: 1n, upper: 1n }; // UML omitted multiplicity defaults to one.
  if (value === '*') return { lower: 0n, upper: null };
  const match = /^(\d+)(?:\.\.(\d+|\*))?$/.exec(value);
  if (!match?.[1]) return null;
  const lower = BigInt(match[1]);
  const upper = match[2] === '*' ? null : BigInt(match[2] ?? match[1]);
  return upper !== null && upper < lower ? null : { lower, upper };
}

export const allowsMany = ({ upper }: Multiplicity) => upper === null || upper > 1n;
