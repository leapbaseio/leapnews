import { useRef, useState, type ReactNode, type Ref } from 'react';
import { Plus, ArrowUpRight } from 'lucide-react';
import { Select, Option } from './select';
import { Button, Chip, Confirm, Field, Link, LoadError, Pending } from './ui';
import type { StudioSettings } from './studio-cache';
import { invalidateStudioRead } from './studio-cache';
import { useStudioData } from './studio-data';
import { ApiError } from './api';
import { useWorkspace } from './workspace';
import {
  useSaveSettings,
  SettingRow,
  SettingsForm,
  SettingsSection,
  useEditTrigger,
} from './settings-ui';

type Sender = NonNullable<StudioSettings['senders']>[number];

function Edit({
  label,
  onClick,
  disabled,
  ref,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <Button
      ref={ref}
      variant="quiet"
      aria-label={'Edit ' + label}
      disabled={disabled}
      onClick={onClick}
    >
      Edit
    </Button>
  );
}

export function PublicationSettings({
  settings,
}: {
  settings: StudioSettings;
}) {
  const [editDetails, setEditDetails] = useState(false);
  const trigger = useEditTrigger(editDetails);
  return (
    <>
      <SettingsSection
        title="Publication details"
        action={
          !editDetails && (
            <Edit
              ref={trigger}
              label="publication details"
              onClick={() => setEditDetails(true)}
            />
          )
        }
      >
        {editDetails ? (
          <PublicationForm
            settings={settings}
            close={() => setEditDetails(false)}
          />
        ) : (
          <>
            <SettingRow label="Publication name" value={settings.publication} />
            <SettingRow
              label="Logo URL"
              value={settings.logo || 'No logo set'}
            />
            <SettingRow
              label="Publication footer"
              value={settings.footer || 'No footer set'}
            />
          </>
        )}
      </SettingsSection>
      <SettingsSection title="Sending defaults">
        <DefaultAudience settings={settings} />
        <Senders settings={settings} />
      </SettingsSection>
    </>
  );
}

function PublicationForm({
  settings,
  close,
}: {
  settings: StudioSettings;
  close: () => void;
}) {
  const saveSettings = useSaveSettings();
  const [initial] = useState(() => ({
    publication: settings.publication,
    logo: settings.logo ?? '',
    footer: settings.footer,
  }));
  const [draft, setDraft] = useState(initial);
  const changes = Object.fromEntries(
    Object.entries(draft).filter(
      ([key, value]) => initial[key as keyof typeof draft] !== value,
    ),
  );
  return (
    <SettingsForm
      label="Publication details"
      close={close}
      dirty={!!Object.keys(changes).length}
      save={() => saveSettings(changes)}
    >
      <Field label="Publication name">
        <input
          autoFocus
          required
          maxLength={100}
          value={draft.publication}
          onChange={(e) => setDraft({ ...draft, publication: e.target.value })}
        />
      </Field>
      <Field label="Logo URL">
        <input
          value={draft.logo}
          onChange={(e) => setDraft({ ...draft, logo: e.target.value })}
        />
      </Field>
      <Field label="Publication footer">
        <textarea
          rows={3}
          maxLength={1500}
          value={draft.footer}
          onChange={(e) => setDraft({ ...draft, footer: e.target.value })}
        />
      </Field>
    </SettingsForm>
  );
}

