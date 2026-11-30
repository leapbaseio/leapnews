import { SearchInput } from './input-controls';
import { Select, Option, OptionGroup } from './select';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Clock3,
  Copy,
  FilePenLine,
  Plus,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import type { Issue, IssueSummary, Template } from '../shared/model';
import { dateLabel, localPath, useWorkspaceApi } from './api';
import { useStudioData } from './studio-data';
import {
  AddButton,
  Button,
  Chip,
  Confirm,
  Empty,
  Feedback,
  Field,
  Link,
  LoadError,
  Modal,
  NoMatches,
  PageHeading,
  Pending,
  useWorkspaceNavigate,
  useAction,
  useData,
} from './ui';

export const issuePath = (id: string) => '/studio/mail/' + localPath(id);
export const flowPath = (id: string) => '/studio/automations/' + localPath(id);
const campaignState = (issue: IssueSummary) =>
  issue.deliveryPartial ? 'partial' : issue.status;

export function CampaignStatus({ issue }: { issue: IssueSummary }) {
  return issue.deliveryPartial ? (
    <Chip state="warning">Partial send</Chip>
  ) : (
    <Chip state={issue.status} />
  );
}

export function NewIssue({ onClose }: { onClose: () => void }) {
  const { api, request } = useWorkspaceApi();
  const navigate = useWorkspaceNavigate();
  const library = useData(() => api<Template[]>('/api/templates'));
  const [choice, setChoice] = useState('');
  const action = useAction();
  return (
    <Modal title="New campaign" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const issue = await request<Issue>(
              '/api/issues',
              'POST',
              choice ? { templateId: choice } : {},
            );
            onClose();
            navigate(issuePath(issue.id));
          });
        }}
      >
        <Select label="Starting layout" value={choice} onChange={setChoice}>
          <Option value="">Blank issue</Option>
          {library.data?.filter((item) => item.builtIn).length ? (
            <OptionGroup label="Built-in layouts">
              {library.data
                .filter((item) => item.builtIn)
                .map((item) => (
                  <Option value={item.id} key={item.id}>
                    {item.name}
                  </Option>
                ))}
            </OptionGroup>
          ) : null}
          {library.data?.filter((item) => !item.builtIn).length ? (
            <OptionGroup label="Personal layouts">
              {library.data
                .filter((item) => !item.builtIn)
                .map((item) => (
                  <Option value={item.id} key={item.id}>
                    {item.name}
                  </Option>
                ))}
            </OptionGroup>
          ) : null}
        </Select>
        {library.loading && <Pending label="Loading layouts…" />}
        {library.error && (
          <LoadError error={library.error} retry={library.refresh} />
        )}
        <Feedback error={action.error} />
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <AddButton type="submit" disabled={action.busy}>
            {action.busy ? 'Creating…' : 'Create campaign'}
          </AddButton>
        </div>
      </form>
    </Modal>
  );
}

