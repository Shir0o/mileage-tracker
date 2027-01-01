import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import './AddTripForm.css';
import { labelFor } from '../places';
import { usePlaces } from '../placesContext';
import { OTHER_VEHICLE, normalizeVehicle, vehicleChoices } from '../vehicles';
import NoticeAtCollection from './NoticeAtCollection';
import {
  prefillFromTrip,
  suggestTrips,
  suggestionLabel,
} from '../tripSuggestions';
import {
  SessionExpiredError,
  createTrip,
  describeFailure,
  type Trip,
  type TripCategory,
} from '../api';

const CATEGORY_OPTIONS: ReadonlyArray<{ value: TripCategory; label: string; icon: ReactNode }> = [
  {
    value: 'business',
    label: 'Business',
    icon: (
      <>
        <rect x="3" y="7" width="18" height="13" rx="2" />
        <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
      </>
    ),
  },
  {
    value: 'commuting',
    label: 'Commute',
    icon: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  },
  {
    value: 'personal',
    label: 'Personal',
    icon: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  },
];

interface AddTripFormProps {
  /** Prefills the vehicle with the one the owner drives most recently. */
  defaultVehicle: string;
  /** Vehicle names from existing trips, most recent first; offered in the picker. */
  knownVehicles?: string[];
  /** Recent trips for the suggestion prefill search. */
  pastTrips?: Trip[];
  onCreated: (trip: Trip) => void;
  onSessionExpired: () => void;
}

interface FormState {
  date: string;
  start_time: string;
  end_time: string;
  miles: string;
  start_address: string;
  end_address: string;
  category: TripCategory;
  purpose_note: string;
}

type FieldName = 'date' | 'start_time' | 'end_time' | 'miles' | 'vehicle';

