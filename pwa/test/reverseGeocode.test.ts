import { describe, expect, it, vi } from 'vitest';
import { formatNominatim, lookUpAll, reverseGeocode } from '../src/reverseGeocode';

describe('formatNominatim', () => {
  it('builds street, town, state and ZIP', () => {
    expect(
      formatNominatim({
        display_name: 'long',
        address: {
          house_number: '815',
          road: 'North Bristol Street',
          city: 'Santa Ana',
          postcode: '92703',
          'ISO3166-2-lvl4': 'US-CA',
          state: 'California',
        },
      }),
    ).toBe('815 North Bristol Street, Santa Ana, CA 92703');
  });

  it('falls back to the display name', () => {
    expect(formatNominatim({ display_name: 'Somewhere, CA' })).toBe('Somewhere, CA');
    expect(formatNominatim({})).toBeNull();
  });
});

function okResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('reverseGeocode', () => {
  it('asks Nominatim without cookies', async () => {
    const fetcher = vi.fn().mockResolvedValue(okResponse({ display_name: 'X' }));
    await expect(reverseGeocode(33.1, -117.2, fetcher)).resolves.toBe('X');
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://nominatim.openstreetmap.org/reverse?');
    expect(url).toContain('lat=33.1');
    expect(url).toContain('lon=-117.2');
    expect(init.credentials).toBe('omit');
  });
});

describe('lookUpAll', () => {
  it('reports each answer and counts failures', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(okResponse({ display_name: 'A' }))
      .mockResolvedValueOnce(new Response('', { status: 500 }));
    const results: Array<string | null> = [];
    const outcome = await lookUpAll(
      [
        { lat: 1, lng: 1 },
        { lat: 2, lng: 2 },
      ],
      (_point, address) => results.push(address),
      { fetcher, intervalMs: 0 },
    );
    expect(results).toEqual(['A']);
    expect(outcome).toEqual({ done: 1, failed: 1 });
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn().mockImplementation(async () => {
      controller.abort();
      return okResponse({ display_name: 'A' });
    });
    await lookUpAll(
      [
        { lat: 1, lng: 1 },
        { lat: 2, lng: 2 },
      ],
      () => {},
      { fetcher, intervalMs: 0, signal: controller.signal },
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
