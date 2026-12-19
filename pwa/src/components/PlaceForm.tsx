import { useState, type FormEvent } from 'react';
import type { PlaceCategory } from '../api';

interface PlaceFormProps {
  /** Unique per form on screen; ties labels to inputs. */
  idPrefix: string;
  mode: 'create' | 'edit';
  initialName: string;
  initialCategory: PlaceCategory | null;
  busy: boolean;
  error: string | null;
  onSave: (name: string, category: PlaceCategory | null) => void;
  onCancel: () => void;
  /** Edit only: remove the place (the caller confirms). */
  onDelete?: () => void;
}

/** First part of a street address, before the first comma: a handy starting name. */
export function nameFromAddress(address: string | null | undefined): string {
  return (address ?? '').split(',')[0].trim();
}

/** The inline "Save as place" / "Edit place" form on the drive card. */
export default function PlaceForm({
  idPrefix,
  mode,
  initialName,
  initialCategory,
  busy,
  error,
  onSave,
  onCancel,
  onDelete,
}: PlaceFormProps) {
  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState<PlaceCategory | ''>(initialCategory ?? '');
  const trimmed = name.trim();
  const invalid = trimmed === '' || trimmed.length > 80;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!invalid && !busy) {
      onSave(trimmed, category === '' ? null : category);
    }
  }

  return (
    <form className="place-form" onSubmit={submit} aria-label={mode === 'create' ? 'Save place' : 'Edit place'}>
      <label className="field" htmlFor={`${idPrefix}-name`}>
        <span className="field__label">Place name</span>
        <input
          id={`${idPrefix}-name`}
          type="text"
          maxLength={80}
          enterKeyHint="done"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Home or Northgate Clinic (client)"
        />
      </label>
      <label className="field" htmlFor={`${idPrefix}-category`}>
        <span className="field__label">Suggest a category for drives that end here</span>
        <select
          id={`${idPrefix}-category`}
          value={category}
          onChange={(event) => setCategory(event.target.value as PlaceCategory | '')}
        >
          <option value="">None</option>
          <option value="business">Business</option>
          <option value="commuting">Commute</option>
          <option value="personal">Personal</option>
        </select>
      </label>
      {error !== null ? (
        <p className="card-alert" role="alert">
          {error}
        </p>
      ) : null}
      <div className="place-form__actions">
        <button type="submit" className="btn btn--primary place-form__btn" disabled={busy || invalid}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn btn--quiet place-form__btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        {mode === 'edit' && onDelete !== undefined ? (
          <button type="button" className="place-form__delete" disabled={busy} onClick={onDelete}>
            Delete place
          </button>
        ) : null}
      </div>
    </form>
  );
}
