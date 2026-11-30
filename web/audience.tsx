import { NumberInput, SearchInput } from './input-controls';
import { Select, Option } from './select';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Clipboard,
  Download,
  MailCheck,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Audience, Issue, Member } from '../shared/model';
import { dateLabel, localPath, memberNames, useWorkspaceApi } from './api';
import type { StudioReads } from './studio-cache';
import { useStudioData } from './studio-data';
import { useWorkspace, workspacePublicPath } from './workspace';
import { CsvImport } from './imports';
import { issuePath } from './publication';
import {
  AddButton,
  Button,
  Chip,
  Confirm,
  Empty,
  Feedback,
  Field,
  IconButton,
  Link,
  LoadError,
  Modal,
  NoMatches,
  PageHeading,
  Pager,
  Pending,
  Stats,
  useWorkspaceNavigate,
  useAction,
  useData,
} from './ui';

type List = StudioReads['audiences'][number];
type Contact = Member & {
  consentAt?: string;
  optedOutAt?: string;
  withdrawnAt?: string;
  confirmationDue?: 'first' | 'reminder' | null;
  confirmationError?: string;
};
type Inactivity = {
  eligible: number;
  waiting: number;
  removed: number;
  ready: boolean;
  reason?: string;
  earliest?: string;
};
const audiencePath = (id: string) => '/api/audiences/' + localPath(id);

export function AudiencePage({ search }: { search: string }) {
  const navigate = useWorkspaceNavigate();
  const list = useStudioData('audiences');
  const settings = useStudioData('settings');
  const [showNew, setShowNew] = useState(false);
  const requested = new URLSearchParams(search).get('list');
  const current =
    list.data?.find((item) => item.id === requested) ??
    list.data?.find((item) => item.id === settings.data?.defaultAudienceId) ??
    list.data?.[0];
  return (
    <>
      <PageHeading
        title="Audience"
        actions={
          <AddButton onClick={() => setShowNew(true)}>New audience</AddButton>
        }
      />
      {list.error && <LoadError error={list.error} retry={list.refresh} />}
      {list.loading && !current && <Pending label="Loading audiences…" />}
      {current && (
        <div className="toolbar audience-picker">
          <Select
            label="Selected audience"
            value={current.id}
            onChange={(choice) =>
              navigate('/studio/audience?list=' + localPath(choice))
            }
          >
            {list.data?.map((item) => (
              <Option value={item.id} key={item.id}>
                {item.name}
              </Option>
            ))}
          </Select>
        </div>
      )}
      {current ? (
        <AudienceDetail
          key={current.id}
          list={current}
          refreshList={list.refresh}
        />
      ) : (
        list.data &&
        !list.loading &&
        !list.error && (
          <Empty
            title="No audiences yet"
            description="Choose “New audience” to start collecting readers."
          />
        )
      )}
      {showNew && (
        <CreateAudience
          onClose={() => setShowNew(false)}
          onSaved={(id) => {
            navigate('/studio/audience?list=' + localPath(id));
          }}
        />
      )}
    </>
  );
}

function CreateAudience({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const action = useAction();
  const { request } = useWorkspaceApi();
  const [name, setName] = useState('');
  return (
    <Modal title="New audience" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const result = await request<Audience>('/api/audiences', 'POST', {
              name,
            });
            onSaved(result.id);
            onClose();
          });
        }}
      >
        <Field label="Audience name">
          <input
            value={name}
            required
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Feedback error={action.error} />
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <AddButton type="submit" disabled={action.busy}>
            Create audience
          </AddButton>
        </div>
      </form>
    </Modal>
  );
}

