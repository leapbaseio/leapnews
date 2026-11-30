import {
  SettingsSection,
  SettingsActions,
  useEditTrigger,
} from './settings-ui';
import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { ChevronDown, LogOut, Moon, Plus, Sun, UserRound } from 'lucide-react';
import type {
  StudioOperator,
  StudioWorkspace,
  WorkspaceRoleChange,
} from '../shared/model';
import {
  ApiError,
  dateLabel,
  globalApi,
  globalRequest,
  localPath,
  useWorkspaceApi,
  workspaceAccessEvent,
} from './api';
import { invalidateStudioRead } from './studio-cache';
import { useWorkspace, workspaceStudioPath } from './workspace';
import type { StudioTheme } from './studio-preferences';
import {
  Button,
  Chip,
  Confirm,
  Feedback,
  Field,
  Link,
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
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const photo = operator.photo;
  const initials = (operator.name?.trim() || operator.email.trim())
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('')
    .toUpperCase();
  return (
    <span className="account-avatar" aria-hidden="true">
      {photo && photo !== failedPhoto ? (
        <img src={photo} alt="" onError={() => setFailedPhoto(photo)} />
      ) : (
        initials
      )}
    </span>
  );
}

type ThemePreference = {
  theme: StudioTheme;
  onTheme: (next: StudioTheme) => void;
};

