import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import {
  loadStudioRead,
  studioReadPaths,
  studioSnapshot,
  subscribeToStudioRead,
  type StudioRead,
  type StudioReads,
} from './studio-cache';

export function useStudioData<K extends StudioRead>(
  key: K | null,
  revalidateOn?: string,
) {
  const subscribe = useCallback(
    (listener: () => void) => subscribeToStudioRead(key, listener),
    [key],
  );
  const getSnapshot = useCallback(() => studioSnapshot(key), [key]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const load = useCallback(
    (force = false) => {
      if (key)
        void loadStudioRead(
          key,
          () => api<StudioReads[K]>(studioReadPaths[key]),
          force,
        );
    },
    [key],
  );
  useEffect(() => {
    load();
  }, [load, snapshot.revision, revalidateOn]);
  useEffect(() => {
    if (!key) return;
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [key, load]);
  const refresh = useCallback(() => load(true), [load]);
  return { ...snapshot, refresh };
}