function AudienceDetail({
  list,
  refreshList,
}: {
  list: List;
  refreshList: () => void;
}) {
  const { apiPage, apiUrl, request } = useWorkspaceApi();
  const [screen, setScreen] = useState('people');
  const [query, setQuery] = useState('');
  const searchField = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [add, setAdd] = useState(false);
  const [csv, setCsv] = useState(false);
  const [remove, setRemove] = useState<Contact>();
  const [selected, setSelected] = useState<Contact>();
  const action = useAction();
  const route = audiencePath(list.id);
  const size = 20;
  const filter = new URLSearchParams({ q: query, status }).toString();
  const path =
    route + '/members?' + filter + '&page=' + page + '&limit=' + size;
  const members = useData(
    async () => ({ ...(await apiPage<Contact>(path)), filter, page }),
    path,
  );
  const refresh = () => {
    members.refresh();
    refreshList();
  };
  const currentFilter =
    members.data?.filter === filter ? members.data : undefined;
  const currentPage = currentFilter?.page === page ? currentFilter : undefined;
  const count = currentFilter?.total ?? 0;
  const safePage = Math.min(page, Math.max(1, Math.ceil(count / size)));
  useEffect(() => {
    if (currentPage && page !== safePage) setPage(safePage);
  }, [currentPage, page, safePage]);
  const remind = (memberId?: string) =>
    void action.run(async () => {
      const result = await request<{
        sent: number;
        queued?: number;
        failed?: number;
      }>(route + '/remind', 'POST', memberId ? { memberId } : {});
      refresh();
      const outcomes = [
        result.sent + ' sent',
        result.queued ? result.queued + ' queued' : '',
        result.failed ? result.failed + ' failed' : '',
      ].filter(Boolean);
      action.setNote('Confirmation emails · ' + outcomes.join(' · '));
    });
  return (
    <>
      <Stats
        values={[
          { label: 'Confirmed', value: list.subscribed },
          { label: 'Pending', value: list.pending ?? '—' },
          { label: 'First confirmation due', value: list.firstDue ?? '—' },
          { label: 'Reminder due', value: list.reminderDue ?? '—' },
        ]}
      />
      <div className="toolbar">
        <nav className="tabs" aria-label="Audience tools">
          {[
            ['people', 'Members'],
            ['signup', 'Signup forms'],
            ['inactivity', 'Inactivity'],
          ].map(([id, name]) => (
            <button
              type="button"
              key={id}
              aria-pressed={screen === id}
              onClick={() => setScreen(id)}
            >
              {name}
            </button>
          ))}
        </nav>
      </div>
      {screen === 'people' && (
        <>
          <div className="toolbar audience-actions">
            <div className="row-actions">
              <AddButton onClick={() => setAdd(true)}>Add member</AddButton>
              <Button onClick={() => setCsv(true)}>
                <Upload size={16} aria-hidden="true" />
                Import CSV
              </Button>

              <a
                href={apiUrl(route + '/export')}
                download
                className="button button--secondary"
              >
                <Download size={16} aria-hidden="true" />
                Export CSV
              </a>
            </div>
            <Button onClick={() => remind()} disabled={action.busy}>
              <MailCheck size={17} aria-hidden="true" />
              Send due confirmations
            </Button>
          </div>
          <Feedback error={action.error} note={action.note} />
          <div className="toolbar search-toolbar">
            <SearchInput
              value={query}
              aria-label="Search members"
              inputRef={searchField}
              placeholder="Search by name or email"
              onValueChange={(text) => {
                setQuery(text);
                setPage(1);
              }}
            />
            <Select
              value={status}
              aria-label="Filter member status"
              onChange={(choice) => {
                setStatus(choice);
                setPage(1);
              }}
            >
              <Option value="">All statuses</Option>
              {Object.entries(memberNames).map(([key, label]) => (
                <Option key={key} value={key}>
                  {label}
                </Option>
              ))}
            </Select>
          </div>
          {members.error && (
            <LoadError error={members.error} retry={members.refresh} />
          )}
          {members.loading && !currentPage?.items.length && (
            <Pending label="Loading members…" />
          )}
          {!!currentPage?.items.length && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Reader</th>
                    <th>Status</th>
                    <th>Consent source</th>
                    <th>Added</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {currentPage.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <button
                          type="button"
                          className="link-button table-link"
                          onClick={() => setSelected(row)}
                        >
                          {row.email}
                        </button>
                        {(row.firstName || row.lastName) && (
                          <small className="block-text">
                            {[row.firstName, row.lastName]
                              .filter(Boolean)
                              .join(' ')}
                          </small>
                        )}
                      </td>
                      <td>
                        <Chip state={row.status}>
                          {memberNames[row.status]}
                        </Chip>
                        {row.confirmationError ? (
                          <small className="block-text">
                            {row.confirmationError}
                          </small>
                        ) : (
                          row.confirmationDue && (
                            <small className="block-text">
                              {row.confirmationDue === 'first'
                                ? 'First notice due'
                                : 'Reminder due'}
                            </small>
                          )
                        )}
                      </td>
                      <td>{row.source || '—'}</td>
                      <td>{dateLabel(row.createdAt)}</td>
                      <td>
                        <div className="row-actions">
                          {row.status === 'pending' && (
                            <IconButton
                              label={'Send confirmation to ' + row.email}
                              disabled={
                                action.busy || row.confirmationDue === null
                              }
                              onClick={() => remind(row.id)}
                            >
                              <MailCheck size={17} />
                            </IconButton>
                          )}
                          <IconButton
                            label={'Remove ' + row.email}
                            onClick={() => setRemove(row)}
                          >
                            <Trash2 size={17} />
                          </IconButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!!count && (
            <Pager page={safePage} total={count} size={size} onPage={setPage} />
          )}
          {!count &&
            currentPage &&
            !members.loading &&
            !members.error &&
            (list.total > 0 && (query || status) ? (
              <NoMatches
                title="No matching members"
                onClear={() => {
                  setQuery('');
                  setStatus('');
                  setPage(1);
                  searchField.current?.focus();
                }}
              />
            ) : (
              <Empty
                title="No members in this audience"
                description="Add a member or share this audience’s signup form."
              />
            ))}
        </>
      )}
      {screen === 'signup' && <SignupForms list={list} />}
      {screen === 'inactivity' && <InactivityPanel id={list.id} />}
      {add && (
        <AddMember
          route={route}
          onClose={() => setAdd(false)}
          onSaved={refresh}
        />
      )}
      {csv && (
        <CsvImport
          route={route}
          onClose={() => setCsv(false)}
          onImported={refresh}
        />
      )}
      {remove && (
        <Confirm
          title="Remove this membership?"
          action="Remove member"
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            await request(route + '/members/' + localPath(remove.id), 'DELETE');
            refresh();
          }}
        >
          <p>
            {remove.email} will be removed from {list.name}. Existing withdrawal
            and suppression records will be retained.
          </p>
        </Confirm>
      )}
      {selected && (
        <Modal title={selected.email} onClose={() => setSelected(undefined)}>
          <dl className="message-meta">
            <div>
              <dt>Status</dt>
              <dd>{memberNames[selected.status]}</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>{selected.source || '—'}</dd>
            </div>
            <div>
              <dt>Consent recorded</dt>
              <dd>{dateLabel(selected.consentAt, true)}</dd>
            </div>
            <div>
              <dt>Withdrawal recorded</dt>
              <dd>
                {dateLabel(selected.withdrawnAt || selected.optedOutAt, true)}
              </dd>
            </div>
            <div>
              <dt>Confirmations sent</dt>
              <dd>{selected.confirmationCount}</dd>
            </div>
            <div>
              <dt>Evidence</dt>
              <dd>{selected.evidence || '—'}</dd>
            </div>
          </dl>
        </Modal>
      )}
    </>
  );
}

