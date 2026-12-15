import { useId, useState, type FormEvent } from 'react';
import {
  SessionExpiredError,
  createTrip,
  describeFailure,
  type Trip,
  type TripCategory,
} from '../api';

const CATEGORY_OPTIONS = [
  { value: 'business', label: 'Business' },
  { value: 'commuting', label: 'Commuting' },
  { value: 'personal', label: 'Personal' },
] as const satisfies ReadonlyArray<{ value: TripCategory; label: string }>;

interface AddTripFormProps {
  /** Prefills the vehicle with the one the owner drives most recently. */
  defaultVehicle: string;
  onCreated: (trip: Trip) => void;
  onSessionExpired: () => void;
}

interface FormState {
  date: string;
  start_time: string;
  end_time: string;
  miles: string;
  vehicle: string;
  start_address: string;
  end_address: string;
  category: TripCategory;
  purpose_note: string;
}

function todayLocal(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function emptyForm(vehicle: string): FormState {
  return {
    date: todayLocal(),
    start_time: '',
    end_time: '',
    miles: '',
    vehicle,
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
  onCreated,
  onSessionExpired,
}: AddTripFormProps) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>(() => emptyForm(defaultVehicle));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const panelId = useId();
  const problemId = useId();

  function update(patch: Partial<FormState>) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function toggle() {
    if (!open) {
      setForm((current) =>
        current.vehicle === '' ? { ...current, vehicle: defaultVehicle } : current,
      );
    }
    setOpen(!open);
    setProblem(null);
  }

  function validate():
    | { message: string }
    | { started_at: string; ended_at: string; miles: number } {
    const startedAt = toInstant(form.date, form.start_time);
    if (startedAt === null) {
      return { message: 'Add the date and the time you set off.' };
    }
    // Without an end time, record the drive as starting and ending together.
    let endedAt = form.end_time === '' ? startedAt : toInstant(form.date, form.end_time);
    if (endedAt === null) {
      return { message: 'The end time is not a valid time.' };
    }
    if (Date.parse(endedAt) < Date.parse(startedAt)) {
      // A drive past midnight ends the next day.
      endedAt = new Date(Date.parse(endedAt) + 24 * 60 * 60 * 1000).toISOString();
    }
    const miles = Number.parseFloat(form.miles);
    if (!Number.isFinite(miles) || miles < 0) {
      return { message: 'Add the distance in miles.' };
    }
    if (form.vehicle.trim() === '') {
      return { message: 'Add the vehicle you drove.' };
    }
    return { started_at: startedAt, ended_at: endedAt, miles };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const checked = validate();
    if ('message' in checked) {
      setProblem(checked.message);
      return;
    }

    setSaving(true);
    setProblem(null);
    try {
      const trip = await createTrip({
        vehicle_name: form.vehicle.trim(),
        started_at: checked.started_at,
        ended_at: checked.ended_at,
        distance_miles: Math.round(checked.miles * 10) / 10,
        start_address: emptyToNull(form.start_address),
        end_address: emptyToNull(form.end_address),
        category: form.category,
        purpose_note: emptyToNull(form.purpose_note),
      });
      setForm(emptyForm(form.vehicle.trim()));
      setOpen(false);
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
    <div className="add-trip">
      <button
        type="button"
        className="btn btn--quiet btn--block"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={toggle}
      >
        {open ? 'Cancel adding a drive' : 'Add a missed drive'}
      </button>

      {/* Rendered only while open so its fields never shadow a trip card's;
          what was typed survives in state if the owner closes it. */}
      {open ? (
        <form
          noValidate
          className="trip-card add-trip__form"
          id={panelId}
          onSubmit={(event) => void handleSubmit(event)}
        >
          <h3 className="add-trip__title">Add a missed drive</h3>

          <label className="field">
            <span className="field__label">Date</span>
            <input
              type="date"
              required
              value={form.date}
              onChange={(event) => update({ date: event.target.value })}
            />
          </label>

          <div className="add-trip__row">
            <label className="field">
              <span className="field__label">Set off</span>
              <input
                type="time"
                required
                value={form.start_time}
                onChange={(event) => update({ start_time: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field__label">Arrived (optional)</span>
              <input
                type="time"
                value={form.end_time}
                onChange={(event) => update({ end_time: event.target.value })}
              />
            </label>
          </div>

          <div className="add-trip__row">
            <label className="field">
              <span className="field__label">Miles</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="0.1"
                required
                value={form.miles}
                onChange={(event) => update({ miles: event.target.value })}
              />
            </label>
            <label className="field">
              <span className="field__label">Vehicle</span>
              <input
                type="text"
                required
                value={form.vehicle}
                onChange={(event) => update({ vehicle: event.target.value })}
              />
            </label>
          </div>

          <label className="field">
            <span className="field__label">Start address</span>
            <input
              type="text"
              autoComplete="street-address"
              value={form.start_address}
              onChange={(event) => update({ start_address: event.target.value })}
            />
          </label>
          <label className="field">
            <span className="field__label">End address</span>
            <input
              type="text"
              autoComplete="street-address"
              value={form.end_address}
              onChange={(event) => update({ end_address: event.target.value })}
            />
          </label>

          <div className="chips" role="group" aria-label="Category">
            {CATEGORY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className="chip"
                aria-pressed={form.category === option.value}
                onClick={() =>
                  update({ category: form.category === option.value ? 'unassigned' : option.value })
                }
              >
                {option.label}
              </button>
            ))}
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

          {problem !== null ? (
            <p className="card-alert" id={problemId} role="alert">
              {problem}
            </p>
          ) : null}

          <div className="trip-card__actions">
            <button
              type="submit"
              className="btn btn--primary btn--block"
              disabled={saving}
              aria-describedby={problem !== null ? problemId : undefined}
            >
              {saving ? 'Adding…' : 'Add to review queue'}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
