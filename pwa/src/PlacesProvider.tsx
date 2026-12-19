import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  createPlace,
  deletePlace,
  listPlaces,
  updatePlace,
  type CreatePlacePayload,
  type Place,
  type UpdatePlacePayload,
} from './api';
import { PlacesContext, type PlacesValue } from './placesContext';

function byName(a: Place, b: Place): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

/**
 * Loads the owner's saved places once and keeps them current after edits.
 * Places are optional: a failed load leaves the list empty and says nothing.
 */
export default function PlacesProvider({ children }: { children: ReactNode }) {
  const [places, setPlaces] = useState<Place[]>([]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => listPlaces())
      .then((loaded) => {
        if (!cancelled && Array.isArray(loaded)) {
          setPlaces(loaded);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const create = useCallback(async (payload: CreatePlacePayload) => {
    const place = await createPlace(payload);
    setPlaces((current) => [...current.filter((item) => item.id !== place.id), place].sort(byName));
    return place;
  }, []);

  const update = useCallback(async (id: string, payload: UpdatePlacePayload) => {
    const place = await updatePlace(id, payload);
    setPlaces((current) => current.map((item) => (item.id === id ? place : item)).sort(byName));
    return place;
  }, []);

  const remove = useCallback(async (id: string) => {
    await deletePlace(id);
    setPlaces((current) => current.filter((item) => item.id !== id));
  }, []);

  const value = useMemo<PlacesValue>(
    () => ({ places, canEdit: true, create, update, remove }),
    [places, create, update, remove],
  );
  return <PlacesContext.Provider value={value}>{children}</PlacesContext.Provider>;
}
