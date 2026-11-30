import { useDeferredValue, useId, useState, type ReactNode } from 'react';
import { GitBranch, Mail, Plus, Sparkles, Trash2 } from 'lucide-react';
import type {
  GitHubSource,
  GitHubCommit,
  ProviderConnections,
} from '../shared/model';
import { dateLabel, localPath, useWorkspaceApi } from './api';
import type { StudioSettings } from './studio-cache';
import { useStudioData } from './studio-data';
import { useWorkspace } from './workspace';
import {
  connectionPath,
  OpenAIConnection,
  ResendConnection,
} from './settings-connections';
import {
  Button,
  Chip,
  Confirm,
  Empty,
  Feedback,
  Field,
  IconButton,
  LoadError,
  Pending,
  useAction,
  useData,
} from './ui';
import { SearchInput } from './input-controls';
import {
  useEditTrigger,
  useSaveSettings,
  SettingsSection,
} from './settings-ui';

type Provider = 'Resend' | 'OpenAI' | 'GitHub';
type ProviderAction = 'Connect' | 'Reconnect' | 'Manage';

function connectionAction(
  connection: ProviderConnections['resend' | 'openai'] | undefined,
  available: boolean | undefined,
  configured: boolean,
): ProviderAction | undefined {
  if (available && connection?.needsReconnect) return 'Reconnect';
  if (configured || connection?.source) return 'Manage';
  if (available && connection) return 'Connect';
}