export function Overview() {
  const issues = useStudioData('campaigns');
  const audiences = useStudioData('audiences');
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeading
        title="Overview"
        actions={
          <AddButton onClick={() => setCreating(true)}>New campaign</AddButton>
        }
      />
      <div className="queue-counts" aria-label="Publication totals">
        {['draft', 'scheduled', 'sent'].map((status) => (
          <Link key={status} href={'/studio/mail?status=' + status}>
            <span>
              {status === 'draft'
                ? 'Drafts'
                : status === 'sent'
                  ? 'Sent'
                  : 'Scheduled'}
            </span>
            <strong>
              {issues.data?.filter((issue) => campaignState(issue) === status)
                .length ?? '—'}
            </strong>
          </Link>
        ))}
        <Link href="/studio/audience">
          <span>Confirmed memberships</span>
          <strong>
            {audiences.data?.reduce((n, a) => n + a.subscribed, 0) ?? '—'}
          </strong>
        </Link>
      </div>
      <div className="two-up">
        <section className="panel stack">
          <h2>Recent campaigns</h2>
          {issues.error && (
            <LoadError error={issues.error} retry={issues.refresh} />
          )}
          {issues.loading && !issues.data?.length && (
            <Pending label="Loading campaigns…" />
          )}
          {issues.data?.slice(0, 5).map((issue) => (
            <div className="section-heading" key={issue.id}>
              <Link className="table-link" href={issuePath(issue.id)}>
                {issue.subject}
              </Link>
              <CampaignStatus issue={issue} />
            </div>
          ))}
          {issues.data?.length === 0 && !issues.loading && !issues.error && (
            <p>No campaigns yet.</p>
          )}
          <Link className="text-link" href="/studio/mail">
            All campaigns
          </Link>
        </section>
        <section className="panel stack">
          <h2>Audiences</h2>
          {audiences.error && (
            <LoadError error={audiences.error} retry={audiences.refresh} />
          )}
          {audiences.loading && !audiences.data?.length && (
            <Pending label="Loading audiences…" />
          )}
          {audiences.data?.map((list) => (
            <div className="section-heading" key={list.id}>
              <Link
                className="table-link"
                href={'/studio/audience?list=' + localPath(list.id)}
              >
                {list.name}
              </Link>
              <span>{list.subscribed} confirmed</span>
            </div>
          ))}
          {audiences.data?.length === 0 &&
            !audiences.loading &&
            !audiences.error && <p>No audiences yet.</p>}
        </section>
      </div>
      {creating && <NewIssue onClose={() => setCreating(false)} />}
    </>
  );
}
export function Mail({ search }: { search: string }) {
  const { api, request } = useWorkspaceApi();
  const navigate = useWorkspaceNavigate();
  const list = useStudioData('campaigns');
  const clock = useData(() =>
    api<{ now: string }>('/api/clock').catch(() => ({ now: '' })),
  );
  const audiences = useStudioData('audiences');
  const [creating, setCreating] = useState(false);
  const [remove, setRemove] = useState<IssueSummary>();
  const [query, setQuery] = useState('');
  const searchField = useRef<HTMLInputElement>(null);
  const action = useAction();
  const status = new URLSearchParams(search).get('status') || 'all';
  const filtered = (list.data ?? []).filter(
    (item) =>
      (status === 'all' || campaignState(item) === status) &&
      (item.subject || 'Untitled issue')
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const duplicate = (issue: IssueSummary) =>
    void action.run(async () =>
      navigate(
        issuePath(
          (
            await request<Issue>(
              '/api/issues/' + localPath(issue.id) + '/duplicate',
              'POST',
            )
          ).id,
        ),
      ),
    );
  return (
    <>
      <PageHeading
        title="Campaigns"
        actions={
          <AddButton onClick={() => setCreating(true)}>New campaign</AddButton>
        }
      />
      <section className="queue-counts" aria-label="Campaign totals">
        {(
          [
            { label: 'Drafts', status: 'draft', Icon: FilePenLine },
            { label: 'Scheduled', status: 'scheduled', Icon: Clock3 },
            { label: 'Sent', status: 'sent', Icon: Send },
          ] as const
        ).map(({ label, status, Icon }) => (
          <Link key={status} href={'/studio/mail?status=' + status}>
            <span>
              <Icon size={15} aria-hidden="true" />
              {label}
            </span>
            <strong>
              {list.data
                ? list.data.filter((issue) => campaignState(issue) === status)
                    .length
                : '—'}
            </strong>
          </Link>
        ))}
        <Link href="/studio/audience">
          <span>
            <Users size={15} aria-hidden="true" />
            Confirmed memberships
          </span>
          <strong>
            {audiences.data
              ? audiences.data.reduce(
                  (count, audience) => count + audience.subscribed,
                  0,
                )
              : '—'}
          </strong>
        </Link>
      </section>
      <div className="toolbar">
        <nav className="tabs" aria-label="Filter campaigns">
          {[
            'all',
            'draft',
            'scheduled',
            'sending',
            'sent',
            'partial',
            'failed',
          ].map((state) => (
            <Link
              aria-current={state === status ? 'page' : undefined}
              href={
                '/studio/mail' + (state === 'all' ? '' : '?status=' + state)
              }
              key={state}
            >
              {state === 'all'
                ? 'All campaigns'
                : state === 'partial'
                  ? 'Partial sends'
                  : state.charAt(0).toUpperCase() + state.slice(1)}
            </Link>
          ))}
        </nav>
        <SearchInput
          aria-label="Search campaigns"
          inputRef={searchField}
          placeholder="Search campaigns"
          value={query}
          onValueChange={setQuery}
        />
      </div>
      <Feedback error={action.error} />
      {list.error && <LoadError error={list.error} retry={list.refresh} />}
      {list.loading && !filtered.length && (
        <Pending label="Loading campaigns…" />
      )}
      {!!filtered.length && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Campaign</th>
                <th>Status</th>
                <th>Audience</th>
                <th>Last edited</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Link className="table-link" href={issuePath(item.id)}>
                      {item.subject || 'Untitled issue'}
                    </Link>
                    {item.preheader && (
                      <small className="block-text">{item.preheader}</small>
                    )}
                    {item.deliveryDetail && (
                      <small className="block-text">
                        {item.deliveryDetail}
                      </small>
                    )}
                  </td>
                  <td>
                    <CampaignStatus issue={item} />
                    {item.scheduledAt && (
                      <small className="block-text">
                        {clock.data?.now && clock.data.now >= item.scheduledAt
                          ? 'Overdue · '
                          : ''}
                        {dateLabel(item.scheduledAt, true)}
                      </small>
                    )}
                  </td>
                  <td>
                    {audiences.data?.find((list) => list.id === item.audienceId)
                      ?.name || '—'}
                  </td>
                  <td>{dateLabel(item.updatedAt)}</td>
                  <td>
                    <div className="row-actions campaign-actions">
                      {['sending', 'sent', 'failed'].includes(item.status) && (
                        <Link
                          className="text-link"
                          href={issuePath(item.id) + '/report'}
                        >
                          Results
                        </Link>
                      )}
                      <Button
                        variant="quiet"
                        onClick={() => duplicate(item)}
                        disabled={action.busy}
                        aria-label={'Duplicate ' + (item.subject || 'issue')}
                      >
                        <Copy size={16} aria-hidden="true" />
                      </Button>
                      {item.status !== 'sending' && (
                        <Button
                          variant="quiet"
                          onClick={() => setRemove(item)}
                          aria-label={'Delete ' + (item.subject || 'issue')}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!list.loading &&
        !list.error &&
        list.data &&
        !filtered.length &&
        (list.data.length ? (
          <NoMatches
            title="No matching campaigns"
            onClear={() => {
              setQuery('');
              if (status !== 'all') navigate('/studio/mail');
              searchField.current?.focus();
            }}
          />
        ) : (
          <Empty
            title="No campaigns yet"
            description="Choose “New campaign” to start your first newsletter."
          />
        ))}
      {creating && <NewIssue onClose={() => setCreating(false)} />}
      {remove && (
        <Confirm
          title={
            remove.status === 'draft'
              ? 'Delete this draft?'
              : 'Delete this campaign?'
          }
          action={
            remove.status === 'draft' ? 'Delete draft' : 'Delete campaign'
          }
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            await request('/api/issues/' + localPath(remove.id), 'DELETE');
          }}
        >
          <p>
            “{remove.subject || 'Untitled issue'}” will be deleted.
            {remove.status === 'scheduled'
              ? ' Its scheduled send will be cancelled.'
              : ''}
          </p>
        </Confirm>
      )}
    </>
  );
}

export function Templates() {
  const { api, apiUrl, request } = useWorkspaceApi();
  const catalog = useData(() => api<Template[]>('/api/templates'));
  const [builtIn, setBuiltIn] = useState(true);
  const navigate = useWorkspaceNavigate();
  const create = useAction();
  const templates = catalog.data?.filter((item) => item.builtIn === builtIn);

  const [remove, setRemove] = useState<Template>();
  return (
    <>
      <PageHeading
        title="Templates"
        actions={
          <Link className="button button--secondary" href="/studio/mail">
            Open campaigns <ArrowRight size={16} aria-hidden="true" />
          </Link>
        }
      />
      {catalog.error && (
        <LoadError error={catalog.error} retry={catalog.refresh} />
      )}
      {catalog.loading && !catalog.data && (
        <Pending label="Loading the library…" />
      )}
      <nav className="tabs" aria-label="Template library">
        <button aria-pressed={builtIn} onClick={() => setBuiltIn(true)}>
          Library
        </button>
        <button aria-pressed={!builtIn} onClick={() => setBuiltIn(false)}>
          Saved
        </button>
      </nav>
      <Feedback error={create.error} />
      {templates && (
        <section
          className="template-section"
          aria-label={builtIn ? 'Library templates' : 'Saved templates'}
        >
          {templates.length ? (
            <div className="template-grid">
              {templates.map((item) => (
                <article className="template-card" key={item.id}>
                  <div
                    className="template-art"
                    aria-hidden="true"
                    style={{ background: item.theme.paper }}
                  >
                    <iframe
                      title={item.name + ' preview'}
                      src={apiUrl(
                        '/api/templates/' + localPath(item.id) + '/preview',
                      )}
                      sandbox=""
                      tabIndex={-1}
                      loading="lazy"
                    />
                  </div>
                  <div className="template-info">
                    <h3>{item.name}</h3>
                    {item.description && <p>{item.description}</p>}
                    <div className="row-actions">
                      <Button
                        disabled={create.busy}
                        onClick={() =>
                          void create.run(async () => {
                            const issue = await request<Issue>(
                              '/api/issues',
                              'POST',
                              { templateId: item.id },
                            );
                            navigate(issuePath(issue.id));
                          })
                        }
                      >
                        <Plus size={15} aria-hidden="true" />
                        Use template
                      </Button>
                      {!builtIn && (
                        <Button
                          variant="quiet"
                          aria-label={'Delete ' + item.name}
                          onClick={() => setRemove(item)}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            !catalog.loading &&
            !catalog.error && (
              <p className="muted">
                {builtIn
                  ? 'No built-in layouts available.'
                  : 'Choose “Save as template” in the campaign editor to add a personal layout.'}
              </p>
            )
          )}
        </section>
      )}
      {remove && (
        <Confirm
          title="Delete saved template?"
          action="Delete template"
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            await request('/api/templates/' + localPath(remove.id), 'DELETE');
            catalog.refresh();
          }}
        >
          <p>
            “{remove.name}” will be removed from your library. Issues already
            created from it keep their design.
          </p>
        </Confirm>
      )}
    </>
  );
}

export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = title + ' · LeapNews';
  }, [title]);
}