function todayLocal(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function emptyForm(): FormState {
  return {
    date: todayLocal(),
    start_time: '',
    end_time: '',
    miles: '',
    start_address: '',
    end_address: '',
    category: 'unassigned',
    purpose_note: '',
  };
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Local date + time → UTC ISO string, or null when either part is missing. */
function toInstant(date: string, time: string): string | null {
  if (date === '' || time === '') {
    return null;
  }
  const parsed = new Date(`${date}T${time}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * "Add a missed drive": for the day the phone did not record a trip. The drive
 * goes into the review queue like any captured one, marked as entered by hand.
 */
export default function AddTripForm({
  defaultVehicle,
  knownVehicles = [],
  pastTrips = [],
  onCreated,
  onSessionExpired,
}: AddTripFormProps) {
  const { places } = usePlaces();
  const [form, setForm] = useState<FormState>(() => emptyForm());
  // Until the owner picks, follow the default; once they do, their choice sticks.
  const [picked, setPicked] = useState<string | null>(null);
  const [otherText, setOtherText] = useState('');
  const choices = vehicleChoices(knownVehicles, defaultVehicle);
  const hasOptions = choices.options.length > 0;
  const selectValue = picked ?? choices.selected;
  const typing = !hasOptions || selectValue === OTHER_VEHICLE;
  const vehicle = typing ? otherText : selectValue;
  const [problem, setProblem] = useState<string | null>(null);
  const [invalidFields, setInvalidFields] = useState<FieldName[]>([]);
  const [saving, setSaving] = useState(false);
  const [suggestionQuery, setSuggestionQuery] = useState('');
  const suggestions = suggestTrips(pastTrips, suggestionQuery, places);
  const categoryId = useId();
  const problemId = useId();
  const fieldRefs = useRef<Partial<Record<FieldName, HTMLElement | null>>>({});

  function isInvalid(field: FieldName): boolean {
    return invalidFields.includes(field);
  }

  function clearInvalid(field: FieldName) {
    setInvalidFields((current) =>
      current.includes(field) ? current.filter((name) => name !== field) : current,
    );
  }

  function update(patch: Partial<FormState>) {
    setForm((current) => ({ ...current, ...patch }));
    if ('date' in patch) clearInvalid('date');
    if ('start_time' in patch) clearInvalid('start_time');
    if ('end_time' in patch) clearInvalid('end_time');
    if ('miles' in patch) clearInvalid('miles');
  }

  function ariaInvalid(invalid: boolean): 'true' | undefined {
    return invalid ? 'true' : undefined;
  }

  function validate():
    | { message: string; fields: FieldName[] }
    | { started_at: string; ended_at: string; miles: number } {
    const errors: Array<{ field: FieldName; message: string }> = [];
    const addError = (field: FieldName, message: string) => {
      if (!errors.some((error) => error.field === field)) {
        errors.push({ field, message });
      }
    };

    if (form.date.trim() === '') {
      addError('date', 'Enter the date of the drive.');
    }
    if (form.start_time.trim() === '') {
      addError('start_time', 'Enter the time you set off.');
    }
    const startedAt = toInstant(form.date, form.start_time);
    if (form.date.trim() !== '' && form.start_time.trim() !== '' && startedAt === null) {
      addError('start_time', 'Enter the time you set off.');
    }

    // Without an end time, record the drive as starting and ending together.
    let endedAt: string | null = startedAt;
    if (form.end_time.trim() !== '') {
      endedAt = toInstant(form.date, form.end_time);
      if (endedAt === null) {
        addError('end_time', 'The end time is not a valid time.');
      }
    }

    const miles = Number.parseFloat(form.miles);
    if (form.miles.trim() === '' || !Number.isFinite(miles) || miles <= 0) {
      addError('miles', 'Enter miles greater than 0.');
    }
    if (vehicle.trim() === '') {
      addError('vehicle', 'Enter the vehicle you drove.');
    }

    if (errors.length > 0) {
      return {
        message: errors[0].message,
        fields: errors.map((error) => error.field),
      };
    }
    if (startedAt === null || endedAt === null) {
      // Defensive: the checks above catch every way either instant can be missing.
      return { message: 'Enter the time you set off.', fields: ['start_time'] };
    }
    if (Date.parse(endedAt) < Date.parse(startedAt)) {
      // A drive past midnight ends the next day.
      endedAt = new Date(Date.parse(endedAt) + 24 * 60 * 60 * 1000).toISOString();
    }
    return { started_at: startedAt, ended_at: endedAt, miles };
  }

  function applySuggestion(trip: Trip) {
    const prefill = prefillFromTrip(trip);
    setForm({
      date: prefill.date,
      start_time: prefill.start_time,
      end_time: prefill.end_time,
      miles: prefill.miles,
      start_address: prefill.start_address,
      end_address: prefill.end_address,
      category: prefill.category,
      purpose_note: prefill.purpose_note,
    });
    if (hasOptions) {
      const match = choices.options.find(
        (name) => normalizeVehicle(name) === normalizeVehicle(prefill.vehicle_name),
      );
      if (match !== undefined) {
        setPicked(match);
        setOtherText('');
      } else {
        setPicked(OTHER_VEHICLE);
        setOtherText(prefill.vehicle_name);
      }
    } else {
      setOtherText(prefill.vehicle_name);
    }
    setProblem(null);
    setInvalidFields([]);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = validate();
    if ('message' in checked) {
      setProblem(checked.message);
      setInvalidFields(checked.fields);
      fieldRefs.current[checked.fields[0]]?.focus();
      return;
    }

    setSaving(true);
    setProblem(null);
    setInvalidFields([]);
    try {
      const trip = await createTrip({
        vehicle_name: vehicle.trim(),
        started_at: checked.started_at,
        ended_at: checked.ended_at,
        distance_miles: Math.round(checked.miles * 10) / 10,
        start_address: emptyToNull(form.start_address),
        end_address: emptyToNull(form.end_address),
        category: form.category,
        purpose_note: emptyToNull(form.purpose_note),
      });
      setForm(emptyForm());
      setPicked(null);
      setOtherText('');
      onCreated(trip);
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        onSessionExpired();
      } else {
        setProblem(describeFailure('create'));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      noValidate
      className={pastTrips.length > 0 ? 'add-trip add-trip--with-suggestions' : 'add-trip'}
      onSubmit={(event) => void handleSubmit(event)}
    >
      <NoticeAtCollection compact />
      <div
        className={
          pastTrips.length > 0
            ? 'card add-trip__card add-trip__card--with-suggestions'
            : 'card add-trip__card'
        }
      >
        {pastTrips.length > 0 ? (
          <div className="add-trip__suggestions">
            <label className="field">
              <span className="field__label">Prefill from a past drive</span>
              <input
                type="search"
                value={suggestionQuery}
                onChange={(event) => setSuggestionQuery(event.target.value)}
                placeholder="Search place, address, note, category, date or time"
              />
            </label>
            {suggestions.length > 0 ? (
              <ul className="suggestion-list" aria-label="Past drive suggestions">
                {suggestions.map((trip) => (
                  <li key={trip.id}>
                    <button
                      type="button"
                      className="suggestion-item"
                      onClick={() => applySuggestion(trip)}
                    >
                      <span className="suggestion-item__meta">
                        {suggestionLabel(trip)} · {trip.category} ·{' '}
                        {trip.distance_miles} mi
                      </span>
                      <span
                        className="suggestion-item__route"
                        title={`${trip.start_address || 'Unknown start'} → ${trip.end_address || 'Unknown end'}`}
                      >
                        {labelFor(trip, 'start', places).name ?? 'Unknown start'} →{' '}
                        {labelFor(trip, 'end', places).name ?? 'Unknown end'}
                      </span>
                      {trip.purpose_note ? (
                        <span className="suggestion-item__note">{trip.purpose_note}</span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="suggestion-empty">No matching past drives.</p>
            )}
          </div>
        ) : null}
        <div className="add-trip__row add-trip__row--3">
          <label className="field">
            <span className="field__label">Date</span>
            <input
              type="date"
              aria-required="true"
              aria-invalid={ariaInvalid(isInvalid('date'))}
              ref={(element) => {
                fieldRefs.current.date = element;
              }}
              value={form.date}
              onChange={(event) => update({ date: event.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">Set off</span>
            <input
              type="time"
              aria-required="true"
              aria-invalid={ariaInvalid(isInvalid('start_time'))}
              ref={(element) => {
                fieldRefs.current.start_time = element;
              }}
              value={form.start_time}
              onChange={(event) => update({ start_time: event.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">Arrived (optional)</span>
            <input
              type="time"
              aria-invalid={ariaInvalid(isInvalid('end_time'))}
              ref={(element) => {
                fieldRefs.current.end_time = element;
              }}
              value={form.end_time}
              onChange={(event) => update({ end_time: event.target.value })}
            />
          </label>
        </div>

        <div className="add-trip__route">
          <svg width="14" height="92" viewBox="0 0 14 92" aria-hidden="true" focusable="false">
            <circle cx="7" cy="6" r="5" fill="none" stroke="currentColor" strokeWidth="2" />
            <line
              x1="7"
              y1="13"
              x2="7"
              y2="79"
              stroke="var(--progress-track)"
              strokeWidth="2"
              strokeDasharray="3 4"
            />
            <circle cx="7" cy="86" r="6" fill="currentColor" />
          </svg>
          <div className="add-trip__stops">
            <label className="field">
              <span className="field__label">From</span>
              <input
                type="text"
                autoComplete="street-address"
                placeholder="Start address"
                value={form.start_address}
                onChange={(event) => update({ start_address: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field__label">To</span>
              <input
                type="text"
                autoComplete="street-address"
                placeholder="Destination"
                value={form.end_address}
                onChange={(event) => update({ end_address: event.target.value })}
              />
            </label>
          </div>
        </div>

        <div className="add-trip__row add-trip__row--2">
          <label className="field">
            <span className="field__label">Miles</span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.1"
              aria-required="true"
              aria-invalid={ariaInvalid(isInvalid('miles'))}
              ref={(element) => {
                fieldRefs.current.miles = element;
              }}
              placeholder="0.0"
              className="add-trip__miles"
              value={form.miles}
              onChange={(event) => update({ miles: event.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">Vehicle</span>
            {hasOptions ? (
              <select
                aria-required="true"
                aria-invalid={ariaInvalid(isInvalid('vehicle') && !typing)}
                ref={(element) => {
                  fieldRefs.current.vehicle = element;
                }}
                value={selectValue}
                onChange={(event) => {
                  setPicked(event.target.value);
                  clearInvalid('vehicle');
                }}
              >
                {selectValue === '' ? <option value="">Choose a vehicle</option> : null}
                {choices.options.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                <option value={OTHER_VEHICLE}>Other...</option>
              </select>
            ) : (
              <input
                type="text"
                aria-required="true"
                aria-invalid={ariaInvalid(isInvalid('vehicle'))}
                ref={(element) => {
                  fieldRefs.current.vehicle = element;
                }}
                placeholder="e.g. Honda Civic"
                value={otherText}
                onChange={(event) => {
                  setOtherText(event.target.value);
                  clearInvalid('vehicle');
                }}
              />
            )}
          </label>
          {hasOptions && typing ? (
            <label className="field">
              <span className="field__label">Other vehicle</span>
              <input
                type="text"
                aria-required="true"
                aria-invalid={ariaInvalid(isInvalid('vehicle'))}
                ref={(element) => {
                  fieldRefs.current.vehicle = element;
                }}
                placeholder="e.g. Honda Civic"
                value={otherText}
                onChange={(event) => {
                  setOtherText(event.target.value);
                  clearInvalid('vehicle');
                }}
              />
            </label>
          ) : null}
        </div>

        <label className="field">
          <span className="field__label">Purpose note</span>
          <input
            type="text"
            value={form.purpose_note}
            onChange={(event) => update({ purpose_note: event.target.value })}
            placeholder={
              form.category === 'business' ? 'Who or what was it for?' : 'e.g. Client site visit'
            }
          />
        </label>
      </div>

      <p className="label add-trip__prompt" id={categoryId}>
        This drive was…
      </p>
      <div className="category-tiles" role="group" aria-labelledby={categoryId}>
        {CATEGORY_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className="category-tile"
            aria-pressed={form.category === option.value}
            onClick={() =>
              update({ category: form.category === option.value ? 'unassigned' : option.value })
            }
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              {option.icon}
            </svg>
            <span>{option.label}</span>
          </button>
        ))}
      </div>

      {problem !== null ? (
        <p className="card-alert" id={problemId} role="alert">
          {problem}
        </p>
      ) : null}

      <button
        type="submit"
        className="btn btn--primary btn--block add-trip__submit"
        disabled={saving}
        aria-describedby={problem !== null ? problemId : undefined}
      >
        {saving ? 'Adding…' : 'Add to review queue'}
      </button>
    </form>
  );
}
