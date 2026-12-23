import { useMemo, useState } from 'react';
import { ApiError, SessionExpiredError, type Place, type PlaceSuggestion } from '../api';
import { usePlaces } from '../placesContext';
import { shortDay, spotMapsUrl } from '../placeSpots';
import './PlaceSuggestions.css';

const HEADING_ID = 'places-heading';
/** Suggestions shown at first, and added by each "Show more". */
const PAGE = 10;
const MAX_NAME = 80;

function plural(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

interface PlacesScreenProps {
  onBack: () => void;
}

/** The error to show for a failed save: the server's own words when it names a duplicate address. */
function saveError(caught: unknown, fallback: string): string {
  if (caught instanceof ApiError && caught.code === 'duplicate_address' && caught.detail !== null) {
    return caught.detail;
  }
  return fallback;
}

/** The saved place a suggestion shares an address with, if it's still saved. */
function sameAddressPlace(suggestion: PlaceSuggestion, places: readonly Place[]): Place | null {
  if (!suggestion.place_id) return null;
  return places.find((place) => place.id === suggestion.place_id) ?? null;
}

/**
 * Places, opened from Ledger: spots your drives start or end at often that no
 * saved place covers, each with a name and exact address to type, saved
 * together; and the places already saved. A spot with the same address as a
 * saved place is added to that place as another spot instead. A saved place
 * can be removed, with Undo; removing one never changes a drive.
 */
export default function PlacesScreen({ onBack }: PlacesScreenProps) {
  const { places, suggestions, canEdit, create, remove, addPin, removePin } = usePlaces();
  const [shown, setShown] = useState(PAGE);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [addresses, setAddresses] = useState<ReadonlyMap<string, string>>(new Map());
  /** Ticks the owner set by hand; otherwise a row is ticked once it has a name. */
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const [saved, setSaved] = useState<{ places: Place[]; failed: number; undone: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The last spot added to a saved place, for Undo. */
  const [joined, setJoined] = useState<{ place: Place; pinId: string | null; undone: boolean } | null>(null);
  /** The last place removed, kept whole so Undo can put it back. */
  const [removed, setRemoved] = useState<{ place: Place; undone: boolean } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const visible = suggestions.slice(0, shown);
  const rows = visible.map((suggestion) => {
    const name = names.get(suggestion.key) ?? '';
    const address = addresses.get(suggestion.key) ?? suggestion.address ?? '';
    const ticked = ticks.get(suggestion.key) ?? name.trim() !== '';
    return { suggestion, name, address, ticked, joinTo: sameAddressPlace(suggestion, places) };
  });
  const chosen = rows.filter((row) => row.joinTo === null && row.ticked && row.name.trim() !== '');
  const working = saving !== null || busyKey !== null;
  const sortedPlaces = useMemo(() => [...places].sort((a, b) => a.name.localeCompare(b.name)), [places]);

  async function save() {
    const batch = chosen;
    setError(null);
    setSaving({ done: 0, total: batch.length });
    const created: Place[] = [];
    let failed = 0;
    for (const [index, row] of batch.entries()) {
      try {
        created.push(
          await create({
            name: row.name.trim().slice(0, MAX_NAME),
            lat: row.suggestion.lat,
            lng: row.suggestion.lng,
            address: row.address.trim() === '' ? null : row.address.trim(),
          }),
        );
      } catch (caught) {
        if (caught instanceof SessionExpiredError) {
          setError(caught.message);
          break;
        }
        const message = saveError(caught, '');
        if (message !== '') setError(message);
        failed += 1;
      }
      setSaving({ done: index + 1, total: batch.length });
    }
    setSaving(null);
    setSaved({ places: created, failed, undone: false });
  }

  async function undo() {
    if (saved === null) return;
    setSaving({ done: 0, total: saved.places.length });
    let failed = 0;
    for (const place of saved.places) {
      try {
        await remove(place.id);
      } catch {
        failed += 1;
      }
    }
    setSaving(null);
    setSaved({ ...saved, failed, undone: true });
  }

  async function join(suggestion: PlaceSuggestion, place: Place) {
    setError(null);
    setBusyKey(suggestion.key);
    const before = new Set((place.extra_pins ?? []).map((pin) => pin.id));
    try {
      const updated = await addPin(place.id, { lat: suggestion.lat, lng: suggestion.lng });
      const pin = (updated.extra_pins ?? []).find((item) => !before.has(item.id));
      setJoined({ place: updated, pinId: pin?.id ?? null, undone: false });
    } catch (caught) {
      setError(caught instanceof SessionExpiredError ? caught.message : `Couldn't add the spot to ${place.name}. Try again.`);
    } finally {
      setBusyKey(null);
    }
  }

  async function undoJoin() {
    if (joined === null || joined.pinId === null) return;
    setBusyKey('join');
    try {
      await removePin(joined.place.id, joined.pinId);
      setJoined({ ...joined, undone: true });
    } catch {
      setError(`Couldn't take the spot off ${joined.place.name}. Try again.`);
    } finally {
      setBusyKey(null);
    }
  }

  async function removePlace(place: Place) {
    setError(null);
    setBusyKey(place.id);
    try {
      await remove(place.id);
      setRemoved({ place, undone: false });
    } catch (caught) {
      setError(caught instanceof SessionExpiredError ? caught.message : `Couldn't remove ${place.name}. Try again.`);
    } finally {
      setBusyKey(null);
    }
  }

  async function undoRemove() {
    if (removed === null) return;
    const { place } = removed;
    setBusyKey('remove');
    try {
      const restored = await create({
        name: place.name,
        lat: place.lat,
        lng: place.lng,
        radius_m: place.radius_m,
        address: place.address,
        suggested_category: place.suggested_category,
      });
      for (const pin of place.extra_pins ?? []) {
        await addPin(restored.id, { lat: pin.lat, lng: pin.lng, radius_m: pin.radius_m });
      }
      setRemoved({ place, undone: true });
    } catch (caught) {
      setError(saveError(caught, `Couldn't put ${place.name} back. Try again.`));
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="places" aria-labelledby={HEADING_ID}>
      <div className="page-head places__head">
        <button type="button" className="places__back" onClick={onBack}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
          Ledger
        </button>
        <h1 id={HEADING_ID}>Places</h1>
        <p className="page-head__summary">
          {plural(places.length, 'saved place')} · {suggestions.length} suggested from your drives
        </p>
      </div>

      <div className="places__grid">
        <div className="card places__card">
          <div className="places__card-head">
            <h2 className="places__subhead">Suggested</h2>
            <span className="places__aside">Most drives first</span>
          </div>
          {saved !== null ? (
            <div className="places__status" role="status">
              <p>
                {saved.undone
                  ? `Removed ${plural(saved.places.length - saved.failed, 'place')} again.`
                  : `Saved ${plural(saved.places.length, 'place')}.`}
                {saved.failed > 0 ? ` ${plural(saved.failed, 'place')} couldn't be changed; try again.` : ''}
              </p>
              {!saved.undone && saved.places.length > 0 ? (
                <button type="button" className="btn btn--quiet" disabled={working} onClick={() => void undo()}>
                  Undo
                </button>
              ) : null}
            </div>
          ) : null}
          {joined !== null ? (
            <div className="places__status" role="status">
              <p>
                {joined.undone
                  ? `Took that spot off ${joined.place.name} again.`
                  : `Added that spot to ${joined.place.name}. Drives there now show ${joined.place.name}.`}
              </p>
              {!joined.undone && joined.pinId !== null ? (
                <button type="button" className="btn btn--quiet" disabled={working} onClick={() => void undoJoin()}>
                  Undo
                </button>
              ) : null}
            </div>
          ) : null}
          {error !== null ? (
            <p className="card-alert" role="alert">
              {error}
            </p>
          ) : null}

          {rows.length === 0 ? (
            <p className="places__note">
              No suggestions right now. Spots show up here once 3 or more of your drives start or end there.
            </p>
          ) : (
            <>
              <p className="places__note">Type the name and exact address, then save the ticked ones.</p>
              <ul className="places__list">
                {rows.map(({ suggestion, name, address, ticked, joinTo }) => {
                  const id = `spot-row-${suggestion.key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
                  const others = suggestion.other_addresses.filter((text) => text !== address);
                  if (joinTo !== null) {
                    return (
                      <li key={suggestion.key} className="places__row places__row--join">
                        <span className="places__check" aria-hidden="true" />
                        <div className="places__meta">
                          <p className="places__count">{plural(suggestion.drive_count, 'drive')}</p>
                          <p className="places__last">last {shortDay(suggestion.last_at)}</p>
                          <a href={spotMapsUrl(suggestion)} target="_blank" rel="noopener noreferrer">
                            Open in Maps
                          </a>
                        </div>
                        <div className="places__join">
                          <p className="places__join-text">
                            Same address as <strong>{joinTo.name}</strong>
                            {suggestion.address ? ` (${suggestion.address})` : ''}. Add this spot to {joinTo.name}?
                          </p>
                          <button
                            type="button"
                            className="btn btn--quiet"
                            disabled={working || !canEdit}
                            onClick={() => void join(suggestion, joinTo)}
                          >
                            {busyKey === suggestion.key ? 'Adding…' : `Add to ${joinTo.name}`}
                          </button>
                        </div>
                      </li>
                    );
                  }
                  return (
                    <li key={suggestion.key} className="places__row">
                      <input
                        type="checkbox"
                        className="places__check"
                        checked={ticked}
                        disabled={working || !canEdit}
                        aria-label={`Save ${name.trim() || address || 'this spot'} as a place`}
                        onChange={() => setTicks((current) => new Map(current).set(suggestion.key, !ticked))}
                      />
                      <div className="places__meta">
                        <p className="places__count">{plural(suggestion.drive_count, 'drive')}</p>
                        <p className="places__last">last {shortDay(suggestion.last_at)}</p>
                        <a href={spotMapsUrl(suggestion)} target="_blank" rel="noopener noreferrer">
                          Open in Maps
                        </a>
                      </div>
                      <label className="field places__name" htmlFor={`${id}-name`}>
                        <span className="field__label">Name</span>
                        <input
                          id={`${id}-name`}
                          type="text"
                          maxLength={MAX_NAME}
                          autoComplete="off"
                          placeholder="Type a name"
                          disabled={working}
                          value={name}
                          onChange={(event) =>
                            setNames((current) => new Map(current).set(suggestion.key, event.target.value))
                          }
                        />
                      </label>
                      <div className="places__address">
                        <label className="field" htmlFor={`${id}-address`}>
                          <span className="field__label">Exact address</span>
                          <input
                            id={`${id}-address`}
                            type="text"
                            maxLength={500}
                            autoComplete="off"
                            disabled={working}
                            value={address}
                            onChange={(event) =>
                              setAddresses((current) => new Map(current).set(suggestion.key, event.target.value))
                            }
                          />
                        </label>
                        {others.length > 0 ? (
                          <p className="places__others">Also logged as {others.join(' · ')}</p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="places__actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={working || !canEdit || chosen.length === 0}
                  onClick={() => void save()}
                >
                  {saving !== null ? `Saving… ${saving.done} of ${saving.total}` : `Save ${plural(chosen.length, 'place')}`}
                </button>
                {suggestions.length > shown ? (
                  <button type="button" className="btn btn--quiet" onClick={() => setShown((count) => count + PAGE)}>
                    Show {Math.min(PAGE, suggestions.length - shown)} more
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>

        <div className="card places__card places__saved">
          <h2 className="places__subhead">Saved ({places.length})</h2>
          {removed !== null ? (
            <div className="places__status" role="status">
              <p>
                {removed.undone
                  ? `Put ${removed.place.name} back.`
                  : `Removed ${removed.place.name}. Your drives keep their addresses.`}
              </p>
              {!removed.undone ? (
                <button type="button" className="btn btn--quiet" disabled={working} onClick={() => void undoRemove()}>
                  Undo
                </button>
              ) : null}
            </div>
          ) : null}
          {sortedPlaces.length === 0 ? (
            <p className="places__note">No saved places yet.</p>
          ) : (
            <ul className="places__saved-list">
              {sortedPlaces.map((place) => {
                const spots = 1 + (place.extra_pins?.length ?? 0);
                return (
                  <li key={place.id} className="places__saved-row">
                    <div className="places__saved-text">
                      <span className="places__saved-name">
                        {place.name}
                        {spots > 1 ? <span className="places__saved-spots"> · {spots} spots</span> : null}
                      </span>
                      {place.address !== null ? <span className="places__saved-address">{place.address}</span> : null}
                    </div>
                    {canEdit ? (
                      <button
                        type="button"
                        className="btn btn--ghost places__remove"
                        disabled={working}
                        aria-label={`Remove ${place.name}`}
                        onClick={() => void removePlace(place)}
                      >
                        {busyKey === place.id ? 'Removing…' : 'Remove'}
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
