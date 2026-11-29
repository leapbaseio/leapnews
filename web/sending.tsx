import { useState } from 'react';
import { ArrowLeft, ArrowRight, Clock3, FlaskConical, Send } from 'lucide-react';
import type { Audience, Issue } from '../shared/model';
import { api, dateLabel, getIssue, getSettings, localDateTime, localPath, request } from './api';
import { issuePath, usePageTitle } from './publication';
import { Button, Chip, Empty, Feedback, Field, Link, LoadError, Modal, PageHeading, Pending, Stats, useAction, useData } from './ui';

type AudienceCounts = Audience & { pending?: number };
interface Preflight {
  checks: { label: string; status: string; detail: string }[];
  eligible: number;
  pending?: number;
}

function checkState(status: string) {
  if (['ok', 'pass', 'passed', 'ready', 'verified'].includes(status)) return 'ready';
  if (['warning', 'warn'].includes(status)) return 'warning';
  if (['info', 'off'].includes(status)) return status;
  return 'blocked';
}

export function SendDialog({ issue, flush, onClose, onUpdated }: { issue: Issue; flush: () => Promise<Issue>; onClose: () => void; onUpdated: (value: Issue) => void }) {
  const settings = useData(getSettings);
  const audiences = useData(() => api<AudienceCounts[]>('/api/audiences'));
  const live = settings.data?.mailMode === 'resend';
  const clock = useData(() => api<{ now: string }>('/api/clock').catch(() => ({ now: '' })));
  const action = useAction();
  const [mode, setMode] = useState<'test' | 'broadcast' | 'schedule'>(issue.status === 'scheduled' ? 'schedule' : 'test');
  const [email, setEmail] = useState('');
  const [audience, setAudience] = useState(issue.audienceId ?? '');
  const [sender, setSender] = useState('');
  const [at, setAt] = useState<string>();
  const [changed, setChanged] = useState(false);
  const selectedAudience = audience || settings.data?.defaultAudienceId || audiences.data?.[0]?.id || '';
  const possibleSenders = [{ name: settings.data?.senderName ?? '', email: settings.data?.senderEmail ?? '' }, ...(settings.data?.senders ?? [])]
    .filter((person, index, list) => person.email && list.findIndex((item) => item.email === person.email) === index);
  const from = sender || possibleSenders[0]?.email || '';
  const route = '/api/issues/' + localPath(issue.id);
  const preflight = useData(async () => {
    await flush();
    const query = new URLSearchParams({ audienceId: selectedAudience, from });
    return api<Preflight>(route + '/preflight?' + query);
  }, selectedAudience + ':' + from);
  const counts = audiences.data?.find((item) => item.id === selectedAudience);
  const sendAt = at ?? (localDateTime(issue.scheduledAt) || (clock.data?.now ? localDateTime(new Date(new Date(clock.data.now).getTime() + 3600000).toISOString()) : ''));
  const locked = !!issue.flowId || !!issue.inactivityDays;
  const isScheduled = issue.status === 'scheduled';
  const busy = action.busy || settings.loading || audiences.loading;
  const report = issuePath(issue.id) + '/report';

  function submit(event: React.FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      await flush();
      if (mode === 'test') {
        await request(route + '/test', 'POST', { email, from });
        action.setNote('Test sent to ' + email + '.');
      } else if (mode === 'broadcast') {
        await request(route + '/send', 'POST', { audienceId: selectedAudience, from });
        onUpdated(await getIssue(issue.id));
        setChanged(true);
        action.setNote(live ? 'Broadcast queued for Resend.' : 'Broadcast queued. Run due work in the delivery lab to hand it off.');
      } else {
        const instant = new Date(sendAt);
        if (!sendAt || !Number.isFinite(instant.getTime())) throw new Error('Select a valid local date and time.');
        await request(route + '/schedule', 'POST', { audienceId: selectedAudience, from, at: instant.toISOString() });
        onUpdated(await getIssue(issue.id));
        setChanged(true);
        action.setNote('Scheduled for ' + dateLabel(instant.toISOString(), true) + '.');
      }
    });
  }

  return <Modal title={issue.flowId ? 'Send a test email' : 'Review & send'} onClose={onClose} wide>
    <form className="stack delivery-form" onSubmit={submit}>
      <p className="delivery-subject">{issue.subject}</p>
      {!issue.flowId && <div className="segmented" aria-label="Delivery mode">
        <Button variant="quiet" aria-pressed={mode === 'test'} onClick={() => setMode('test')}>Send test</Button>
        <Button variant="quiet" aria-pressed={mode === 'broadcast'} onClick={() => setMode('broadcast')}>Send now</Button>
        <Button variant="quiet" aria-pressed={mode === 'schedule'} onClick={() => setMode('schedule')}>{isScheduled ? 'Reschedule' : 'Schedule'}</Button>
      </div>}
      {settings.error && <LoadError error={settings.error} retry={settings.refresh} />}
      {audiences.error && <LoadError error={audiences.error} retry={audiences.refresh} />}
      <div className="form-grid">
        <Field label="Sender"><select value={from} onChange={(event) => setSender(event.target.value)} disabled={busy || !possibleSenders.length}>
          {!possibleSenders.length && <option value="">No sender configured</option>}
          {possibleSenders.map((person) => <option value={person.email} key={person.email}>{person.name ? person.name + ' <' + person.email + '>' : person.email}</option>)}
        </select></Field>
        {(!issue.flowId || counts) && <Field label="Audience"><select value={selectedAudience} disabled={locked || busy || !audiences.data?.length} onChange={(event) => setAudience(event.target.value)}>
          {!audiences.data?.length && <option value="">No audience available</option>}
          {audiences.data?.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select></Field>}
      </div>
      {!issue.flowId && <Stats values={[{ label: 'Confirmed', value: counts?.subscribed ?? '—' }, { label: 'Pending', value: counts?.pending ?? preflight.data?.pending ?? '—' }, { label: 'Eligible to send', value: preflight.data?.eligible ?? '—' }]} />}
      <section className="preflight stack" aria-label="Preflight checks">
        <div className="section-heading"><h3>Preflight checks</h3><Button variant="quiet" onClick={preflight.refresh} disabled={preflight.loading}>Refresh checks</Button></div>
        {preflight.error && <LoadError error={preflight.error} retry={preflight.refresh} />}
        {preflight.loading && !preflight.data && <Pending label="Checking the draft and sender…" />}
        {!!preflight.data?.checks.length && <ul>{preflight.data.checks.map((check, index) => <li key={check.label + index}>
          <div><strong>{check.label}</strong><small>{check.detail}</small></div><Chip state={checkState(check.status)}>{check.status}</Chip>
        </li>)}</ul>}
      </section>
      {mode === 'test' && <Field label="Send test to" hint="This address receives an isolated copy with sample reader details when needed."><input type="email" required value={email} placeholder="reader@example.test" onChange={(event) => setEmail(event.target.value)} /></Field>}
      {mode === 'broadcast' && <p className="muted">Sending now queues this revision and the currently eligible readers. {live ? 'The scheduler processes the queue automatically.' : 'Run due work in the delivery lab to process the queue.'}</p>}
      {mode === 'schedule' && <Field label="Local send time" hint={'Time zone: ' + Intl.DateTimeFormat().resolvedOptions().timeZone + '. Readers are selected when the issue starts.'}><input type="datetime-local" required value={sendAt} onChange={(event) => setAt(event.target.value)} /></Field>}
      <Feedback error={action.error} note={action.note} />
      {changed || mode === 'test' && action.note ? <div className="row-actions">{!live && <Link className="text-link" href="/studio/lab"><FlaskConical size={16} aria-hidden="true" />Open delivery lab</Link>}{changed && issue.status === 'sending' && <Link className="text-link" href={report}>Delivery results <ArrowRight size={15} aria-hidden="true" /></Link>}</div> : null}
      <div className="actions">
        {isScheduled && <Button variant="quiet" disabled={action.busy} onClick={() => void action.run(async () => {
          await flush();
          await request(route + '/unschedule', 'POST');
          onUpdated(await getIssue(issue.id));
          setMode('schedule');
        }, 'Schedule cancelled. The issue is a draft again.')}>Cancel schedule</Button>}
        <Button onClick={onClose}>{action.note ? 'Done' : 'Close'}</Button>
        <Button variant="primary" type="submit" disabled={busy || !from || (mode !== 'test' && (issue.status === 'sending' || issue.status === 'sent' || !selectedAudience || (mode === 'broadcast' && preflight.data?.eligible === 0)))}>
          {mode === 'schedule' ? <Clock3 size={16} aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}{action.busy ? 'Working…' : mode === 'test' ? 'Send test email' : mode === 'schedule' ? isScheduled ? 'Save new schedule' : 'Schedule issue' : 'Queue broadcast'}
        </Button>
      </div>
    </form>
  </Modal>;
}

