import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button, Feedback, useAction } from './ui';
import { ApiError, useWorkspaceApi } from './api';
import { useWorkspace } from './workspace';
import { invalidateStudioRead } from './studio-cache';
import type { StudioSettings } from './studio-cache';

type Sender = NonNullable<StudioSettings['senders']>[number];
type SettingsPatch = Partial<StudioSettings> & { expectedSenders?: Sender[] };

// PATCH returns the whole settings snapshot, so apply writes in submission order.
const pendingWrites = new Map<string, Promise<void>>();
export function useSaveSettings() {
  const { id } = useWorkspace();
  const { request } = useWorkspaceApi();
  return (patch: SettingsPatch) => {
    const next = (pendingWrites.get(id) ?? Promise.resolve())
      .then(() => request<StudioSettings>('/api/settings', 'PATCH', patch))
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 409)
          invalidateStudioRead(id, 'settings');
        throw error;
      });
    const complete = () => {
      if (pendingWrites.get(id) === pending) pendingWrites.delete(id);
    };
    const pending = next.then(complete, complete);
    pendingWrites.set(id, pending);
    return next;
  };
}

export function useEditTrigger(open: boolean) {
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && !open)
      trigger.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);
  return trigger;
}

export function SettingsSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="settings-section" aria-labelledby={id}>
      <header className="settings-section-head">
        <h2 id={id}>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function SettingsActions({
  job,
  dirty,
  reset,
}: {
  job: ReturnType<typeof useAction>;
  dirty: boolean;
  reset: () => void;
}) {
  return (
    <div className="settings-footer stack">
      <Feedback error={job.error} note={job.note} />
      <div className="row-actions">
        <Button type="submit" variant="primary" disabled={!dirty || job.busy}>
          {job.busy ? 'Saving…' : 'Save changes'}
        </Button>
        {dirty && (
          <Button onClick={reset} disabled={job.busy}>
            Discard changes
          </Button>
        )}
      </div>
    </div>
  );
}
