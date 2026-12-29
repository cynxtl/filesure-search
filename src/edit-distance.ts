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


/** Restricted Damerau–Levenshtein distance, evaluated only for the two-edit fallback. */
export function isWithinTwoEdits(left: string, right: string): boolean {
  const limit = 2;
  if (Math.abs(left.length - right.length) > limit) return false;

  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  let twoBack = previous;
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let column = 1; column <= right.length; column++) {
      const substitution = Number(left[row - 1] !== right[column - 1]);
      current[column] = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + substitution);
      if (row > 1 && column > 1 && left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1]) {
        current[column] = Math.min(current[column], twoBack[column - 2] + 1);
      }
    }
    twoBack = previous;
    previous = current;
  }
  return previous[right.length] <= limit;
}
