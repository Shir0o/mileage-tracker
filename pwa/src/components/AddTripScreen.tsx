import { useEffect, useState } from 'react';
import { listTrips, type Trip } from '../api';
import { knownVehicles } from '../vehicles';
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
  const [vehicles, setVehicles] = useState<string[]>([]);
  const [pastTrips, setPastTrips] = useState<Trip[]>([]);

  // Best effort: without the list the form falls back to a free-text vehicle.
  useEffect(() => {
    let cancelled = false;
    listTrips({ limit: 200 })
      .then((response) => {
        if (!cancelled) {
          setVehicles(knownVehicles(response.trips));
          setPastTrips(response.trips);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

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
          knownVehicles={vehicles}
          pastTrips={pastTrips}
          onCreated={onCreated}
          onSessionExpired={() => setSessionExpired(true)}
        />
      )}
    </section>
  );
}
