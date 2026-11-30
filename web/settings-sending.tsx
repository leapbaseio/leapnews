import { useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { same } from './api';
import { Select, Option } from './select';
import {
  SettingsActions,
  SettingsSection,
  useSaveSettings,
} from './settings-ui';
import type { StudioSettings } from './studio-cache';
import { useStudioData } from './studio-data';
import { Button, Field, IconButton, LoadError, useAction } from './ui';

type Sender = NonNullable<StudioSettings['senders']>[number];

function sendingValues(settings: StudioSettings) {
  return {
    defaultAudienceId: settings.defaultAudienceId ?? null,
    senderName: settings.senderName,
    senderEmail: settings.senderEmail,
    senders: settings.senders ?? [],
  };
}

function sendingDraft(snapshot: ReturnType<typeof sendingValues>) {
  return {
    ...snapshot,
    senders: snapshot.senders.map((sender) => ({
      ...sender,
      key: sender.email,
    })),
  };
}

export function SendingSettings({
  settings,
  active,
}: {
  settings: StudioSettings;
  active: boolean;
}) {
  const save = useSaveSettings();
  const audiences = useStudioData(active ? 'audiences' : null);
  const job = useAction();
  const sendersTitle = useId();
  const [base, setBase] = useState(() => sendingValues(settings));
  const [draft, setDraft] = useState(() => sendingDraft(base));
  const latest = sendingValues(settings);
  const values = {
    ...draft,
    senders: draft.senders.map(({ name, email }) => ({ name, email })),
  };
  const dirty = !same(base, values);
  // Keep the original sender snapshot while editing so a stale save is rejected.
  const current = dirty || same(base, latest) ? draft : sendingDraft(latest);
  const update = (patch: Partial<typeof draft>) => {
    if (!dirty) setBase(latest);
    setDraft({ ...current, ...patch });
    job.setNote('');
  };
  const reset = (snapshot: typeof base) => {
    setBase(snapshot);
    setDraft(sendingDraft(snapshot));
  };

  return (
    <form
      aria-label="Sending settings"
      className="settings-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!dirty) return;
        void job.run(async () => {
          const patch: Partial<StudioSettings> & {
            expectedSenders?: Sender[];
          } = {};
          for (const field of [
            'defaultAudienceId',
            'senderName',
            'senderEmail',
          ] as const) {
            if (values[field] !== base[field])
              Object.assign(patch, { [field]: values[field] });
          }
          if (!same(values.senders, base.senders)) {
            patch.senders = values.senders;
            patch.expectedSenders = base.senders;
          }
          reset(sendingValues(await save(patch)));
        }, 'Changes saved.');
      }}
    >
      <fieldset className="plain-fieldset settings-form" disabled={job.busy}>
        <SettingsSection title="Sending defaults">
          <div className="settings-edit stack">
            <Select
              label="Default broadcast audience"
              disabled={!audiences.data}
              value={current.defaultAudienceId ?? ''}
              onChange={(choice) =>
                update({ defaultAudienceId: choice || null })
              }
            >
              <Option value="">First available audience</Option>
              {current.defaultAudienceId &&
                !audiences.data?.some(
                  (audience) => audience.id === current.defaultAudienceId,
                ) && (
                  <Option value={current.defaultAudienceId}>
                    Current audience
                  </Option>
                )}
              {audiences.data?.map((audience) => (
                <Option key={audience.id} value={audience.id}>
                  {audience.name}
                </Option>
              ))}
            </Select>
            {audiences.error && (
              <LoadError error={audiences.error} retry={audiences.refresh} />
            )}
            <section
              className="settings-senders stack"
              aria-labelledby={sendersTitle}
            >
              <div className="settings-subhead">
                <h3 id={sendersTitle}>Senders</h3>
                <Button
                  variant="quiet"
                  disabled={current.senders.length >= 15}
                  onClick={() =>
                    update({
                      senders: [
                        ...current.senders,
                        { key: crypto.randomUUID(), name: '', email: '' },
                      ],
                    })
                  }
                >
                  <Plus size={15} aria-hidden="true" /> Add sender
                </Button>
              </div>
              <SenderFields
                title="Primary sender"
                sender={{
                  name: current.senderName,
                  email: current.senderEmail,
                }}
                update={(sender) =>
                  update({ senderName: sender.name, senderEmail: sender.email })
                }
              />
              {current.senders.map((sender, index) => (
                <SenderFields
                  key={sender.key}
                  title={`Alternate sender ${index + 1}`}
                  sender={sender}
                  required
                  update={(value) =>
                    update({
                      senders: current.senders.map((item) =>
                        item.key === sender.key ? { ...item, ...value } : item,
                      ),
                    })
                  }
                  remove={() =>
                    update({
                      senders: current.senders.filter(
                        (item) => item.key !== sender.key,
                      ),
                    })
                  }
                />
              ))}
            </section>
          </div>
          <SettingsActions
            job={job}
            dirty={dirty}
            reset={() => {
              reset(latest);
              job.setError('');
              job.setNote('');
            }}
          />
        </SettingsSection>
      </fieldset>
    </form>
  );
}

function SenderFields({
  title,
  sender,
  update,
  remove,
  required,
}: {
  title: string;
  sender: Sender;
  update: (sender: Sender) => void;
  remove?: () => void;
  required?: boolean;
}) {
  return (
    <fieldset className="plain-fieldset settings-sender-fields">
      <legend>{title}</legend>
      <div className="settings-sender-row">
        <Field label="Name">
          <input
            value={sender.name}
            maxLength={120}
            onChange={(event) =>
              update({ ...sender, name: event.target.value })
            }
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            required={required}
            value={sender.email}
            maxLength={254}
            onChange={(event) =>
              update({ ...sender, email: event.target.value })
            }
          />
        </Field>
        {remove && (
          <IconButton label={'Remove ' + title.toLowerCase()} onClick={remove}>
            <Trash2 size={16} aria-hidden="true" />
          </IconButton>
        )}
      </div>
    </fieldset>
  );
}
