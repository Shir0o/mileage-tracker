import { useState } from 'react';
import type { Trip } from '../api';
import AddTripForm from './AddTripForm';

interface AddTripScreenProps {
  /** The vehicle to prefill; empty until the owner has driven or added one this visit. */
  defaultVehicle: string;
  /** A drive was saved; it now waits in the review queue. */
  onCreated: (trip: Trip) => void;
}

/** The "Add trip" tab: owns the page title and hosts the missed-drive form. */
export default function AddTripScreen({ defaultVehicle, onCreated }: AddTripScreenProps) {
  const [sessionExpired, setSessionExpired] = useState(false);

  return (
    <section className="add-trip-screen" aria-labelledby="add-trip-heading">
      <h1 id="add-trip-heading">Add a missed drive</h1>
      {sessionExpired ? (
        <div className="state state--session" role="alert">
          <h3>Session expired</h3>
          <p>Your Cloudflare Access session has ended. Reload the page to sign in again.</p>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </div>
      ) : (
        <AddTripForm
          defaultVehicle={defaultVehicle}
          onCreated={onCreated}
          onSessionExpired={() => setSessionExpired(true)}
        />
      )}
    </section>
  );
}
