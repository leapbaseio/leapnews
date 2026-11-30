import {
  SettingsSection,
  SettingRow,
  SettingsForm,
  useEditTrigger,
} from './settings-ui';
import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, LogOut, Moon, Plus, Sun } from 'lucide-react';
import type { StudioOperator } from '../shared/model';
import { globalRequest, useWorkspaceApi } from './api';
import type { StudioTheme } from './studio-preferences';
import {
  Button,
  Chip,
  Confirm,
  Feedback,
  Field,
  LoadError,
  Pending,
  StudioWordmark,
  useAction,
  useData,
} from './ui';

type Teammate = StudioOperator & { status: 'active' | 'invited' | 'expired' };

export function StudioSignIn({ confirm }: { confirm: boolean }) {
  const action = useAction();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  return (
    <main className="studio-sign-in">
      <StudioWordmark />
      <section className="panel stack">
        <h1>{confirm ? 'Confirm studio sign-in' : 'Sign in to LeapNews'}</h1>
        <Feedback error={action.error} note={action.note} />
        {confirm ? (
          <>
            <form
              className="stack"
              onSubmit={(event) => {
                event.preventDefault();
                void action.run(async () => {
                  await globalRequest('/api/studio/confirm', 'POST', {
                    token: code.trim().toUpperCase(),
                  });
                  location.replace('/studio');
                });
              }}
            >
              <Field
                label="Sign-in code"
                hint="Enter the one-time code from your email."
              >
                <input
                  autoComplete="one-time-code"
                  required
                  minLength={12}
                  maxLength={12}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </Field>
              <div>
                <Button type="submit" variant="primary" disabled={action.busy}>
                  {action.busy ? 'Signing in…' : 'Continue to studio'}
                </Button>
              </div>
            </form>
            <a className="text-link" href="/sign-in">
              Request a new code
            </a>
          </>
        ) : (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void action.run(async () => {
                await globalRequest('/api/studio/sign-in', 'POST', { email });
              }, 'If this email has studio access, a sign-in code is on its way.');
            }}
          >
            <Field label="Work email">
              <input
                type="email"
                required
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <div>
              <Button type="submit" variant="primary" disabled={action.busy}>
                {action.busy ? 'Sending…' : 'Send sign-in code'}
              </Button>
            </div>
            <a className="text-link" href="/sign-in/confirm">
              Enter a sign-in code
            </a>
          </form>
        )}
      </section>
    </main>
  );
}

function AccountAvatar({ operator }: { operator: StudioOperator }) {
  const initials = (operator.name || operator.email)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('')
    .toUpperCase();
  return (
    <span className="account-avatar" aria-hidden="true">
      {initials}
    </span>
  );
}

export function StudioAccount({
  operator,
  theme,
  onTheme,
}: {
  operator: StudioOperator;
  theme: StudioTheme;
  onTheme: (theme: StudioTheme) => void;
}) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const selectedTheme = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    selectedTheme.current?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  return (
    <div
      className="studio-account"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          setOpen(false);
          button.current?.focus({ preventScroll: true });
        }
      }}
    >
      <button
        type="button"
        className="account-trigger"
        ref={button}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(!open)}
      >
        <AccountAvatar operator={operator} />
        <span className="account-trigger-label">
          {operator.name || 'Account'}
        </span>
        <span className="sr-only">
          {operator.name ? ' account menu' : ' menu'}
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div className="account-menu" id={menuId} hidden={!open}>
        <div
          className="account-appearance"
          role="group"
          aria-label="Appearance"
        >
          <span>Appearance</span>
          <div className="theme-switch">
            {(['light', 'dark'] as const).map((value) => {
              const active = theme === value;
              const Icon = value === 'light' ? Sun : Moon;
              const label = value === 'light' ? 'Light' : 'Dark';
              return (
                <button
                  key={value}
                  type="button"
                  aria-label={label}
                  title={label}
                  aria-pressed={active}
                  ref={active ? selectedTheme : undefined}
                  onClick={() => onTheme(value)}
                >
                  <Icon size={15} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>
        <button
          type="button"
          className="account-menu-action"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              await globalRequest('/api/studio/sign-out', 'POST');
              location.replace('/sign-in');
            })
          }
        >
          <LogOut size={16} aria-hidden="true" />
          {action.busy ? 'Signing out…' : 'Sign out'}
        </button>
        <Feedback error={action.error} />
      </div>
    </div>
  );
}

