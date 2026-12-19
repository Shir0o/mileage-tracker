import { createContext, useContext } from 'react';
import type { CreatePlacePayload, Place, UpdatePlacePayload } from './api';

export interface PlacesValue {
  places: readonly Place[];
  /** False outside a PlacesProvider: place names still show, but nothing can be saved. */
  canEdit: boolean;
  create: (payload: CreatePlacePayload) => Promise<Place>;
  update: (id: string, payload: UpdatePlacePayload) => Promise<Place>;
  remove: (id: string) => Promise<void>;
}

const unavailable = () => Promise.reject(new Error('Saved places are not available.'));

export const PlacesContext = createContext<PlacesValue>({
  places: [],
  canEdit: false,
  create: unavailable,
  update: unavailable,
  remove: unavailable,
});

export function usePlaces(): PlacesValue {
  return useContext(PlacesContext);
}
