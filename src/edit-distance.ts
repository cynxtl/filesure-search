// Checks the one-edit boundary directly, including an adjacent transposition.
export function isOneEditApart(left: string, right: string): boolean {
  if (Math.abs(left.length - right.length) > 1) return false;

  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index++;

  if (shorter.length !== longer.length) {
    return shorter.slice(index) === longer.slice(index + 1);
  }
  if (index === shorter.length) return false;
  if (shorter.slice(index + 1) === longer.slice(index + 1)) return true;

  return shorter[index] === longer[index + 1] &&
    shorter[index + 1] === longer[index] &&
    shorter.slice(index + 2) === longer.slice(index + 2);
}
