import type {
  Audience,
  IssueSummary,
  Settings,
  StudioOperator,
} from '../shared/model';

export type StudioSettings = Settings & {
  operator?: StudioOperator;
  transport?: 'connected' | 'disconnected' | 'unavailable';
  crmAvailable?: boolean;
  trackingStartedAt?: string;
};

export type StudioReads = {
  settings: StudioSettings;
  audiences: (Audience & {
    pending?: number;
    firstDue?: number;
    reminderDue?: number;
  })[];
  campaigns: IssueSummary[];
  senderDomains: { domains: string[] };
};
export type StudioRead = keyof StudioReads;

export const studioReadPaths: Record<StudioRead, string> = {
  settings: '/api/settings',
  audiences: '/api/audiences',
  campaigns: '/api/issues?view=summary',
  senderDomains: '/api/settings/senders',
};

type Snapshot<T> = {
  data?: T;
  loading: boolean;
  error: string;
  revision: number;
};
type Entry = {
  snapshot: Snapshot<unknown>;
  freshUntil: number;
  pending?: symbol;
  listeners: Set<() => void>;
};

const empty = { loading: true, error: '', revision: 0 };
const entries = new Map<string, Map<StudioRead, Entry>>();
let closed = false;
let available: Set<string> | undefined;

function entryFor(workspace: string, key: StudioRead) {
  let reads = entries.get(workspace);
  if (!reads) {
    reads = new Map();
    entries.set(workspace, reads);
  }
  let entry = reads.get(key);
  if (!entry) {
    entry = { snapshot: empty, freshUntil: 0, listeners: new Set() };
    reads.set(key, entry);
  }
  return entry;
}

function publish(entry: Entry, snapshot: Snapshot<unknown>) {
  entry.snapshot = snapshot;
  for (const listener of entry.listeners) listener();
}

export function studioSnapshot<K extends StudioRead>(
  workspace: string,
  key: K | null,
): Snapshot<StudioReads[K]> {
  return (key ? entryFor(workspace, key).snapshot : empty) as Snapshot<
    StudioReads[K]
  >;
}

export function subscribeToStudioRead(
  workspace: string,
  key: StudioRead | null,
  listener: () => void,
) {
  if (!key) return () => {};
  const entry = entryFor(workspace, key);
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
  };
}

export function setStudioRead<K extends StudioRead>(
  workspace: string,
  key: K,
  data: StudioReads[K],
) {
  if (closed || (available && !available.has(workspace))) return;
  const entry = entryFor(workspace, key);
  entry.pending = undefined;
  entry.freshUntil = Date.now() + (key === 'senderDomains' ? 60_000 : 15_000);
  publish(entry, {
    data,
    loading: false,
    error: '',
    revision: entry.snapshot.revision,
  });
}

export function invalidateStudioRead(
  workspace: string,
  key: StudioRead,
  clear = false,
) {
  const entry = entries.get(workspace)?.get(key);
  if (!entry) return;
  entry.pending = undefined;
  entry.freshUntil = 0;
  publish(entry, {
    ...empty,
    data: clear ? undefined : entry.snapshot.data,
    revision: entry.snapshot.revision + 1,
  });
}

export function closeStudioReads() {
  closed = true;
  retainWorkspaceReads([]);
}

export function retainWorkspaceReads(workspaces: string[]) {
  available = new Set(workspaces);
  for (const [workspace, reads] of entries) {
    if (available.has(workspace)) continue;
    for (const key of reads.keys()) invalidateStudioRead(workspace, key, true);
  }
}

export function updateStudioProfile(operator: StudioOperator) {
  for (const [workspace, reads] of entries) {
    const settings = reads.get('settings')?.snapshot.data as
      StudioSettings | undefined;
    if (settings?.operator?.email === operator.email)
      setStudioRead(workspace, 'settings', {
        ...settings,
        operator: {
          ...settings.operator,
          name: operator.name,
          photo: operator.photo,
        },
      });
    else invalidateStudioRead(workspace, 'settings');
  }
}

export async function loadStudioRead<K extends StudioRead>(
  workspace: string,
  key: K,
  fetcher: () => Promise<StudioReads[K]>,
  force: boolean,
) {
  const entry = entryFor(workspace, key);
  if (closed || entry.pending || (!force && entry.freshUntil > Date.now()))
    return;
  const pending = Symbol();
  entry.pending = pending;
  publish(entry, { ...entry.snapshot, loading: true, error: '' });
  try {
    const data = await fetcher();
    if (entry.pending === pending) setStudioRead(workspace, key, data);
  } catch (error) {
    if (entry.pending !== pending) return;
    entry.pending = undefined;
    publish(entry, {
      ...entry.snapshot,
      loading: false,
      error:
        error instanceof Error
          ? error.message
          : 'The studio could not complete that request.',
    });
  }
}
