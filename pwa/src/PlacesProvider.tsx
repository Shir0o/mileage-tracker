import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  addPlacePin,
  createPlace,
  deletePlace,
  deletePlacePin,
  dismissPlaceSuggestion,
  listPlaceSuggestions,
  listPlaces,
  updatePlace,
  type CreatePlacePayload,
  type Place,
  type PlaceSuggestion,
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
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  /** Bumped to read the suggestions again; places changing does it too. */
  const [suggestionsVersion, setSuggestionsVersion] = useState(0);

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

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => listPlaceSuggestions())
      .then((loaded) => {
        if (!cancelled && Array.isArray(loaded)) {
          setSuggestions(loaded);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [suggestionsVersion]);

  const refreshSuggestions = useCallback(() => setSuggestionsVersion((version) => version + 1), []);

  const create = useCallback(async (payload: CreatePlacePayload) => {
    const place = await createPlace(payload);
    setPlaces((current) => [...current.filter((item) => item.id !== place.id), place].sort(byName));
    refreshSuggestions();
    return place;
  }, [refreshSuggestions]);

  const update = useCallback(async (id: string, payload: UpdatePlacePayload) => {
    const place = await updatePlace(id, payload);
    setPlaces((current) => current.map((item) => (item.id === id ? place : item)).sort(byName));
    return place;
  }, []);

  const remove = useCallback(async (id: string) => {
    await deletePlace(id);
    setPlaces((current) => current.filter((item) => item.id !== id));
    refreshSuggestions();
  }, [refreshSuggestions]);

  const addPin = useCallback(
    async (id: string, pin: { lat: number; lng: number; radius_m?: number }) => {
      const place = await addPlacePin(id, pin);
      setPlaces((current) => current.map((item) => (item.id === id ? place : item)));
      refreshSuggestions();
      return place;
    },
    [refreshSuggestions],
  );

  const removePin = useCallback(
    async (id: string, pinId: string) => {
      await deletePlacePin(id, pinId);
      setPlaces((current) =>
        current.map((item) =>
          item.id === id ? { ...item, extra_pins: (item.extra_pins ?? []).filter((pin) => pin.id !== pinId) } : item,
        ),
      );
      refreshSuggestions();
    },
    [refreshSuggestions],
  );

  const dismiss = useCallback(async (suggestion: PlaceSuggestion) => {
    await dismissPlaceSuggestion(suggestion.lat, suggestion.lng);
    setSuggestions((current) => current.filter((item) => item.key !== suggestion.key));
  }, []);

  const value = useMemo<PlacesValue>(
    () => ({
      places,
      canEdit: true,
      create,
      update,
      remove,
      addPin,
      removePin,
      suggestions,
      dismiss,
      refreshSuggestions,
    }),
    [places, create, update, remove, addPin, removePin, suggestions, dismiss, refreshSuggestions],
  );
  return <PlacesContext.Provider value={value}>{children}</PlacesContext.Provider>;
}
