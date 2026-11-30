import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useWorkspaceApi } from './api';
import {
  loadStudioRead,
  studioReadPaths,
  studioSnapshot,
  subscribeToStudioRead,
  type StudioRead,
  type StudioReads,
} from './studio-cache';
import { useWorkspace } from './workspace';

export function useStudioData<K extends StudioRead>(
  key: K | null,
  revalidateOn?: string,
) {
  const { id } = useWorkspace();
  const { api } = useWorkspaceApi();
  const subscribe = useCallback(
    (listener: () => void) => subscribeToStudioRead(id, key, listener),
    [id, key],
  );
  const getSnapshot = useCallback(() => studioSnapshot(id, key), [id, key]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  const load = useCallback(
    (force = false) => {
      if (key)
        void loadStudioRead(
          id,
          key,
          () => api<StudioReads[K]>(studioReadPaths[key]),
          force,
        );
    },
    [api, id, key],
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
