import { describe, expect, it } from 'vitest';
import policy from '../../PRIVACY.md?raw';
import worksheet from '../../docs/play-data-safety.md?raw';
import { NOTICE_AT_COLLECTION, PRIVACY_POLICY_URL } from '../src/privacy';

describe('privacy compliance artifacts', () => {
  it('points the app at the public canonical policy URL', () => {
    expect(PRIVACY_POLICY_URL).toBe(
      'https://github.com/Shir0o/mileage-tracker/blob/main/PRIVACY.md',
    );
  });

  it('publishes a privacy policy with collection, use, retention, sharing, and rights disclosures', () => {
    for (const heading of [
      'Notice at Collection',
      'Data We Collect',
      'How We Use Data',
      'Storage and Security',
      'Retention',
      'Third-Party Processors and Disclosures',
      'Your Privacy Rights',
      'Contact',
    ]) {
      expect(policy).toContain(heading);
    }

    expect(policy).toMatch(/precise (location|GPS)/i);
    expect(policy).toMatch(/Google/);
    expect(policy).toMatch(/Geocoder/);
    expect(policy).toMatch(/network geocoding/i);
    expect(policy).toMatch(/does not sell/i);
    expect(policy).toMatch(/yilongwang05@gmail\.com/);
  });

  it('documents the matching Google Play Data Safety disclosures', () => {
    expect(worksheet).toContain(PRIVACY_POLICY_URL);
    expect(worksheet).toMatch(/Precise location/i);
    expect(worksheet).toMatch(/Google Play services/i);
    expect(worksheet).toMatch(/Encrypted in transit/i);
    expect(worksheet).toMatch(/Deletion/i);
  });

  it('publishes a concise PWA Notice at Collection for the Add trip form', () => {
    for (const phrase of [
      'street addresses',
      'category',
      'purpose note',
      'mileage',
      'vehicle',
      'Cloudflare',
      'Worker',
      'D1',
    ]) {
      expect(NOTICE_AT_COLLECTION).toContain(phrase);
    }
    expect(NOTICE_AT_COLLECTION).toMatch(/no analytics or advertising/i);
  });
});
