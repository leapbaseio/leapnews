import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, LogOut, Moon, Sun } from 'lucide-react';
import type { StudioOperator } from '../shared/model';
import { request } from './api';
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
                  await request('/api/studio/confirm', 'POST', {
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
                await request('/api/studio/sign-in', 'POST', { email });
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
              await request('/api/studio/sign-out', 'POST');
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
  const save = useAction();
  const savedName = operator.name ?? '';
  const name = draft ?? savedName;
  return (
    <form
      className="panel profile-settings"
      aria-label="Profile"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() === savedName) return;
        void save.run(async () => {
          await request('/api/studio/profile', 'PATCH', { name: name.trim() });
          setDraft(undefined);
        }, 'Profile saved.');
      }}
    >
      <div className="profile-identity">
        <AccountAvatar operator={operator} />
        <dl>
          <dt>Sign-in email</dt>
          <dd>{operator.email}</dd>
        </dl>
      </div>
      <Field label="Display name">
        <input
          autoComplete="nickname"
          maxLength={80}
          value={name}
          readOnly={save.busy}
          onChange={(event) => {
            setDraft(event.target.value);
            save.setNote('');
            save.setError('');
          }}
        />
      </Field>
      <div className="profile-save">
        <Button
          type="submit"
          variant="primary"
          disabled={save.busy || name.trim() === savedName}
        >
          {save.busy ? 'Saving…' : 'Save profile'}
        </Button>
        <Feedback error={save.error} note={save.note} />
      </div>
    </form>
  );
}

export function StudioTeam() {
  const team = useData(() => request<Teammate[]>('/api/studio/team', 'GET'));
  const action = useAction();
  const [email, setEmail] = useState('');
  const [remove, setRemove] = useState<Teammate>();
  const invite = (address: string) =>
    void action.run(async () => {
      try {
        await request('/api/studio/team', 'POST', { email: address });
        setEmail('');
      } finally {
        team.refresh();
      }
    }, 'Invitation sent.');
  return (
    <section className="panel stack">
      <h2>Publication team</h2>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          invite(email);
        }}
      >
        <Field
          label="Teammate email"
          hint="Editors can manage this publication and send newsletters. Invitations expire after 24 hours."
        >
          <input
            type="email"
            maxLength={254}
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <div>
          <Button type="submit" variant="primary" disabled={action.busy}>
            Send invitation
          </Button>
        </div>
      </form>
      <Feedback error={action.error} note={action.note} />
      {team.error && <LoadError error={team.error} retry={team.refresh} />}
      {team.loading && !team.data && <Pending label="Loading team…" />}
      <ul className="studio-teammates">
        {team.data?.map((teammate) => (
          <li key={teammate.email}>
            <div>
              <strong>{teammate.email}</strong>{' '}
              <Chip state={teammate.status}>
                {teammate.role === 'owner'
                  ? 'Owner'
                  : teammate.status === 'active'
                    ? 'Editor'
                    : teammate.status === 'expired'
                      ? 'Expired'
                      : 'Invited'}
              </Chip>
            </div>
            {teammate.role === 'editor' && (
              <div className="row-actions">
                {teammate.status !== 'active' && (
                  <Button
                    variant="quiet"
                    disabled={action.busy}
                    onClick={() => invite(teammate.email)}
                  >
                    Resend invitation
                  </Button>
                )}
                <Button
                  variant="quiet"
                  disabled={action.busy}
                  onClick={() => setRemove(teammate)}
                >
                  Remove access
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {remove && (
        <Confirm
          title="Remove studio access?"
          action="Remove access"
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            await request(
              '/api/studio/team/' + encodeURIComponent(remove.email),
              'DELETE',
            );
            team.refresh();
          }}
        >
          <p>{remove.email} will be signed out of this publication.</p>
        </Confirm>
      )}
    </section>
  );
}