function ProviderRow({
  name,
  icon,
  status,
  state,
  action,
  open,
  editing = false,
  busy,
  toggle,
  retry,
  children,
}: {
  name: Provider;
  icon: ReactNode;
  status: string;
  state: string;
  action?: ProviderAction;
  open: boolean;
  editing?: boolean;
  busy: boolean;
  toggle: () => void;
  retry?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const trigger = useEditTrigger(!open || editing);
  const label = open ? (editing ? 'Cancel' : 'Close') : action;
  return (
    <div className="settings-provider">
      <div className="settings-list-row">
        <h3>
          {icon}
          {name}
        </h3>
        <div className="row-actions">
          <Chip state={state}>{status}</Chip>
          {retry && (
            <Button
              variant="quiet"
              aria-label="Retry sender domains"
              onClick={retry}
            >
              Retry
            </Button>
          )}
          {label && (
            <Button
              ref={trigger}
              aria-label={label + ' ' + name}
              aria-expanded={open}
              aria-controls={id}
              disabled={busy}
              onClick={toggle}
            >
              {label}
            </Button>
          )}
        </div>
      </div>
      <div id={id} hidden={!open}>
        {open && (
          <div className="settings-provider-detail stack">{children}</div>
        )}
      </div>
    </div>
  );
}

function PreferenceSwitch({
  label,
  checked,
  field,
}: {
  label: string;
  checked: boolean;
  field: 'tracking' | 'assistantEnabled' | 'githubEnabled';
}) {
  const saveSettings = useSaveSettings();
  const job = useAction();
  const [pending, setPending] = useState<boolean>();
  return (
    <div>
      <label className="check">
        <input
          type="checkbox"
          role="switch"
          checked={pending ?? checked}
          disabled={job.busy}
          onChange={(event) => {
            const next = event.target.checked;
            setPending(next);
            void job.run(async () => {
              try {
                await saveSettings({ [field]: next });
              } finally {
                setPending(undefined);
              }
            });
          }}
        />
        {label}
      </label>
      <Feedback error={job.error} />
    </div>
  );
}

export function Integrations({
  settings,
  openSources,
}: {
  settings: StudioSettings;
  openSources: boolean;
}) {
  const [panel, setPanel] = useState<{
    name: Provider;
    editing: boolean;
  } | null>(
    openSources && settings.githubSourceRepo
      ? { name: 'GitHub', editing: false }
      : null,
  );
  const { role } = useWorkspace();
  const { api } = useWorkspaceApi();
  const connections = useData(() =>
    role === 'owner'
      ? api<ProviderConnections>(connectionPath)
      : Promise.resolve(undefined),
  );
  const configured = settings.transport === 'connected';
  const managedResend = connections.data?.resend.source === 'studio';
  const domains = useStudioData(
    configured && !managedResend ? 'senderDomains' : null,
  );
  const openAI = settings.assistantProvider === 'openai';
  const repo = settings.githubSourceRepo;
  const githubEnabled = !!repo && settings.githubEnabled !== false;
  const resendJob = useAction();
  const openAIJob = useAction();
  const open = panel?.name;
  const editingResend = panel?.name === 'Resend' && panel.editing;
  const editingOpenAI = panel?.name === 'OpenAI' && panel.editing;
  const saving =
    (editingResend && resendJob.busy) || (editingOpenAI && openAIJob.busy);
  const resendAction = connectionAction(
    connections.data?.resend,
    connections.data?.available,
    configured,
  );
  const openAIAction = connectionAction(
    connections.data?.openai,
    connections.data?.available,
    openAI,
  );
  const toggle = (name: Provider, action?: ProviderAction) => {
    const job =
      name === 'Resend' ? resendJob : name === 'OpenAI' ? openAIJob : undefined;
    job?.setError('');
    job?.setNote('');
    setPanel(open === name ? null : { name, editing: action !== 'Manage' });
  };
  const setupStatus =
    role !== 'owner'
      ? 'Owner setup required'
      : connections.data && !connections.data.available
        ? 'Installation setup required'
        : 'Setup required';
  const domainCount = domains.data?.domains.length ?? 0;
  const resendStatus = !configured
    ? settings.transport === 'unavailable'
      ? 'Unavailable'
      : resendAction === 'Reconnect'
        ? 'Reconnect required'
        : setupStatus
    : managedResend
      ? 'Connected'
      : domains.error
        ? 'Sender domains unavailable'
        : !domains.data
          ? 'Checking domains…'
          : domainCount
            ? 'Domains verified'
            : 'No verified domains';
  return (
    <SettingsSection title="Connections">
      <ProviderRow
        name="Resend"
        icon={<Mail size={18} />}
        status={resendStatus}
        state={
          configured && managedResend
            ? 'ready'
            : domains.loading && configured && !domains.error && !domains.data
              ? 'pending'
              : configured && !domains.error && domainCount
                ? 'verified'
                : 'warning'
        }
        action={resendAction}
        open={open === 'Resend'}
        editing={editingResend}
        busy={saving}
        toggle={() => toggle('Resend', resendAction)}
        retry={domains.error ? domains.refresh : undefined}
      >
        {configured && !editingResend && (
          <>
            {(
              managedResend
                ? connections.data?.resend.domain
                : domains.data?.domains.length
            ) ? (
              <p>
                <strong>
                  Sending domain{!managedResend && domainCount > 1 ? 's' : ''}
                </strong>
                {' · '}
                {managedResend
                  ? connections.data?.resend.domain
                  : domains.data?.domains.join(', ')}
              </p>
            ) : domains.error ? (
              <Feedback error={domains.error} />
            ) : null}
            <PreferenceSwitch
              label="Track opens and clicks"
              checked={settings.tracking}
              field="tracking"
            />
          </>
        )}
        {connections.data && (
          <ResendConnection
            connections={connections.data}
            refresh={connections.refresh}
            sender={settings.senderEmail}
            editing={editingResend}
            job={resendJob}
            onEdit={() => setPanel({ name: 'Resend', editing: true })}
            onConnected={() => setPanel({ name: 'Resend', editing: false })}
          />
        )}
        {configured && !editingResend && (
          <LiveTracking owner={role === 'owner'} />
        )}
      </ProviderRow>
      <ProviderRow
        name="OpenAI"
        icon={<Sparkles size={18} />}
        status={
          openAI
            ? settings.assistantEnabled
              ? 'Enabled'
              : 'Off'
            : openAIAction === 'Reconnect'
              ? 'Reconnect required'
              : setupStatus
        }
        state={openAI && settings.assistantEnabled ? 'ready' : 'off'}
        action={openAIAction}
        open={open === 'OpenAI'}
        editing={editingOpenAI}
        busy={saving}
        toggle={() => toggle('OpenAI', openAIAction)}
      >
        {openAI && !editingOpenAI && (
          <>
            <PreferenceSwitch
              label="Enable editorial assistant"
              checked={!!settings.assistantEnabled}
              field="assistantEnabled"
            />
            {settings.assistantModel && (
              <p>
                Model <code>{settings.assistantModel}</code>
              </p>
            )}
          </>
        )}
        {connections.data && (
          <OpenAIConnection
            connections={connections.data}
            refresh={connections.refresh}
            editing={editingOpenAI}
            job={openAIJob}
            onEdit={() => setPanel({ name: 'OpenAI', editing: true })}
            onConnected={() => setPanel({ name: 'OpenAI', editing: false })}
            onDisconnected={() =>
              setPanel((current) =>
                current?.name === 'OpenAI' ? null : current,
              )
            }
          />
        )}
      </ProviderRow>
      <ProviderRow
        name="GitHub"
        icon={<GitBranch size={18} />}
        status={
          repo ? (githubEnabled ? 'Enabled' : 'Off') : 'No repository assigned'
        }
        state={githubEnabled ? 'ready' : 'off'}
        action={repo ? 'Manage' : undefined}
        open={!!repo && open === 'GitHub'}
        busy={saving}
        toggle={() => toggle('GitHub', 'Manage')}
      >
        {repo && (
          <>
            <PreferenceSwitch
              label="Use in assistant"
              checked={githubEnabled}
              field="githubEnabled"
            />
            <Sources enabled={githubEnabled} liveRepo={repo} />
          </>
        )}
      </ProviderRow>
      {role === 'owner' && connections.error && (
        <LoadError error={connections.error} retry={connections.refresh} />
      )}
    </SettingsSection>
  );
}

interface TrackingSetup {
  source: 'worker' | 'studio' | null;
  endpoint: string;
  events: string[];
}

function LiveTracking({ owner }: { owner: boolean }) {
  const { api, request } = useWorkspaceApi();
  const setup = useData(() => api<TrackingSetup>('/api/tracking'));
  const action = useAction();
  const [secret, setSecret] = useState('');
  const configure = (manual = false) =>
    void action.run(async () => {
      if (manual)
        await request('/api/tracking/secret', 'PUT', { secret: secret.trim() });
      else await request('/api/tracking', 'POST');
      setSecret('');
      setup.refresh();
    }, 'Delivery reporting configured.');
  if (setup.error)
    return <LoadError error={setup.error} retry={setup.refresh} />;
  if (!setup.data) return <Pending label="Checking webhook setup…" />;
  const { source, endpoint, events } = setup.data;
  return (
    <div className="stack">
      <div className="row-actions">
        <Chip state={source ? 'ready' : 'warning'}>
          {source
            ? 'Delivery reporting configured'
            : 'Delivery reporting needs setup'}
        </Chip>
        {!source && owner && (
          <Button onClick={() => configure()} disabled={action.busy}>
            Set up delivery reporting
          </Button>
        )}
      </div>
      {owner && (
        <details className="disclosure">
          <summary>Advanced setup</summary>
          {source === 'worker' ? (
            <p>Webhook managed by your installation.</p>
          ) : (
            <>
              <p>
                Create a webhook in{' '}
                <a
                  className="text-link"
                  href="https://resend.com/webhooks"
                  target="_blank"
                  rel="noreferrer"
                >
                  Resend
                </a>{' '}
                with this URL and these events.
              </p>
              <code>{endpoint}</code>
              <ul>
                {events.map((event) => (
                  <li key={event}>
                    <code>{event}</code>
                  </li>
                ))}
              </ul>
              <Field label="Webhook signing secret">
                <input
                  type="password"
                  autoComplete="new-password"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                />
              </Field>
              <Button
                onClick={() => configure(true)}
                disabled={action.busy || !secret.trim()}
              >
                Save signing secret
              </Button>
            </>
          )}
        </details>
      )}
      <Feedback error={action.error} note={action.note} />
    </div>
  );
}

function Sources({
  enabled,
  liveRepo,
}: {
  enabled: boolean;
  liveRepo: string;
}) {
  const { api, request } = useWorkspaceApi();
  const sources = useData(
    () => api<GitHubSource[]>('/api/sources'),
    String(enabled),
  );
  const action = useAction();
  const [remove, setRemove] = useState<GitHubSource>();
  const [branch, setBranch] = useState('');
  const repos = sources.data ?? [];
  const canAdd = !repos.length;
  return (
    <div className="stack">
      <div className="stack">
        {sources.data && canAdd && (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void action.run(async () => {
                await request('/api/sources', 'POST', {
                  repo: liveRepo,
                  branch: branch || undefined,
                });
                setBranch('');
                sources.refresh();
              }, 'Repository added.');
            }}
          >
            <div className="form-grid">
              <Field label="Repository">
                <input
                  value={liveRepo}
                  readOnly
                  required
                  placeholder="owner/repository"
                />
              </Field>
              <Field label="Branch">
                <input
                  value={branch}
                  placeholder="main"
                  onChange={(event) => setBranch(event.target.value)}
                />
              </Field>
            </div>
            <div>
              <Button
                variant="primary"
                type="submit"
                disabled={action.busy || !enabled || !canAdd}
              >
                <Plus size={16} aria-hidden="true" />
                Add repository
              </Button>
            </div>
          </form>
        )}
        <Feedback error={action.error} note={action.note} />
      </div>
      <section className="stack">
        {sources.error && (
          <LoadError error={sources.error} retry={sources.refresh} />
        )}
        {sources.loading && !sources.data && (
          <Pending label="Loading configured sources…" />
        )}
        {sources.data?.length === 0 && (
          <Empty title="No repositories configured" />
        )}
        {repos.map((source) => (
          <Repository
            key={source.id}
            source={source}
            enabled={enabled}
            onRemove={() => setRemove(source)}
          />
        ))}
      </section>
      {remove && (
        <Confirm
          title="Remove this repository?"
          action="Remove source"
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            await request('/api/sources/' + localPath(remove.id), 'DELETE');
            sources.refresh();
          }}
        >
          <p>{remove.repo} will be removed from future assistant requests.</p>
        </Confirm>
      )}
    </div>
  );
}

