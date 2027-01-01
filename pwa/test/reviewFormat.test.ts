import { describe, expect, it } from 'vitest';
import { formatDay } from '../src/components/reviewFormat';

describe('formatDay', () => {
  const now = new Date(2027, 0, 1, 12);
  const lastYear = new Date(2026, 11, 28, 9).toISOString();

  it('adds the year for a date in another year', () => {
    expect(formatDay(lastYear, now)).toMatch(/2026/);
  });

  it('leaves the year out when asked, for compact lists', () => {
    const label = formatDay(lastYear, now, { year: false });
    expect(label).not.toMatch(/2026/);
    expect(label).toBe('Mon, Dec 28');
  });
});