function DefaultAudience({ settings }: { settings: StudioSettings }) {
  const saveSettings = useSaveSettings();
  const audiences = useStudioData('audiences');
  const [draft, setDraft] = useState<string>();
  const trigger = useEditTrigger(draft !== undefined);
  const current = settings.defaultAudienceId ?? '';
  const title = 'Default broadcast audience';
  let value: ReactNode = 'First available audience';
  if (current)
    value =
      audiences.data?.find((item) => item.id === current)?.name ??
      (audiences.loading ? 'Loading audience…' : 'Audience unavailable');
  return (
    <>
      {draft === undefined ? (
        <SettingRow
          label={title}
          value={value}
          action={
            <Edit
              ref={trigger}
              label="default broadcast audience"
              onClick={() => setDraft(current)}
            />
          }
        />
      ) : (
        <SettingsForm
          label={title}
          close={() => setDraft(undefined)}
          dirty={draft !== current}
          save={() => saveSettings({ defaultAudienceId: draft || null })}
        >
          <Select
            autoFocus
            label={title}
            value={draft}
            onChange={setDraft}
            disabled={!audiences.data}
          >
            <Option value="">First available audience</Option>
            {audiences.data?.map((item) => (
              <Option value={item.id} key={item.id}>
                {item.name}
              </Option>
            ))}
          </Select>
          <Link className="text-link" href="/studio/audience">
            Manage audiences <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </SettingsForm>
      )}
      {audiences.error && (
        <LoadError error={audiences.error} retry={audiences.refresh} />
      )}
    </>
  );
}

function Senders({ settings }: { settings: StudioSettings }) {
  const { id } = useWorkspace();
  const saveSettings = useSaveSettings();
  async function saveSenders(expectedSenders: Sender[], senders: Sender[]) {
    try {
      await saveSettings({ senders, expectedSenders });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409)
        invalidateStudioRead(id, 'settings');
      throw error;
    }
  }
  const primary = { name: settings.senderName, email: settings.senderEmail };
  const others = settings.senders ?? [];
  const [editing, setEditing] = useState<{
    key: string;
    initial: Sender;
    others: Sender[];
  }>();
  const [remove, setRemove] = useState<{ sender: Sender; others: Sender[] }>();
  const trigger = useEditTrigger(!!editing);
  const triggerKey = useRef('');
  const focusAdd =
    triggerKey.current !== 'primary' &&
    !others.some(
      (sender) => 'alternate:' + sender.email === triggerKey.current,
    );
  const close = () => setEditing(undefined);
  const begin = (key: string, initial: Sender) => {
    triggerKey.current = key;
    setEditing({ key, initial, others });
  };
  const editor = editing && (
    <SenderForm
      initial={editing.initial}
      primary={editing.key === 'primary'}
      close={close}
      save={async (sender) => {
        if (editing.key === 'primary')
          return saveSettings({
            ...(sender.name !== editing.initial.name && {
              senderName: sender.name,
            }),
            ...(sender.email !== editing.initial.email && {
              senderEmail: sender.email,
            }),
          });
        await saveSenders(
          editing.others,
          editing.key === 'new'
            ? [...editing.others, sender]
            : editing.others.map((item) =>
                item.email === editing.initial.email ? sender : item,
              ),
        );
        triggerKey.current = 'alternate:' + sender.email.trim().toLowerCase();
      }}
    />
  );
  return (
    <div className="setting-senders">
      <div className="settings-subhead">
        <h3>Senders</h3>
        <Button
          ref={focusAdd ? trigger : undefined}
          variant="quiet"
          disabled={!!editing || others.length >= 15}
          onClick={() => begin('new', { name: '', email: '' })}
        >
          <Plus size={15} />
          Add sender
        </Button>
      </div>
      {[primary, ...(editing?.others ?? others)].map((sender, i) => {
        const key = i === 0 ? 'primary' : 'alternate:' + sender.email;
        if (editing?.key === key) return <div key={key}>{editor}</div>;
        return (
          <div key={key} className="settings-list-row">
            <div className="settings-list-copy">
              <strong>{sender.name || sender.email || 'Primary sender'}</strong>
              {(sender.name || !sender.email) && (
                <span>{sender.email || 'No email set'}</span>
              )}
            </div>
            <div className="row-actions">
              {i === 0 && <Chip state="default">Primary</Chip>}
              <Edit
                ref={triggerKey.current === key ? trigger : undefined}
                label={sender.email || 'primary sender'}
                disabled={!!editing}
                onClick={() => begin(key, sender)}
              />
              {i > 0 && (
                <Button
                  variant="quiet"
                  aria-label={'Remove ' + sender.email}
                  disabled={!!editing}
                  onClick={() => setRemove({ sender, others })}
                >
                  Remove
                </Button>
              )}
            </div>
          </div>
        );
      })}
      {editing?.key === 'new' && editor}
      {remove && (
        <Confirm
          title="Remove sender?"
          action="Remove sender"
          onClose={() => setRemove(undefined)}
          onConfirm={() =>
            saveSenders(
              remove.others,
              remove.others.filter(
                (item) => item.email !== remove.sender.email,
              ),
            )
          }
        >
          <p>
            {remove.sender.email} will be removed from the publication’s
            alternate senders.
          </p>
        </Confirm>
      )}
    </div>
  );
}