function Repository({
  source,
  enabled,
  onRemove,
}: {
  source: GitHubSource;
  enabled: boolean;
  onRemove: () => void;
}) {
  const { api } = useWorkspaceApi();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const filter = useDeferredValue(query.trim().toLowerCase());
  const active = open && enabled;
  const commits = useData(
    () =>
      active
        ? api<GitHubCommit[]>(
            '/api/sources/' + localPath(source.id) + '/commits',
          )
        : Promise.resolve([]),
    source.id + ':' + active,
  );
  const visible =
    commits.data?.filter(({ title }) => title.toLowerCase().includes(filter)) ??
    [];
  return (
    <article className="repository stack">
      <div className="section-heading">
        <div>
          <h3>{source.repo}</h3>
          <p>{source.branch}</p>
        </div>
        <div className="row-actions">
          <Chip
            state={
              !enabled
                ? 'disconnected'
                : commits.error
                  ? 'unavailable'
                  : source.status
            }
          />
          <IconButton label={'Remove ' + source.repo} onClick={onRemove}>
            <Trash2 size={17} />
          </IconButton>
        </div>
      </div>
      {enabled && (
        <details
          className="disclosure"
          onToggle={(event) => setOpen(event.currentTarget.open)}
        >
          <summary>View recent commits</summary>
          {open && (
            <div className="stack">
              <div className="row-actions">
                <Field label="Filter commits">
                  <SearchInput value={query} onValueChange={setQuery} />
                </Field>
                <Button
                  variant="quiet"
                  onClick={commits.refresh}
                  disabled={commits.loading}
                >
                  Refresh commits
                </Button>
              </div>
              {commits.error && (
                <LoadError error={commits.error} retry={commits.refresh} />
              )}
              {commits.loading && <Pending label="Loading commits…" />}
              {!commits.loading && !commits.error && !visible.length && (
                <p className="muted">
                  {filter ? 'No matching commits.' : 'No recent commits.'}
                </p>
              )}
              {!!visible.length && (
                <ul className="commit-list">
                  {visible.map((commit) => (
                    <li key={commit.sha}>
                      <span>
                        {commit.url ? (
                          <a
                            className="text-link"
                            href={commit.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {commit.title}
                          </a>
                        ) : (
                          commit.title
                        )}
                        <small>{dateLabel(commit.date)}</small>
                      </span>
                      <code>{commit.sha.slice(0, 8)}</code>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </details>
      )}
    </article>
  );
}
