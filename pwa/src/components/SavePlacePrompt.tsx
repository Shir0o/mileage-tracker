import { useState } from 'react';
import { SessionExpiredError, type Place, type Trip } from '../api';
import { usePlaces } from '../placesContext';
import { spotMapsUrl, suggestionForStop } from '../placeSpots';
import './PlaceSuggestions.css';

const MAX_NAME = 80;

interface SavePlacePromptProps {
  trip: Trip;
  /** The end address as edited on the card. */
  endAddress?: string;
  onSessionExpired?: () => void;
}

/**
 * On the drive card: when the drive ends at a spot you've stopped at often
 * and haven't saved, asks to save it, with the name and exact address typed
 * in. Not now hides it for this drive; Never here stops asking about the spot.
 */
export default function SavePlacePrompt({ trip, endAddress, onSessionExpired }: SavePlacePromptProps) {
  const { places, suggestions, canEdit, create, remove, dismiss } = usePlaces();
  const suggestion = suggestionForStop(trip, 'end', suggestions, places, endAddress);
  const [hidden, setHidden] = useState(false);
  const [name, setName] = useState('');
  const [address, setAddress] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ place: Place; drives: number; undone: boolean } | null>(null);

  if (!canEdit) {
    return null;
  }

  if (saved !== null) {
    return (
      <div className="spot-prompt spot-prompt--done" role="status">
        <p className="spot-prompt__done">
          {saved.undone
            ? `Removed ${saved.place.name} again.`
            : `Saved ${saved.place.name}. Its ${saved.drives} drives now show its name.`}
        </p>
        {!saved.undone ? (
          <button
            type="button"
            className="btn btn--quiet spot-prompt__undo"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              remove(saved.place.id)
                .then(() => setSaved({ ...saved, undone: true }))
                .catch(() => setError("Couldn't remove the place. Try again."))
                .finally(() => setBusy(false));
            }}
          >
            Undo
          </button>
        ) : null}
        {error !== null ? <p className="card-alert">{error}</p> : null}
      </div>
    );
  }

  if (suggestion === null || hidden) {
    return null;
  }

  const addressValue = address ?? suggestion.address ?? '';
  const trimmedName = name.trim();
  const idBase = `spot-${trip.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

  function fail(caught: unknown, message: string) {
    if (caught instanceof SessionExpiredError) {
      onSessionExpired?.();
    } else {
      setError(message);
    }
  }

  async function save() {
    if (suggestion === null || trimmedName === '') return;
    setBusy(true);
    setError(null);
    try {
      const place = await create({
        name: trimmedName.slice(0, MAX_NAME),
        lat: suggestion.lat,
        lng: suggestion.lng,
        address: addressValue.trim() === '' ? null : addressValue.trim(),
      });
      setSaved({ place, drives: suggestion.drive_count, undone: false });
    } catch (caught) {
      fail(caught, "Couldn't save the place. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function never() {
    if (suggestion === null) return;
    setBusy(true);
    setError(null);
    try {
      await dismiss(suggestion);
    } catch (caught) {
      fail(caught, "Couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="spot-prompt" aria-labelledby={`${idBase}-title`}>
      <p className="spot-prompt__title" id={`${idBase}-title`}>
        You've stopped here {suggestion.drive_count} times. Save as a Place?
      </p>
      <div className="spot-prompt__fields">
        <label className="field spot-prompt__name" htmlFor={`${idBase}-name`}>
          <span className="field__label">Name</span>
          <input
            id={`${idBase}-name`}
            type="text"
            maxLength={MAX_NAME}
            autoComplete="off"
            placeholder="e.g. SAC or Northgate Clinic"
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field spot-prompt__address" htmlFor={`${idBase}-address`}>
          <span className="field__label">Exact address</span>
          <input
            id={`${idBase}-address`}
            type="text"
            maxLength={500}
            autoComplete="off"
            value={addressValue}
            disabled={busy}
            onChange={(event) => setAddress(event.target.value)}
          />
        </label>
      </div>
      {error !== null ? (
        <p className="card-alert" role="alert">
          {error}
        </p>
      ) : null}
      <div className="spot-prompt__actions">
        <button
          type="button"
          className="btn btn--primary spot-prompt__save"
          disabled={busy || trimmedName === ''}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Save place'}
        </button>
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => setHidden(true)}>
          Not now
        </button>
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void never()}>
          Never here
        </button>
        <a className="spot-prompt__maps" href={spotMapsUrl(suggestion)} target="_blank" rel="noopener noreferrer">
          Open in Maps
        </a>
      </div>
    </section>
  );
}
