import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  SessionExpiredError,
  deleteTempoRecords,
  fetchTempoStatus,
  listTempoRecords,
  syncTempo,
  type TempoRecord,
  type TempoStatus,
} from '../api';

const HOUR_MS = 3_600_000;
/** Reaches the entries before and after a drive, even when its own entry runs long. */
const PAD_MS = 12 * HOUR_MS;
const DAY_MS = 86_400_000;
/** The records endpoint accepts at most 62 days; stay under it. */
const CHUNK_MS = 60 * DAY_MS;
/** Sync failures whose server message is written for the owner to act on. */
const EXPLAINED_SYNC_CODES = new Set([
  'tempo_drive_error',
  'tempo_csv_invalid',
  'tempo_storage_error',
  'tempo_not_configured',
]);

/** The sentence shown when Sync now fails, naming the server's reason when it gave one. */
export function describeSyncFailure(err: unknown): string {
  if (err instanceof SessionExpiredError) {
    return err.message;
  }
  if (err instanceof ApiError && err.detail !== null && err.code !== null && EXPLAINED_SYNC_CODES.has(err.code)) {
    return `Could not sync Tempo. ${err.detail}`;
  }
  return 'Could not sync Tempo. Check the Drive connection and try again.';
}

interface TripSpan {
  started_at: string;
  ended_at: string | null;
}

/** Fetch windows (ISO bounds) covering every drive plus 12 hours either side. */
export function tempoWindows(trips: readonly TripSpan[]): Array<[string, string]> {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const trip of trips) {
    const start = Date.parse(trip.started_at);
    if (!Number.isFinite(start)) {
      continue;
    }
    const parsedEnd = trip.ended_at === null ? Number.NaN : Date.parse(trip.ended_at);
    const end = Number.isFinite(parsedEnd) && parsedEnd > start ? parsedEnd : start + 60_000;
    min = Math.min(min, start);
    max = Math.max(max, end);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return [];
  }
  const from = min - PAD_MS;
  const to = max + PAD_MS;
  const windows: Array<[string, string]> = [];
  for (let cursor = from; cursor < to; cursor += CHUNK_MS) {
    const upper = Math.min(cursor + CHUNK_MS, to);
    windows.push([new Date(cursor).toISOString(), new Date(upper).toISOString()]);
  }
  return windows;
}

export interface TempoState {
  status: TempoStatus | null;
  records: TempoRecord[];
  syncing: boolean;
  syncError: string | null;
  sync: () => Promise<void>;
  removing: boolean;
  removeError: string | null;
  remove: () => Promise<void>;
}

/**
 * Loads the owner's Tempo status and the records around the given drives.
 * Tempo is optional: every failure leaves the state empty instead of surfacing.
 */
export function useTempo(trips: readonly TripSpan[], enabled: boolean): TempoState {
  const [status, setStatus] = useState<TempoStatus | null>(null);
  const [records, setRecords] = useState<TempoRecord[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [refetchKey, setRefetchKey] = useState(0);

  const windows = tempoWindows(trips);
  const windowKey = windows.map(([from, to]) => `${from}|${to}`).join(',');
  const hasDrives = windows.length > 0;

  useEffect(() => {
    if (!enabled || !hasDrives) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const current = await fetchTempoStatus();
        if (cancelled || !current?.configured) {
          return;
        }
        setStatus(current);
        const chunks = await Promise.all(
          windowKey.split(',').map((pair) => {
            const [from, to] = pair.split('|');
            return listTempoRecords(from, to);
          }),
        );
        if (!cancelled) {
          setRecords(chunks.flat());
        }
      } catch {
        // Tempo is optional; a failure never blocks review.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, hasDrives, windowKey, refetchKey]);

  const sync = useCallback(async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      const next = await syncTempo();
      if (next) {
        setStatus(next);
      }
      setRefetchKey((key) => key + 1);
    } catch (err) {
      setSyncError(describeSyncFailure(err));
      // The server records the failure as `last_error`; reload the status.
      setRefetchKey((key) => key + 1);
    } finally {
      setSyncing(false);
    }
  }, []);

  const remove = useCallback(async () => {
    setRemoving(true);
    setRemoveError(null);
    try {
      const next = await deleteTempoRecords();
      if (next) {
        setStatus(next);
      }
      setRecords([]);
      setRefetchKey((key) => key + 1);
    } catch (err) {
      setRemoveError(
        err instanceof SessionExpiredError
          ? err.message
          : 'Could not remove Tempo data. Please try again.',
      );
    } finally {
      setRemoving(false);
    }
  }, []);

  return { status, records, syncing, syncError, sync, removing, removeError, remove };
}