function AddMember({
  route,
  onClose,
  onSaved,
}: {
  route: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const action = useAction();
  const { request } = useWorkspaceApi();
  const [contact, setContact] = useState({
    email: '',
    firstName: '',
    lastName: '',
  });
  return (
    <Modal title="Add a pending member" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            await request(route + '/members', 'POST', contact);
            onSaved();
            onClose();
          });
        }}
      >
        <p>
          A new contact stays pending until they confirm. Send a confirmation
          separately from the member list.
        </p>
        <Field label="Email">
          <input
            type="email"
            required
            value={contact.email}
            onChange={(event) =>
              setContact({ ...contact, email: event.target.value })
            }
          />
        </Field>
        <div className="form-grid">
          <Field label="First name">
            <input
              value={contact.firstName}
              onChange={(event) =>
                setContact({ ...contact, firstName: event.target.value })
              }
            />
          </Field>
          <Field label="Last name">
            <input
              value={contact.lastName}
              onChange={(event) =>
                setContact({ ...contact, lastName: event.target.value })
              }
            />
          </Field>
        </div>
        <Feedback error={action.error} />
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <AddButton type="submit" disabled={action.busy}>
            Add pending member
          </AddButton>
        </div>
      </form>
    </Modal>
  );
}

function SignupForms({ list }: { list: Audience }) {
  const { id } = useWorkspace();
  const action = useAction();
  const form =
    window.location.origin +
    workspacePublicPath(id, '/signup?audienceId=' + localPath(list.id));
  const snippet =
    '<script async src="' +
    window.location.origin +
    workspacePublicPath(id, '/widget.js') +
    '" data-audience="' +
    localPath(list.id) +
    '"></script>';
  const copy = (value: string, label: string) =>
    void action.run(
      () => navigator.clipboard.writeText(value),
      label + ' copied.',
    );
  return (
    <div className="two-up">
      <section className="panel stack">
        <h2>Public signup form</h2>
        <p>
          Share the branded form for {list.name}. New readers receive a
          confirmation email.
        </p>
        <Field label="Signup URL">
          <input
            value={form}
            readOnly
            onFocus={(event) => event.target.select()}
          />
        </Field>
        <div className="row-actions">
          <a
            href={form}
            target="_blank"
            rel="noreferrer"
            className="button button--primary"
          >
            Open signup form <ArrowUpRight size={16} aria-hidden="true" />
          </a>
          <Button onClick={() => copy(form, 'Signup URL')}>
            <Clipboard size={16} aria-hidden="true" />
            Copy URL
          </Button>
        </div>
        <Feedback error={action.error} note={action.note} />
      </section>
      <section className="panel stack">
        <h2>Embeddable widget</h2>
        <p>Place this script where the signup form should appear.</p>
        <Field label="Widget code">
          <textarea
            className="code-input"
            value={snippet}
            rows={4}
            readOnly
            onFocus={(event) => event.target.select()}
          />
        </Field>
        <div>
          <Button onClick={() => copy(snippet, 'Widget code')}>
            <Clipboard size={16} aria-hidden="true" />
            Copy widget code
          </Button>
        </div>
      </section>
    </div>
  );
}

