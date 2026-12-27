/** Canonical public Privacy Policy URL (also cited by Play Data Safety). */
export const PRIVACY_POLICY_URL =
  'https://github.com/Shir0o/mileage-tracker/blob/main/PRIVACY.md';

/**
 * Concise CCPA/CPRA Notice at Collection for the PWA's manual-entry form.
 * Keep consistent with PRIVACY.md (Notice at Collection) and the Android notice.
 */
export const NOTICE_AT_COLLECTION =
  'Mileage Tracker collects the street addresses, category, purpose note, ' +
  'mileage, and vehicle you enter here, and stores them in the Cloudflare ' +
  'Worker and D1 database you configure to record, review, and export drives. ' +
  'No analytics or advertising SDKs are included.';

/** localStorage flag for the dismissed first-use notice (a UI choice, not trip data). */
export const NOTICE_DISMISSED_KEY = 'mileage.noticeAtCollectionDismissed';

/** True once the owner has dismissed the first-use Notice at Collection. */
export function isNoticeDismissed(): boolean {
  try {
    return localStorage.getItem(NOTICE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissNotice(): void {
  try {
    localStorage.setItem(NOTICE_DISMISSED_KEY, '1');
  } catch {
    /* storage unavailable: the notice returns on the next visit */
  }
}