interface ReportResponse {
  counts: Record<string, number>;
  recipients: { id: string; email: string; status: string; attempts: number; detail?: string; providerId?: string; deliveredAt?: string; openedAt?: string; clickedAt?: string; softBouncedAt?: string; hardBouncedAt?: string; complainedAt?: string }[];
  detail?: string;
  failureReason?: string;
  tracking?: boolean;
}

export function Report({ id }: { id: string }) {
  const issue = useData(() => getIssue(id), id);
  const report = useData(() => api<ReportResponse>('/api/issues/' + localPath(id) + '/report'), id);
  const settings = useData(getSettings);
  const action = useAction();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  usePageTitle('Delivery results');
  const counts = report.data?.counts;
  const values = [
    ['total', 'Recipients'], ['queued', 'Pending'], ['accepted', 'Accepted'], ['delivered', 'Delivered'], ['skipped', 'Skipped'],
    ['failed', 'Failed'], ['uncertain', 'Uncertain'], ['opened', 'Unique opens'], ['clicked', 'Unique clicks'], ['bounced', 'Bounces'], ['complained', 'Complaints'],
  ];
  const refresh = () => { report.refresh(); issue.refresh(); };
  const recipients = (report.data?.recipients ?? []).filter((entry) => (filter === 'all' || entry.status === filter) && entry.email.toLowerCase().includes(query.toLowerCase()));
  return <>
    <Link className="text-link back-link" href={issuePath(id)}><ArrowLeft size={16} aria-hidden="true" />Back to issue</Link>
    <PageHeading eyebrow="Delivery results" title={issue.data?.subject || 'Issue results'} actions={<div className="row-actions">
      {issue.data && <Chip state={issue.data.status} />}<Button onClick={refresh}>Refresh results</Button>
      {settings.data?.mailMode !== 'resend' && <Link href="/studio/lab" className="button button--secondary"><FlaskConical size={16} aria-hidden="true" />Delivery lab</Link>}
    </div>} />
    {issue.error && <LoadError error={issue.error} retry={issue.refresh} />}
    {report.error && <LoadError error={report.error} retry={report.refresh} />}
    {report.loading && !report.data && <Pending label="Loading delivery results…" />}
    {report.data && <>
      <Stats values={values.map(([key, label]) => ({ label, value: counts?.[key] ?? (key === 'queued' ? counts?.pending : 0) ?? 0 }))} />
      <section className="panel stack">
        <p>{report.data.tracking === false || (report.data.tracking === undefined && settings.data?.tracking === false) ? 'Tracking is off for this issue. Open and click counts may be incomplete.' : 'Opens are approximate. Mail clients may block tracking or load images before a person reads the message.'}</p>
        <Feedback error={action.error || issue.data?.deliveryDetail || report.data.failureReason || report.data.detail} note={action.note} />
        {!!counts?.failed && <div><Button onClick={() => void action.run(async () => {
          await request('/api/issues/' + localPath(id) + '/retry', 'POST');
          refresh();
        }, 'Eligible failed recipients were queued for retry.')} disabled={action.busy}>Retry eligible failures</Button></div>}
      </section>
      <div className="toolbar"><h2>Recipients</h2><div className="row-actions"><select aria-label="Filter recipient status" value={filter} onChange={(event) => setFilter(event.target.value)}>
        <option value="all">All outcomes</option>{Array.from(new Set(report.data.recipients.map((entry) => entry.status))).map((state) => <option key={state} value={state}>{state}</option>)}
      </select><input type="search" aria-label="Search recipients" placeholder="Search recipients" value={query} onChange={(event) => setQuery(event.target.value)} /></div></div>
      {recipients.length ? <div className="table-wrap"><table><thead><tr><th>Recipient</th><th>Outcome</th><th>Attempts</th><th>Tracking and details</th><th>Provider receipt</th></tr></thead>
        <tbody>{recipients.map((item) => <tr key={item.id}><td>{item.email}</td><td><Chip state={item.status} /></td><td>{item.attempts}</td><td>{item.detail || '—'}
          {(['delivered', 'opened', 'clicked', 'softBounced', 'hardBounced', 'complained'] as const).map((event) => item[`${event}At` as const] && <small className="block-text" key={event}>{event === 'softBounced' ? 'Soft bounce' : event === 'hardBounced' ? 'Hard bounce' : event} {dateLabel(item[`${event}At` as const], true)}</small>)}
        </td><td>{item.providerId || '—'}</td></tr>)}</tbody></table></div> : <Empty title="No recipients to show" />}
    </>}
  </>;
}
