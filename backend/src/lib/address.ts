/**
 * Loose address comparison, so "1 Elm St Springfield, CO 80301" and
 * "1 Elm Street, Springfield, CO 80301, USA" read as the same address.
 */

const WORDS: Record<string, string> = {
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  street: 'st',
  avenue: 'ave',
  boulevard: 'blvd',
  road: 'rd',
  drive: 'dr',
  lane: 'ln',
  court: 'ct',
  place: 'pl',
  parkway: 'pkwy',
  highway: 'hwy',
  circle: 'cir',
  terrace: 'ter',
};

/** Country words dropped from the end of an address. */
const COUNTRY_WORDS = new Set(['usa', 'us', 'united', 'states', 'of', 'america']);

/**
 * The words of an address: lower case, punctuation (commas included) dropped,
 * common street words shortened and any trailing country removed.
 */
export function addressWords(address: string | null | undefined): string[] {
  const words = (address ?? '')
    .toLowerCase()
    .replace(/[.,#]/g, ' ')
    .split(/\s+/)
    .filter((word) => word !== '')
    .map((word) => WORDS[word] ?? word);
  while (words.length > 0 && COUNTRY_WORDS.has(words[words.length - 1]!)) {
    words.pop();
  }
  return words;
}

/**
 * True when two addresses name the same place: both start with a house
 * number and the shorter one's words begin the longer one, so a missing ZIP
 * or town still matches.
 */
export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = addressWords(a);
  const right = addressWords(b);
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  if (shorter.length < 3 || !/\d/.test(shorter[0]!)) return false;
  return shorter.every((word, index) => longer[index] === word);
}
