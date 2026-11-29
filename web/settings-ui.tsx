import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button, Feedback, useAction } from './ui';
import { request } from './api';
import type { StudioSettings } from './studio-cache';

type Sender = NonNullable<StudioSettings['senders']>[number];
type SettingsPatch = Partial<StudioSettings> & { expectedSenders?: Sender[] };

// PATCH returns the whole settings snapshot, so apply writes in submission order.
let pending = Promise.resolve();
export function saveSettings(patch: SettingsPatch) {
  const next = pending.then(() =>
    request<StudioSettings>('/api/settings', 'PATCH', patch),
  );
  pending = next.then(
    () => {},
    () => {},
  );
  return next;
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

export function SettingRow({
  label,
  value,
  action,
}: {
  label: string;
  value: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="setting-row">
      <span className="setting-label">{label}</span>
      <div className="setting-value">{value}</div>
      {action && <div className="setting-action">{action}</div>}
    </div>
  );
}

export function SettingsForm({
  label,
  children,
  save,
  close,
  dirty = true,
}: {
  label: string;
  children: ReactNode;
  save: () => Promise<unknown>;
  close: () => void;
  dirty?: boolean;
}) {
  const job = useAction();
  return (
    <form
      aria-label={label}
      className="settings-edit"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty)
          void job.run(async () => {
            await save();
            close();
          });
      }}
    >
      <fieldset className="plain-fieldset stack" disabled={job.busy}>
        {children}
        <Feedback error={job.error} />
        <div className="row-actions">
          <Button type="submit" variant="primary" disabled={!dirty || job.busy}>
            {job.busy ? 'Saving…' : 'Save changes'}
          </Button>
          <Button onClick={close}>Cancel</Button>
        </div>
      </fieldset>
    </form>
  );
}