function InactivityPanel({ id }: { id: string }) {
  const { api, request } = useWorkspaceApi();
  const navigate = useWorkspaceNavigate();
  const [days, setDays] = useState('90');
  const [window, setWindow] = useState(90);
  const address = audiencePath(id) + '/inactivity';
  const check = useData(
    () => api<Inactivity>(address + '?days=' + window),
    String(window),
  );
  const action = useAction();
  return (
    <section className="panel stack">
      <div className="section-heading">
        <div>
          <h2>Inactive readers</h2>
          <p>
            Review readers with at least five delivered issues and no recent
            tracked engagement.
          </p>
        </div>
      </div>
      <form
        className="toolbar search-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          if (window === Number(days)) check.refresh();
          else setWindow(Number(days));
        }}
      >
        <Field label="Inactivity window in days">
          <NumberInput
            label="Inactivity window in days"

            min={30}
            max={365}
            required
            value={days}
            onValueChange={setDays}
          />
        </Field>
        <Button type="submit" disabled={check.loading}>
          Review eligibility
        </Button>
      </form>
      {check.error && <LoadError error={check.error} retry={check.refresh} />}
      {check.loading && <Pending label="Checking inactivity…" />}
      {check.data && (
        <>
          <Stats
            values={[
              { label: 'Eligible', value: check.data.eligible },
              { label: 'Awaiting response', value: check.data.waiting },
              { label: 'Removed', value: check.data.removed },
              {
                label: 'Earliest removal',
                value: dateLabel(check.data.earliest),
              },
            ]}
          />
          {check.data.reason && <Feedback note={check.data.reason} />}
          <div className="row-actions">
            <AddButton
              disabled={
                !check.data.ready ||
                check.data.eligible < 1 ||
                check.loading ||
                action.busy
              }
              onClick={() =>
                void action.run(async () => {
                  const issue = await request<Issue>(address, 'POST', {
                    days: window,
                  });
                  navigate(issuePath(issue.id));
                })
              }
            >
              Create re-engagement draft
            </AddButton>
            <Link href="/studio/settings" className="text-link">
              Tracking settings <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </div>
          <Feedback error={action.error} />
        </>
      )}
    </section>
  );
}