function SenderForm({
  initial,
  primary,
  close,
  save,
}: {
  initial: Sender;
  primary: boolean;
  close: () => void;
  save: (sender: Sender) => Promise<unknown>;
}) {
  const [sender, setSender] = useState(initial);
  const domains = useStudioData('senderDomains');
  const verifiedDomains = domains.error ? undefined : domains.data?.domains;
  const domain = sender.email.trim().toLowerCase().split('@')[1];
  const title = primary
    ? 'Primary sender'
    : initial.email
      ? 'Edit sender'
      : 'Add sender';
  return (
    <SettingsForm
      label={title}
      close={close}
      save={() => save(sender)}
      dirty={
        !(domains.loading && !domains.data) &&
        (initial.name !== sender.name || initial.email !== sender.email)
      }
    >
      <Field label="Sender name">
        <input
          autoFocus
          maxLength={120}
          value={sender.name}
          onChange={(e) => setSender({ ...sender, name: e.target.value })}
        />
      </Field>
      {domains.loading && !domains.data ? (
        <Pending label="Checking sender domains…" />
      ) : (
        <SenderEmail
          label="Sender email"
          email={sender.email}
          domains={verifiedDomains}
          required={!primary}
          onChange={(email) => setSender({ ...sender, email })}
        />
      )}
      {domain && verifiedDomains && (
        <div>
          <Chip
            state={verifiedDomains.includes(domain) ? 'verified' : 'warning'}
          >
            {verifiedDomains.includes(domain)
              ? 'Resend verified'
              : 'Domain unverified'}
          </Chip>
        </div>
      )}
      {domains.error && (
        <p className="field-hint">
          To check this sender’s domain, open Resend in{' '}
          <Link className="text-link" href="/studio/settings/integrations">
            Integrations
          </Link>
          .
        </p>
      )}
    </SettingsForm>
  );
}

function SenderEmail({
  label,
  email,
  domains,
  required,
  onChange,
}: {
  label: string;
  email: string;
  domains?: string[];
  required?: boolean;
  onChange: (email: string) => void;
}) {
  if (!domains?.length)
    return (
      <Field label={label}>
        <input
          type="email"
          value={email}
          required={required}
          onChange={(event) => onChange(event.target.value)}
        />
      </Field>
    );
  const [local, domain = ''] = email.split('@');
  return (
    <div className="form-grid">
      <Field label={label + ' local part'}>
        <input
          value={local}
          required={required || !!domain}
          pattern="[^@\s]+"
          autoComplete="off"
          onChange={(event) =>
            onChange(event.target.value + (domain ? '@' + domain : ''))
          }
        />
      </Field>
      <Select
        label={label + ' domain'}
        value={domain}
        required={required || !!local}
        onChange={(choice) => onChange(local + (choice ? '@' + choice : ''))}
      >
        <Option value="">Choose a verified domain</Option>
        {domain && !domains.includes(domain) && (
          <Option value={domain}>{domain} (current)</Option>
        )}
        {domains.map((verified) => (
          <Option key={verified} value={verified}>
            {verified}
          </Option>
        ))}
      </Select>
    </div>
  );
}
