import { useId, useState, type ReactNode } from 'react';
import { GitBranch, Mail, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { GitHubSource, GitHubCommit } from '../shared/model';
import { dateLabel, localPath, useWorkspaceApi } from './api';
import type { StudioSettings } from './studio-cache';
import { useStudioData } from './studio-data';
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
import { useSaveSettings, SettingsSection } from './settings-ui';

type Provider = 'Resend' | 'OpenAI' | 'GitHub';

function ProviderRow({
  name,
  icon,
  status,
  state,
  open,
  toggle,
  retry,
  children,
}: {
  name: Provider;
  icon: ReactNode;
  status: string;
  state: string;
  open: boolean;
  toggle: () => void;
  retry?: () => void;
  children: ReactNode;
}) {
  const id = useId();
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
          <Button
            aria-label={(open ? 'Close ' : 'Manage ') + name}
            aria-expanded={open}
            aria-controls={id}
            onClick={toggle}
          >
            {open ? 'Close' : 'Manage'}
          </Button>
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
  const [open, setOpen] = useState<Provider | null>(
    openSources && settings.githubSourceRepo ? 'GitHub' : null,
  );
  const configured = settings.transport === 'connected';
  const domains = useStudioData(configured ? 'senderDomains' : null);
  const openAI = settings.assistantProvider === 'openai';
  const repo = settings.githubSourceRepo;
  const toggle = (name: Provider) => setOpen(open === name ? null : name);
  const domainCount = domains.data?.domains.length ?? 0;
  const resendStatus = !configured
    ? settings.transport === 'unavailable'
      ? 'Unavailable'
      : 'Setup required'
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
          domains.loading && configured && !domains.error && !domains.data
            ? 'pending'
            : configured && !domains.error && domainCount
              ? 'verified'
              : 'warning'
        }
        open={open === 'Resend'}
        toggle={() => toggle('Resend')}
        retry={domains.error ? domains.refresh : undefined}
      >
        <div>
          <h4>Sending domains</h4>
          {domains.error ? (
            <Feedback error={domains.error} />
          ) : !configured ? (
            <p className="muted">
              Check the Resend configuration on the Worker.
            </p>
          ) : domains.data ? (
            <p>
              {domainCount
                ? domains.data.domains.join(', ')
                : 'Verify a sending domain in Resend.'}
            </p>
          ) : (
            <Pending label="Checking sender domains…" />
          )}
        </div>
        <div>
          <h4>Engagement tracking</h4>
          <PreferenceSwitch
            label="Record engagement from Resend"
            checked={settings.tracking}
            field="tracking"
          />
        </div>
        <LiveTracking />
      </ProviderRow>
      <ProviderRow
        name="OpenAI"
        icon={<Sparkles size={18} />}
        status={
          openAI
            ? settings.assistantEnabled
              ? 'Enabled'
              : 'Off'
            : 'Setup required'
        }
        state={openAI && settings.assistantEnabled ? 'ready' : 'off'}
        open={open === 'OpenAI'}
        toggle={() => toggle('OpenAI')}
      >
        {openAI ? (
          <>
            <PreferenceSwitch
              label="Enable the editorial assistant"
              checked={!!settings.assistantEnabled}
              field="assistantEnabled"
            />
            {settings.assistantModel && (
              <p>
                Model <code>{settings.assistantModel}</code>
              </p>
            )}
          </>
        ) : (
          <p>
            Set <code>OPENAI_API_KEY</code> on the Worker to enable the
            editorial assistant.
          </p>
        )}
      </ProviderRow>
      {repo && (
        <ProviderRow
          name="GitHub"
          icon={<GitBranch size={18} />}
          status={settings.githubEnabled !== false ? 'Enabled' : 'Off'}
          state={settings.githubEnabled !== false ? 'ready' : 'off'}
          open={open === 'GitHub'}
          toggle={() => toggle('GitHub')}
        >
          <PreferenceSwitch
            label="Use GitHub Sources"
            checked={settings.githubEnabled !== false}
            field="githubEnabled"
          />
          <Sources enabled={settings.githubEnabled !== false} liveRepo={repo} />
        </ProviderRow>
      )}
    </SettingsSection>
  );
}

