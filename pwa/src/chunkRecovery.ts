/** Recover from stale hashed chunks after a deploy (or an Access re-login). */
const RELOAD_AT_KEY = 'mileage.chunkReloadAt';
const RELOAD_WINDOW_MS = 30_000;

/**
 * Reloads the page once for a failed chunk load. A second failure inside the
 * window is left to the component's own retry UI, avoiding reload loops.
 */
export function attemptChunkReload({
  now = Date.now(),
  reload = () => window.location.reload(),
  online,
}: {
  now?: number;
  reload?: () => void;
  online?: boolean;
} = {}): boolean {
  const isOnline =
    online ?? (typeof navigator === 'undefined' || navigator.onLine !== false);
  if (!isOnline) return false;
  try {
    const raw = sessionStorage.getItem(RELOAD_AT_KEY);
    const last = raw === null ? Number.NaN : Number(raw);
    if (Number.isFinite(last) && now - last < RELOAD_WINDOW_MS) return false;
    sessionStorage.setItem(RELOAD_AT_KEY, String(now));
  } catch {
    // Without storage there is no way to stop a reload loop.
    return false;
  }
  reload();
  return true;
}

/** Called after a chunk loads, so a future deploy can trigger recovery again. */
export function clearChunkReload(): void {
  try {
    sessionStorage.removeItem(RELOAD_AT_KEY);
  } catch {
    /* storage unavailable */
  }
}
