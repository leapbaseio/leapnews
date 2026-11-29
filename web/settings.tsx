import { useState } from 'react';
import {
  ArrowUpRight,
  GitBranch,
  Mail,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { GitHubCommit, GitHubSource } from '../shared/model';
import { api, dateLabel, localPath, request } from './api';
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
  Link,
  LoadError,
  PageHeading,
  Pending,
  useAction,
  useData,
} from './ui';
import { StudioProfile, StudioTeam } from './studio-accounts';

export function SettingsPage({ tab }: { tab: string }) {
  const data = useStudioData('settings');
  const action = useAction();
  const [edits, setEdits] = useState<Partial<StudioSettings>>({});
  const settings = data.data && { ...data.data, ...edits };
  const sections = (
    ['publication', 'profile', 'integrations', 'sources', 'team'] as const
  ).filter(
    (item) =>
      (item !== 'profile' || !!settings?.operator) &&
      (item !== 'sources' || !!settings?.githubSourceRepo) &&
      (item !== 'team' || settings?.operator?.role === 'owner'),
  );
  const section = sections.find((item) => item === tab) ?? 'publication';
  const audiences = useStudioData(
    (data.data ? section === 'publication' : !tab) ? 'audiences' : null,
  );
  const needsDomains = !!data.data && section === 'publication';
  const domains = useStudioData(needsDomains ? 'senderDomains' : null);
  if (data.error && !settings)
    return <LoadError error={data.error} retry={data.refresh} />;
  if (!settings) return <Pending label="Loading publication settings…" />;
  const openAI = settings.assistantProvider === 'openai';
  const update = (patch: Partial<StudioSettings>) =>
    setEdits((latest) => ({ ...latest, ...patch }));
  const updateSender = (
    index: number,
    patch: Partial<{ name: string; email: string }>,
  ) =>
    update({
      senders: settings.senders?.map((entry, position) =>
        position === index ? { ...entry, ...patch } : entry,
      ),
    });
  const save = (values: Partial<StudioSettings>) =>
    void action.run(async () => {
      await request('/api/settings', 'PATCH', values);
      setEdits((current) => {
        const remaining = { ...current };
        for (const key of Object.keys(values) as (keyof StudioSettings)[]) {
          if (current[key] === values[key]) delete remaining[key];
        }
        return remaining;
      });
    }, 'Settings saved.');
  return (
    <>
      <PageHeading title="Settings" />
      <div className="toolbar">
        <nav aria-label="Settings sections" className="tabs">
          {sections.map((item) => (
            <Link
              key={item}
              replace
              href={
                item === 'publication'
                  ? '/studio/settings'
                  : '/studio/settings/' + item
              }
              aria-current={section === item ? 'page' : undefined}
              onClick={() => {
                action.setError('');
                action.setNote('');
              }}
            >
              {item.charAt(0).toUpperCase() + item.slice(1)}
            </Link>
          ))}
        </nav>
      </div>
      <Feedback error={action.error || data.error} note={action.note} />
      {section === 'publication' && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            save({
              publication: settings.publication,
              logo: settings.logo,
              footer: settings.footer,
              defaultAudienceId: settings.defaultAudienceId,
              senderName: settings.senderName,
              senderEmail: settings.senderEmail,
              senders: settings.senders,
            });
          }}
        >
          <section className="panel stack">
            <h2>Publication details</h2>
            <div className="form-grid">
              <Field label="Publication name">
                <input
                  required
                  maxLength={100}
                  value={settings.publication}
                  onChange={(event) =>
                    update({ publication: event.target.value })
                  }
                />
              </Field>
              <Field label="Logo URL">
                <input
                  value={settings.logo ?? ''}
                  onChange={(event) => update({ logo: event.target.value })}
                />
              </Field>
            </div>
            <Field label="Publication footer">
              <textarea
                rows={3}
                value={settings.footer}
                onChange={(event) => update({ footer: event.target.value })}
              />
            </Field>
            <Field label="Default broadcast audience">
              <select
                value={settings.defaultAudienceId ?? ''}
                onChange={(event) =>
                  update({ defaultAudienceId: event.target.value || null })
                }
              >
                <option value="">First available audience</option>
                {audiences.data?.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                  </option>
                ))}
              </select>
            </Field>
            {audiences.error && (
              <LoadError error={audiences.error} retry={audiences.refresh} />
            )}
            <Link className="text-link" href="/studio/audience">
              Manage audiences <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </section>
          <section className="panel stack">
            <div className="section-heading">
              <h2>Senders</h2>
              <Chip state={settings.transport ?? 'connected'} />
            </div>
            {domains.error && (
              <LoadError error={domains.error} retry={domains.refresh} />
            )}
            {domains.data?.domains.length === 0 && (
              <p>
                No verified Resend domains are available. Verify a sender domain
                in Resend.
              </p>
            )}
            <h3>Primary sender</h3>
            <div className="form-grid">
              <Field label="Sender name">
                <input
                  value={settings.senderName}
                  onChange={(event) =>
                    update({ senderName: event.target.value })
                  }
                />
              </Field>
              <SenderEmail
                label="Sender email"
                email={settings.senderEmail}
                domains={domains.data?.domains}
                onChange={(senderEmail) => update({ senderEmail })}
              />
            </div>
            <SenderStatus
              email={settings.senderEmail}
              domains={domains.data?.domains}
            />
            <h3>Alternate senders</h3>
            {settings.senders?.map((entry, index) => (
              <div className="sender-row" key={index}>
                <Field label={'Alternate sender ' + (index + 1) + ' name'}>
                  <input
                    value={entry.name}
                    onChange={(event) =>
                      updateSender(index, { name: event.target.value })
                    }
                  />
                </Field>
                <SenderEmail
                  label={'Alternate sender ' + (index + 1) + ' email'}
                  email={entry.email}
                  domains={domains.data?.domains}
                  onChange={(email) => updateSender(index, { email })}
                  required
                />
                <IconButton
                  label={'Remove alternate sender ' + (index + 1)}
                  onClick={() =>
                    update({
                      senders: settings.senders?.filter(
                        (_, position) => position !== index,
                      ),
                    })
                  }
                >
                  <Trash2 size={17} />
                </IconButton>
                <SenderStatus
                  email={entry.email}
                  domains={domains.data?.domains}
                />
              </div>
            ))}
            <div>
              <Button
                onClick={() =>
                  update({
                    senders: [
                      ...(settings.senders ?? []),
                      { name: '', email: '' },
                    ],
                  })
                }
              >
                <Plus size={16} aria-hidden="true" />
                Add alternate sender
              </Button>
            </div>
          </section>
          <div>
            <Button variant="primary" type="submit" disabled={action.busy}>
              <Save size={16} aria-hidden="true" />
              {action.busy ? 'Saving…' : 'Save publication settings'}
            </Button>
          </div>
        </form>
      )}
      {section === 'integrations' && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            save({
              tracking: settings.tracking,
              ...(openAI
                ? { assistantEnabled: settings.assistantEnabled }
                : {}),
            });
          }}
        >
          <div className="two-up">
            <section className="panel stack">
              <div className="section-heading">
                <h2>
                  <Mail size={18} aria-hidden="true" /> Email transport
                </h2>
                <Chip state={settings.transport ?? 'connected'} />
              </div>
              <p>
                Resend sends mail from your verified domain. Scheduled campaigns
                and welcome flows run automatically.
              </p>
            </section>
            <section className="panel stack">
              <div className="section-heading">
                <h2>Tracking</h2>
                <Chip state={settings.tracking ? 'ready' : 'off'}>
                  {settings.tracking ? 'Tracking on' : 'Tracking off'}
                </Chip>
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.tracking}
                  onChange={(event) =>
                    update({ tracking: event.target.checked })
                  }
                />
                Record engagement from Resend
              </label>
              <LiveTracking />
            </section>
            <section className="panel stack">
              <div className="section-heading">
                <h2>
                  <Sparkles size={18} aria-hidden="true" /> OpenAI assistant
                </h2>
                <Chip
                  state={openAI && settings.assistantEnabled ? 'ready' : 'off'}
                >
                  {!openAI
                    ? 'Setup required'
                    : settings.assistantEnabled
                      ? 'Configured'
                      : 'Off'}
                </Chip>
              </div>
              {openAI ? (
                <>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={settings.assistantEnabled === true}
                      onChange={(event) =>
                        update({ assistantEnabled: event.target.checked })
                      }
                    />
                    Enable the editorial assistant
                  </label>
                  <p>
                    Model <code>{settings.assistantModel}</code>
                  </p>
                </>
              ) : (
                <p>
                  Set <code>OPENAI_API_KEY</code> on the Worker to enable the
                  assistant.
                </p>
              )}
            </section>
          </div>
          <div>
            <Button variant="primary" type="submit" disabled={action.busy}>
              <Save size={16} aria-hidden="true" />
              {action.busy ? 'Saving…' : 'Save integrations'}
            </Button>
          </div>
        </form>
      )}
      {section === 'sources' && settings.githubSourceRepo && (
        <Sources
          enabled={settings.githubEnabled !== false}
          liveRepo={settings.githubSourceRepo}
          onToggle={(githubEnabled) => save({ githubEnabled })}
          updating={action.busy}
        />
      )}
      {section === 'profile' && settings.operator && (
        <StudioProfile operator={settings.operator} />
      )}
      {section === 'team' && <StudioTeam />}
    </>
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
      <Field label={label + ' domain'}>
        <select
          value={domain}
          required={required || !!local}
          onChange={(event) =>
            onChange(
              local + (event.target.value ? '@' + event.target.value : ''),
            )
          }
        >
          <option value="">Choose a verified domain</option>
          {domain && !domains.includes(domain) && (
            <option value={domain}>{domain} (current)</option>
          )}
          {domains.map((verified) => (
            <option key={verified} value={verified}>
              {verified}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

function SenderStatus({
  email,
  domains,
}: {
  email: string;
  domains?: string[];
}) {
  const domain = email.trim().toLowerCase().split('@')[1];
  if (!domains || !domain)
    return (
      <p className="sender-status">
        Review &amp; send checks the configured sender.
      </p>
    );
  return (
    <p className="sender-status">
      <Chip state={domains.includes(domain) ? 'verified' : 'warning'}>
        {domains.includes(domain) ? 'Resend verified' : 'Domain unverified'}
      </Chip>
    </p>
  );
}

interface TrackingSetup {
  source: 'worker' | 'studio' | null;
  endpoint: string;
  events: string[];
}

function LiveTracking() {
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
  onToggle,
  updating,
}: {
  enabled: boolean;
  liveRepo: string;
  onToggle: (enabled: boolean) => void;
  updating: boolean;
}) {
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
      <section className="panel stack">
        <div className="section-heading">
          <h2>
            <GitBranch size={18} aria-hidden="true" /> GitHub sources
          </h2>
          <Chip state={enabled ? 'connected' : 'disconnected'} />
        </div>
        <p>
          Read recent commit subjects and choose this source in the editor when
          drafting release notes or product updates.
        </p>
        <div>
          <Button onClick={() => onToggle(!enabled)} disabled={updating}>
            {enabled ? 'Disable GitHub Sources' : 'Enable GitHub Sources'}
          </Button>
        </div>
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
      </section>
      <section className="panel stack">
        <div className="section-heading">
          <h2>Recent activity</h2>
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
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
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
      {enabled && commits.data?.length === 0 && !commits.loading && (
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