function ThemeSwitch({
  theme,
  onTheme,
  labelled = false,
  selectedButton,
}: ThemePreference & {
  labelled?: boolean;
  selectedButton?: Ref<HTMLButtonElement>;
}) {
  return (
    <div
      className={
        labelled ? 'theme-switch theme-switch--labelled' : 'theme-switch'
      }
    >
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
            ref={active ? selectedButton : undefined}
            onClick={() => onTheme(value)}
          >
            <Icon size={15} aria-hidden="true" />
            {labelled && <span>{label}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function StudioAccount({
  operator,
  theme,
  onTheme,
}: ThemePreference & {
  operator: StudioOperator;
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
          <ThemeSwitch
            theme={theme}
            onTheme={onTheme}
            selectedButton={selectedTheme}
          />
        </div>
        <Link
          className="account-menu-action"
          href="/studio/settings/profile"
          onClick={() => {
            setOpen(false);
            button.current?.focus({ preventScroll: true });
          }}
        >
          <UserRound size={16} aria-hidden="true" />
          Profile
        </Link>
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

export function StudioProfile({
  operator,
  workspaces,
  theme,
  onTheme,
}: ThemePreference & {
  operator: StudioOperator;
  workspaces: StudioWorkspace[];
}) {
  const workspace = useWorkspace();
  const [draft, setDraft] = useState<string>();
  const [file, setFile] = useState<File>();
  const [remove, setRemove] = useState(false);
  const [preview, setPreview] = useState('');
  const photoInput = useRef<HTMLInputElement>(null);
  const photoLabel = useId();
  const appearanceLabel = useId();
  const workspacesTitle = useId();
  const job = useAction();
  const name = draft ?? operator.name ?? '';
  const hasPhoto = !!file || (!!operator.photo && !remove);
  const dirty = name.trim() !== (operator.name || '') || !!file || remove;
  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const reset = () => {
    setDraft(undefined);
    setFile(undefined);
    setRemove(false);
  };
  return (
    <SettingsSection title="Your profile">
      <form
        className="settings-account-profile"
        aria-label="Account settings"
        onSubmit={(event) => {
          event.preventDefault();
          if (!dirty) return;
          void job.run(async () => {
            if (file || remove) {
              const data = new FormData();
              data.append('name', name.trim());
              if (file) data.append('photo', file);
              if (remove) data.append('removePhoto', 'true');
              await globalApi('/api/studio/profile', {
                method: 'PATCH',
                body: data,
              });
            } else {
              await globalRequest('/api/studio/profile', 'PATCH', {
                name: name.trim(),
              });
            }
            reset();
          }, 'Changes saved.');
        }}
      >
        <fieldset className="plain-fieldset" disabled={job.busy}>
          <div className="settings-edit stack">
            <dl className="field settings-account-email">
              <dt>Sign-in email</dt>
              <dd>{operator.email}</dd>
            </dl>
            <div
              className="field settings-profile-photo"
              role="group"
              aria-labelledby={photoLabel}
            >
              <span id={photoLabel}>Profile photo</span>
              <div className="settings-profile-photo-row">
                <AccountAvatar
                  operator={{
                    ...operator,
                    name,
                    photo: preview || (remove ? undefined : operator.photo),
                  }}
                />
                <div className="settings-profile-photo-actions">
                  <div className="row-actions">
                    <Button onClick={() => photoInput.current?.click()}>
                      {hasPhoto ? 'Change photo' : 'Upload photo'}
                    </Button>
                    {hasPhoto && (
                      <Button
                        variant="quiet"
                        onClick={() => {
                          setRemove(!!operator.photo);
                          setFile(undefined);
                          job.setError('');
                          job.setNote('');
                        }}
                      >
                        Remove photo
                      </Button>
                    )}
                  </div>
                  {file && <small className="muted">{file.name}</small>}
                </div>
              </div>
              <input
                hidden
                ref={photoInput}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
                onChange={(event) => {
                  const input = event.currentTarget;
                  const next = input.files?.[0];
                  input.value = '';
                  if (!next) return;
                  setFile(next);
                  setRemove(false);
                  job.setError('');
                  job.setNote('');
                }}
              />
            </div>
            <Field label="Display name">
              <input
                autoComplete="nickname"
                maxLength={80}
                value={name}
                onChange={(event) => {
                  setDraft(event.target.value);
                  job.setNote('');
                }}
              />
            </Field>
            <div
              className="field settings-profile-appearance"
              role="group"
              aria-labelledby={appearanceLabel}
            >
              <span id={appearanceLabel}>Appearance</span>
              <ThemeSwitch theme={theme} onTheme={onTheme} labelled />
            </div>
          </div>
          <section
            className="settings-account-workspaces"
            aria-labelledby={workspacesTitle}
          >
            <h3 id={workspacesTitle}>My workspaces</h3>
            <ul className="settings-members">
              {workspaces.map(({ id, publication, role }) => (
                <li key={id} className="settings-list-row">
                  <span>{publication}</span>
                  <div className="row-actions">
                    <Chip state={role}>{roleName(role)}</Chip>
                    {id === workspace.id ? (
                      <span className="settings-workspace-current">
                        Current
                      </span>
                    ) : (
                      <Link
                        className="button button--secondary"
                        href={workspaceStudioPath(id, '/studio/overview')}
                        aria-label={'Switch to ' + publication}
                      >
                        Switch
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <SettingsActions
            job={job}
            dirty={dirty}
            reset={() => {
              reset();
              job.setError('');
              job.setNote('');
            }}
          />
        </fieldset>
      </form>
    </SettingsSection>
  );
}

const roleName = (role: StudioOperator['role']) =>
  role === 'owner' ? 'Owner' : 'Editor';

export function StudioTeam({ operatorEmail }: { operatorEmail?: string }) {
  const { request } = useWorkspaceApi();
  const { id } = useWorkspace();
  const team = useData(() => request<Teammate[]>('/api/studio/team', 'GET'));
  const [showHistory, setShowHistory] = useState(false);
  const history = useData(async () => {
    if (!showHistory) return;
    try {
      return await request<WorkspaceRoleChange[]>(
        '/api/studio/team/role-history',
        'GET',
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }, String(showHistory));
  const action = useAction();
  const [inviting, setInviting] = useState(false);
  const inviteTrigger = useEditTrigger(inviting);
  const [email, setEmail] = useState('');
  const [remove, setRemove] = useState<Teammate>();
  const [changeRole, setChangeRole] = useState<Teammate>();
  const members =
    team.data?.filter((member) => member.status === 'active') ?? [];
  const verifiedOwners = members.filter(
    (member) => member.role === 'owner',
  ).length;
  const isSelf = (member: Teammate) => member.email === operatorEmail;
  const nextRole = changeRole?.role === 'editor' ? 'owner' : 'editor';
  const stepDown = !!changeRole && nextRole === 'editor' && isSelf(changeRole);
  const afterAccessChange = (member: Teammate) => {
    team.refresh();
    if (showHistory) history.refresh();
    if (isSelf(member)) {
      invalidateStudioRead(id, 'settings');
      window.dispatchEvent(new Event(workspaceAccessEvent));
    }
  };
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
            ? roleName(member.role)
            : member.status === 'expired'
              ? 'Expired'
              : 'Pending'}
        </Chip>
        {(member.role === 'editor' ||
          (member.status === 'active' && verifiedOwners > 1)) && (
          <>
            {member.status === 'active' && (
              <Button
                variant="quiet"
                disabled={action.busy}
                onClick={() => setChangeRole(member)}
              >
                {member.role === 'editor'
                  ? 'Make owner'
                  : isSelf(member)
                    ? 'Step down'
                    : 'Make editor'}
              </Button>
            )}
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
            <Field label="Teammate email">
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
              <Chip state="editor">Editor</Chip>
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
        <ul className="settings-members">{members.map(memberRow)}</ul>
      </SettingsSection>
      {!!invitations.length && (
        <SettingsSection title="Invitations">
          <ul className="settings-members">{invitations.map(memberRow)}</ul>
        </SettingsSection>
      )}
      <details
        className="settings-section settings-role-history"
        onToggle={(event) => setShowHistory(event.currentTarget.open)}
      >
        <summary>Role history</summary>
        {showHistory && (
          <>
            {history.error && (
              <LoadError error={history.error} retry={history.refresh} />
            )}
            {history.loading && !history.data && (
              <Pending label="Loading role history…" />
            )}
            {history.data === null && (
              <p className="muted">
                Role history is unavailable on this server version.
              </p>
            )}
            {history.data?.length === 0 && (
              <p className="muted">No role changes yet.</p>
            )}
            {!!history.data?.length && (
              <ol className="settings-members">
                {history.data.map((entry) => (
                  <li key={entry.id} className="settings-list-row">
                    <span>
                      {entry.nextRole
                        ? `${entry.actorEmail} changed ${entry.memberEmail} from ${roleName(entry.previousRole)} to ${roleName(entry.nextRole)}.`
                        : `${entry.actorEmail} removed ${entry.memberEmail} (${roleName(entry.previousRole)}).`}
                    </span>
                    <time dateTime={entry.changedAt} className="muted">
                      {dateLabel(entry.changedAt, true)}
                    </time>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </details>
      {changeRole && (
        <Confirm
          title={
            nextRole === 'owner'
              ? 'Make this teammate an owner?'
              : stepDown
                ? 'Step down as owner?'
                : 'Make this teammate an editor?'
          }
          action={
            nextRole === 'owner'
              ? 'Make owner'
              : stepDown
                ? 'Step down'
                : 'Make editor'
          }
          variant={nextRole === 'owner' ? 'primary' : 'danger'}
          onClose={() => setChangeRole(undefined)}
          onConfirm={async () => {
            await request(
              '/api/studio/team/' + localPath(changeRole.email),
              'PATCH',
              { role: nextRole },
            );
            afterAccessChange(changeRole);
          }}
        >
          <p>
            {nextRole === 'owner'
              ? `${changeRole.email} will be able to manage teammates and provider connections.`
              : stepDown
                ? 'You’ll keep Editor access to this publication.'
                : `${changeRole.email} will keep Editor access to this publication.`}
          </p>
        </Confirm>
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
              '/api/studio/team/' + localPath(remove.email),
              'DELETE',
            );
            afterAccessChange(remove);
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
