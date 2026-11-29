import { useState } from 'react';
import {
  ArrowUpRight,
  Clock3,
  FlaskConical,
  Inbox,
  RefreshCw,
} from 'lucide-react';
import { api, dateLabel, request } from './api';
import {
  Button,
  Chip,
  Empty,
  Feedback,
  Field,
  LoadError,
  Modal,
  PageHeading,
  Pending,
  Stats,
  useAction,
  useData,
} from './ui';

interface MailboxItem {
  id: string;
  kind: string;
  recipient: string;
  subject: string;
  html: string;
  headers: Record<string, string> | string;
  createdAt: string;
  deliveryId?: string | null;
  key?: string;
  providerId?: string;
  from?: string;
  result?: string;
}
interface Job {
  id: string;
  kind: string;
  status: string;
  dueAt: string;
  detail?: string;
}
interface LabResponse {
  now: string;
  mailbox: MailboxItem[];
  jobs: Job[];
}

export function Lab({ search }: { search: string }) {
  const lab = useData(() => api<LabResponse>('/api/lab'));
  const action = useAction();
  const [tab, setTab] = useState(
    new URLSearchParams(search).get('tab') || 'mailbox',
  );
  const [open, setOpen] = useState<MailboxItem>();
  const [minutes, setMinutes] = useState('0');
  const [limit, setLimit] = useState('100');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [mode, setMode] = useState('reject-once');
  const [faultEmail, setFaultEmail] = useState('');
  const [deliveryId, setDeliveryId] = useState('');
  const [eventId, setEventId] = useState('');
  const [eventType, setEventType] = useState('delivered');
  const [at, setAt] = useState('');
  function tick(advance: number, jobId?: string) {
    void action.run(
      async () => {
        const result = await request<Partial<LabResponse>>(
          '/api/lab/tick',
          'POST',
          { minutes: advance, limit: Number(limit), jobId },
        );
        if (result.now && result.mailbox && result.jobs)
          lab.setData(result as LabResponse);
        lab.refresh();
      },
      jobId
        ? 'Job replay requested.'
        : 'Due work ran. The mailbox and job list have been refreshed.',
    );
  }
  const mailbox = (lab.data?.mailbox ?? []).filter(
    (mail) =>
      (kind === 'all' || kind === mail.kind) &&
      (mail.recipient + ' ' + mail.subject)
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <>
      <PageHeading
        title="Delivery lab"
        actions={
          <Button onClick={lab.refresh} disabled={lab.loading}>
            <RefreshCw size={16} aria-hidden="true" />
            Refresh lab
          </Button>
        }
      />
      {lab.error && <LoadError error={lab.error} retry={lab.refresh} />}
      {lab.loading && !lab.data && (
        <Pending label="Loading the delivery lab…" />
      )}
      {lab.data && (
        <div className="lab-overview">
          <Stats
            values={[
              { label: 'Pilot time', value: dateLabel(lab.data.now, true) },
              { label: 'Captured messages', value: lab.data.mailbox.length },
              { label: 'Recorded jobs', value: lab.data.jobs.length },
            ]}
          />
          <Button
            variant="primary"
            onClick={() => tick(0)}
            disabled={action.busy}
          >
            <Clock3 size={16} aria-hidden="true" />
            Run due work
          </Button>
        </div>
      )}
      <div className="toolbar">
        <nav className="tabs" aria-label="Delivery lab tools">
          {[
            ['mailbox', 'Mailbox'],
            ['clock', 'Clock & jobs'],
            ['events', 'Tracking events'],
            ['faults', 'Provider faults'],
          ].map(([id, name]) => (
            <button
              type="button"
              key={id}
              aria-pressed={tab === id}
              onClick={() => {
                setTab(id);
                action.setError('');
                action.setNote('');
              }}
            >
              {name}
            </button>
          ))}
        </nav>
      </div>
      <Feedback error={action.error} note={action.note} />
      {tab === 'mailbox' && (
        <>
          <div className="toolbar">
            <h2>
              <Inbox size={19} aria-hidden="true" /> Captured mail
            </h2>
            <div className="row-actions">
              <select
                aria-label="Filter message type"
                value={kind}
                onChange={(event) => setKind(event.target.value)}
              >
                <option value="all">All types</option>
                {Array.from(
                  new Set(lab.data?.mailbox.map((mail) => mail.kind)),
                ).map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
              <input
                aria-label="Search mailbox"
                type="search"
                placeholder="Search mailbox"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          </div>
          {mailbox.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Recipient</th>
                    <th>Type</th>
                    <th>Captured</th>
                  </tr>
                </thead>
                <tbody>
                  {mailbox.map((mail) => (
                    <tr key={mail.id}>
                      <td>
                        <button
                          className="table-link link-button"
                          type="button"
                          onClick={() => setOpen(mail)}
                        >
                          {mail.subject || '(no subject)'}
                        </button>
                      </td>
                      <td>{mail.recipient}</td>
                      <td>
                        <Chip state={mail.kind} />
                      </td>
                      <td>{dateLabel(mail.createdAt, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            lab.data && (
              <Empty
                title={
                  lab.data.mailbox.length
                    ? 'No matching messages'
                    : 'The simulated mailbox is empty'
                }
                description={
                  lab.data.mailbox.length
                    ? 'Change the message type or search.'
                    : 'Send a test, request a signup confirmation, or run queued work to capture a message here.'
                }
              />
            )
          )}
        </>
      )}
      {tab === 'clock' && (
        <>
          <section className="panel stack">
            <h2>Advance the pilot clock</h2>
            <p className="muted">
              Advancing time also runs due jobs. Run a specific job again to
              inspect replay behavior without moving the clock.
            </p>
            <form
              className="stack"
              onSubmit={(event) => {
                event.preventDefault();
                tick(Number(minutes));
              }}
            >
              <div className="form-grid">
                <Field label="Advance minutes">
                  <input
                    type="number"
                    required
                    min={0}
                    value={minutes}
                    onChange={(event) => setMinutes(event.target.value)}
                  />
                </Field>
                <Field label="Maximum work items">
                  <input
                    type="number"
                    required
                    min={1}
                    max={500}
                    value={limit}
                    onChange={(event) => setLimit(event.target.value)}
                  />
                </Field>
              </div>
              <div className="row-actions">
                <Button variant="primary" type="submit" disabled={action.busy}>
                  Advance and run
                </Button>
                {[60, 1440, 4320, 5760, 14400].map((value) => (
                  <Button
                    key={value}
                    disabled={action.busy}
                    onClick={() => tick(value)}
                  >
                    +
                    {value === 60
                      ? '1 hour'
                      : value / 1440 + (value === 1440 ? ' day' : ' days')}
                  </Button>
                ))}
              </div>
            </form>
          </section>
          <div className="section-heading">
            <h2>Job history</h2>
          </div>
          {lab.data?.jobs.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Status</th>
                    <th>Due</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lab.data.jobs.map((job) => (
                    <tr key={job.id}>
                      <td>
                        <strong>{job.kind}</strong>
                        <small className="block-text">{job.id}</small>
                      </td>
                      <td>
                        <Chip state={job.status} />
                        {job.detail && (
                          <small className="block-text">{job.detail}</small>
                        )}
                      </td>
                      <td>{dateLabel(job.dueAt, true)}</td>
                      <td>
                        <Button
                          disabled={action.busy}
                          onClick={() => tick(0, job.id)}
                        >
                          Replay job
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No delivery jobs recorded" />
          )}
        </>
      )}
      {tab === 'events' && (
        <section className="panel stack">
          <h2>Record a provider event</h2>
          <p className="muted">
            Select a captured delivery or enter its delivery ID. Reuse an event
            ID to exercise duplicate handling.
          </p>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void action.run(async () => {
                await request('/api/lab/event', 'POST', {
                  eventId: eventId || crypto.randomUUID(),
                  deliveryId,
                  type: eventType,
                  at: at ? new Date(at).toISOString() : undefined,
                });
                lab.refresh();
              }, 'Event processed. Refresh the associated issue results for updated totals.');
            }}
          >
            <div className="form-grid">
              <Field label="Delivery ID">
                <input
                  required
                  list="delivery-ids"
                  value={deliveryId}
                  onChange={(event) => setDeliveryId(event.target.value)}
                />
                <datalist id="delivery-ids">
                  {lab.data?.mailbox
                    .filter((mail) => mail.deliveryId)
                    .map((mail) => (
                      <option value={mail.deliveryId!} key={mail.id}>
                        {mail.recipient} · {mail.subject}
                      </option>
                    ))}
                </datalist>
              </Field>
              <Field label="Event type">
                <select
                  value={eventType}
                  onChange={(event) => setEventType(event.target.value)}
                >
                  <option value="delivered">Delivered</option>
                  <option value="open">Open</option>
                  <option value="click">Click</option>
                  <option value="soft-bounce">Temporary bounce</option>
                  <option value="hard-bounce">Permanent bounce</option>
                  <option value="complaint">Complaint</option>
                </select>
              </Field>
              <Field label="Event ID" hint="Blank creates a new ID.">
                <input
                  value={eventId}
                  onChange={(event) => setEventId(event.target.value)}
                />
              </Field>
              <Field
                label="Occurred at"
                hint="Blank uses the current pilot time."
              >
                <input
                  type="datetime-local"
                  value={at}
                  onChange={(event) => setAt(event.target.value)}
                />
              </Field>
            </div>
            <div>
              <Button variant="primary" type="submit" disabled={action.busy}>
                Submit event
              </Button>
            </div>
          </form>
        </section>
      )}
      {tab === 'faults' && (
        <section className="panel stack">
          <h2>
            <FlaskConical size={18} aria-hidden="true" /> Simulate a provider
            fault
          </h2>
          <p className="muted">
            Configure a recipient outcome before processing work. Clear it to
            restore ordinary simulated delivery.
          </p>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void action.run(
                () =>
                  request('/api/lab/fault', 'POST', {
                    email: faultEmail,
                    mode,
                  }),
                mode === 'none'
                  ? 'Provider fault cleared.'
                  : 'Provider fault configured.',
              );
            }}
          >
            <div className="form-grid">
              <Field
                label="Recipient email"
                hint="Use the literal address of a synthetic recipient."
              >
                <input
                  type="email"
                  required
                  value={faultEmail}
                  onChange={(event) => setFaultEmail(event.target.value)}
                />
              </Field>
              <Field label="Fault mode">
                <select
                  value={mode}
                  onChange={(event) => setMode(event.target.value)}
                >
                  <option value="reject-once">Reject once</option>
                  <option value="reject">Reject every attempt</option>
                  <option value="timeout-after-accept">
                    Accept, then lose the response
                  </option>
                  <option value="throttle-once">Throttle once</option>
                  <option value="account">Account unavailable</option>
                  <option value="none">No fault</option>
                </select>
              </Field>
            </div>
            <div>
              <Button variant="primary" type="submit" disabled={action.busy}>
                {mode === 'none' ? 'Clear fault' : 'Set provider fault'}
              </Button>
            </div>
          </form>
        </section>
      )}
      {open && (
        <Message
          item={open}
          onClose={() => setOpen(undefined)}
          onEvent={(id) => {
            setDeliveryId(id);
            setOpen(undefined);
            setTab('events');
          }}
        />
      )}
    </>
  );
}

function Message({
  item,
  onClose,
  onEvent,
}: {
  item: MailboxItem;
  onClose: () => void;
  onEvent: (id: string) => void;
}) {
  const [showSource, setShowSource] = useState(false);
  let headers: Record<string, string> = {};
  try {
    headers =
      typeof item.headers === 'string'
        ? JSON.parse(item.headers)
        : item.headers || {};
  } catch {
    /* Display the message even if headers were unavailable. */
  }
  const links = Array.from(
    new DOMParser()
      .parseFromString(item.html, 'text/html')
      .querySelectorAll('a[href]'),
  ).flatMap((element) => {
    try {
      const url = new URL(
        element.getAttribute('href') ?? '',
        window.location.origin,
      );
      if (!['https:', 'http:'].includes(url.protocol)) return [];
      return [
        { url: url.href, label: element.textContent?.trim() || url.pathname },
      ];
    } catch {
      return [];
    }
  });
  const uniqueLinks = Array.from(
    new Map(links.map((link) => [link.url, link])).values(),
  );
  return (
    <Modal title={item.subject || 'Captured email'} onClose={onClose} wide>
      <div className="stack">
        <dl className="message-meta">
          <div>
            <dt>To</dt>
            <dd>{item.recipient}</dd>
          </div>
          <div>
            <dt>Type</dt>
            <dd>{item.kind}</dd>
          </div>
          <div>
            <dt>Captured</dt>
            <dd>{dateLabel(item.createdAt, true)}</dd>
          </div>
          <div>
            <dt>Result</dt>
            <dd>{item.result || 'Accepted'}</dd>
          </div>
          {(item.from || headers.From || headers.from) && (
            <div>
              <dt>From</dt>
              <dd>{item.from || headers.From || headers.from}</dd>
            </div>
          )}
          {item.deliveryId && (
            <div>
              <dt>Delivery ID</dt>
              <dd>{item.deliveryId}</dd>
            </div>
          )}
          {item.providerId && (
            <div>
              <dt>Provider receipt</dt>
              <dd>{item.providerId}</dd>
            </div>
          )}
          {item.key && (
            <div>
              <dt>Key</dt>
              <dd>{item.key}</dd>
            </div>
          )}
        </dl>
        <details className="disclosure">
          <summary>Message headers</summary>
          <pre>{JSON.stringify(headers, null, 2)}</pre>
        </details>
        {!!uniqueLinks.length && (
          <div className="row-actions">
            {uniqueLinks.map((link) => (
              <a
                href={link.url}
                key={link.url}
                target="_blank"
                rel="noreferrer"
                className="text-link"
              >
                {link.label} <ArrowUpRight size={15} aria-hidden="true" />
              </a>
            ))}
          </div>
        )}
        <div className="row-actions">
          <Button onClick={() => setShowSource(!showSource)}>
            {showSource ? 'View rendered message' : 'View HTML source'}
          </Button>
          {item.deliveryId && (
            <Button onClick={() => onEvent(item.deliveryId!)}>
              Record tracking event
            </Button>
          )}
        </div>
        {showSource ? (
          <pre className="code-input">{item.html}</pre>
        ) : (
          <div className="preview-stage">
            <iframe
              className="email-frame"
              title="Captured message body"
              srcDoc={item.html}
              sandbox=""
            />
          </div>
        )}
      </div>
    </Modal>
  );
}