export function StudioProfile({ operator }: { operator: StudioOperator }) {
  const [draft, setDraft] = useState<string>();
  const trigger = useEditTrigger(draft !== undefined);
  const saved = operator.name ?? '';
  return (
    <SettingsSection title="Personal profile">
      <div className="settings-list-row">
        <div className="settings-person">
          <AccountAvatar operator={operator} />
          <div className="settings-list-copy">
            <span>Sign-in email</span>
            <strong>{operator.email}</strong>
          </div>
        </div>
      </div>
      {draft === undefined ? (
        <SettingRow
          label="Display name"
          value={saved || 'No display name set'}
          action={
            <Button
              variant="quiet"
              aria-label="Edit display name"
              ref={trigger}
              onClick={() => setDraft(saved)}
            >
              Edit
            </Button>
          }
        />
      ) : (
        <SettingsForm
          label="Edit display name"
          close={() => setDraft(undefined)}
          dirty={draft.trim() !== saved}
          save={() =>
            globalRequest('/api/studio/profile', 'PATCH', {
              name: draft.trim(),
            })
          }
        >
          <Field label="Display name">
            <input
              autoFocus
              autoComplete="nickname"
              maxLength={80}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </Field>
        </SettingsForm>
      )}
    </SettingsSection>
  );
}

export function StudioTeam() {
  const { request } = useWorkspaceApi();
  const team = useData(() => request<Teammate[]>('/api/studio/team', 'GET'));
  const action = useAction();
  const [inviting, setInviting] = useState(false);
  const inviteTrigger = useEditTrigger(inviting);
  const [email, setEmail] = useState('');
  const [remove, setRemove] = useState<Teammate>();
  const invite = (address: string, fromForm = false) =>
    void action.run(async () => {
      try {
        await request('/api/studio/team', 'POST', { email: address });
        if (fromForm) {
          setInviting(false);
          setEmail('');
        }
      } finally {
        team.refresh();
      }
    }, 'Invitation sent.');
  const invitations =
    team.data?.filter((member) => member.status !== 'active') ?? [];
  const memberRow = (member: Teammate) => (
    <li key={member.email} className="settings-list-row">
      <strong>{member.email}</strong>
      <div className="row-actions">
        <Chip state={member.status}>
          {member.status === 'active'
            ? member.role === 'owner'
              ? 'Owner'
              : 'Editor'
            : member.status === 'expired'
              ? 'Expired'
              : 'Pending'}
        </Chip>
        {member.role === 'editor' && (
          <>
            {member.status !== 'active' && (
              <Button
                variant="quiet"
                disabled={action.busy}
                onClick={() => invite(member.email)}
              >
                Resend invitation
              </Button>
            )}
            <Button
              variant="quiet"
              disabled={action.busy}
              onClick={() => setRemove(member)}
            >
              {member.status === 'active'
                ? 'Remove access'
                : 'Revoke invitation'}
            </Button>
          </>
        )}
      </div>
    </li>
  );
  return (
    <>
      <SettingsSection
        title="Members"
        action={
          !inviting && (
            <Button
              ref={inviteTrigger}
              onClick={() => {
                action.setError('');
                action.setNote('');
                setInviting(true);
              }}
            >
              <Plus size={15} />
              Invite teammate
            </Button>
          )
        }
      >
        {inviting && (
          <form
            className="settings-edit stack"
            aria-label="Invite teammate"
            onSubmit={(event) => {
              event.preventDefault();
              invite(email, true);
            }}
          >
            <Field
              label="Teammate email"
              hint="Editors can manage this publication and send newsletters. Invitations expire after 24 hours."
            >
              <input
                autoFocus
                type="email"
                required
                maxLength={254}
                value={email}
                disabled={action.busy}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <div className="row-actions">
              <Button type="submit" variant="primary" disabled={action.busy}>
                Send invitation
              </Button>
              <Button
                disabled={action.busy}
                onClick={() => {
                  setInviting(false);
                  setEmail('');
                  action.setError('');
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
        <Feedback error={action.error} note={action.note} />
        {team.error && <LoadError error={team.error} retry={team.refresh} />}
        {team.loading && !team.data && <Pending label="Loading team…" />}
        <ul className="settings-members">
          {team.data
            ?.filter((member) => member.status === 'active')
            .map(memberRow)}
        </ul>
      </SettingsSection>
      {!!invitations.length && (
        <SettingsSection title="Invitations">
          <ul className="settings-members">{invitations.map(memberRow)}</ul>
        </SettingsSection>
      )}
      {remove && (
        <Confirm
          title={
            remove.status === 'active'
              ? 'Remove studio access?'
              : 'Revoke invitation?'
          }
          action={
            remove.status === 'active' ? 'Remove access' : 'Revoke invitation'
          }
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            await request(
              '/api/studio/team/' + encodeURIComponent(remove.email),
              'DELETE',
            );
            team.refresh();
          }}
        >
          <p>
            {remove.email}{' '}
            {remove.status === 'active'
              ? 'will be signed out of this publication.'
              : 'will no longer be able to use this invitation.'}
          </p>
        </Confirm>
      )}
    </>
  );
}