interface TrackingSetup {
  source: 'worker' | 'studio' | null;
  endpoint: string;
  events: string[];
}

function LiveTracking() {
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
    }, 'Webhook signing is configured.');
  if (setup.error)
    return <LoadError error={setup.error} retry={setup.refresh} />;
  if (!setup.data) return <Pending label="Checking webhook setup…" />;
  const { source, endpoint, events } = setup.data;
  return (
    <div className="stack">
      <p>
        <Chip state={source ? 'ready' : 'warning'}>
          {source ? 'Signing configured' : 'Webhook setup required'}
        </Chip>
      </p>
      {source === 'worker' ? (
        <p>
          The Worker supplies the signing secret for <code>{endpoint}</code>.
        </p>
      ) : (
        <>
          {source && (
            <p>
              The studio holds the signing secret for <code>{endpoint}</code>.
            </p>
          )}
          <div>
            <Button onClick={() => configure()} disabled={action.busy}>
              {source ? 'Check Resend webhook' : 'Connect Resend webhook'}
            </Button>
          </div>
          <details className="disclosure">
            <summary>Manual webhook setup</summary>
            <p>
              In Resend, create a webhook for <code>{endpoint}</code> with these
              events.
            </p>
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
          </details>
        </>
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
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const repos = sources.data ?? [];
  const canAdd = !repos.length;
  return (
    <div className="stack">
      <div className="stack">
        <p className="muted">
          Use recent commits from the assigned repository when drafting with the
          assistant.
        </p>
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
              <Field
                label="Repository"
                hint="Repository assigned to the read-only GitHub App."
              >
                <input
                  value={liveRepo}
                  readOnly
                  required
                  placeholder="owner/repository"
                />
              </Field>
              <Field label="Branch" hint="Leave blank to read main.">
                <input
                  value={branch}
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
        <div className="section-heading">
          <h4>Recent activity</h4>
        </div>
        {sources.error && (
          <LoadError error={sources.error} retry={sources.refresh} />
        )}
        {sources.loading && !sources.data && (
          <Pending label="Loading configured sources…" />
        )}
        {sources.data?.length === 0 && (
          <Empty title="No repositories configured" />
        )}
        {!!repos.length && (
          <form
            className="toolbar search-toolbar"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(query.trim());
            }}
          >
            <Field
              label="Search commit subjects"
              hint="Search the 20 most recent commits."
            >
              <SearchInput value={query} onValueChange={setQuery} />
            </Field>
            <Button type="submit">Search activity</Button>
          </form>
        )}
        {repos.map((source) => (
          <Repository
            key={source.id}
            source={source}
            query={search}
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
  query,
  enabled,
  onRemove,
}: {
  source: GitHubSource;
  query: string;
  enabled: boolean;
  onRemove: () => void;
}) {
  const { api } = useWorkspaceApi();
  const commits = useData(
    () =>
      enabled
        ? api<GitHubCommit[]>(
            '/api/sources/' +
              localPath(source.id) +
              '/commits?' +
              new URLSearchParams({ q: query }),
          )
        : Promise.resolve([]),
    source.id + ':' + query + ':' + enabled,
  );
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
          {enabled && source.status === 'connected' && (
            <Button
              variant="quiet"
              onClick={commits.refresh}
              disabled={commits.loading}
            >
              Refresh commits
            </Button>
          )}
          <IconButton label={'Remove ' + source.repo} onClick={onRemove}>
            <Trash2 size={17} />
          </IconButton>
        </div>
      </div>
      {commits.error && (
        <LoadError error={commits.error} retry={commits.refresh} />
      )}
      {commits.loading && <Pending label="Loading commit subjects…" />}
      {enabled &&
        !commits.error &&
        commits.data?.length === 0 &&
        !commits.loading && (
          <p className="muted">
            {query
              ? 'No commit subjects match this search.'
              : 'No recent activity in this repository.'}
          </p>
        )}
      {enabled && !!commits.data?.length && (
        <ul className="commit-list">
          {commits.data.map((commit) => (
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
    </article>
  );
}
