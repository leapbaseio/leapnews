import { useEffect, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, BookOpen, Clock3, Copy, FilePenLine, FlaskConical, Plus, Send, Trash2, Users } from 'lucide-react';
import type { Audience, Issue, Template } from '../shared/model';
import { api, dateLabel, localPath, request } from './api';
import { AddButton, Button, Chip, Confirm, Empty, Feedback, Field, Link, LoadError, Modal, PageHeading, Pending, navigate, useAction, useData } from './ui';

export const issuePath = (id: string) => '/studio/mail/' + localPath(id);
export const flowPath = (id: string) => '/studio/automations/' + localPath(id);

export function NewIssue({ onClose, template }: { onClose: () => void; template?: Template }) {
  const library = useData(() => api<Template[]>('/api/templates'));
  const [choice, setChoice] = useState(template?.id ?? '');
  const action = useAction();
  return <Modal title="New issue" onClose={onClose}>
    <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      void action.run(async () => {
        const issue = await request<Issue>('/api/issues', 'POST', choice ? { templateId: choice } : {});
        onClose();
        navigate(issuePath(issue.id));
      });
    }}>
      <Field label="Starting layout">
        <select value={choice} onChange={(event) => setChoice(event.target.value)}>
          <option value="">Blank issue</option>
          {library.data?.filter((item) => item.builtIn).length ? <optgroup label="Built-in layouts">{library.data.filter((item) => item.builtIn).map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</optgroup> : null}
          {library.data?.filter((item) => !item.builtIn).length ? <optgroup label="Personal layouts">{library.data.filter((item) => !item.builtIn).map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</optgroup> : null}
        </select>
      </Field>
      {library.loading && <Pending label="Loading layouts…" />}
      {library.error && <LoadError error={library.error} retry={library.refresh} />}
      <Feedback error={action.error} />
      <div className="actions"><Button onClick={onClose}>Cancel</Button><AddButton type="submit" disabled={action.busy}>{action.busy ? 'Creating…' : 'Create issue'}</AddButton></div>
    </form>
  </Modal>;
}

export function Home() {
  const desk = useData(async () => {
    const [issues, audiences] = await Promise.all([api<Issue[]>('/api/issues'), api<Audience[]>('/api/audiences')]);
    return { issues, audiences };
  });
  const [creating, setCreating] = useState(false);
  const issues = desk.data?.issues ?? [];
  const recent = [...issues].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  const featured = issues.find((issue) => issue.content.title === 'The printmaker’s table') ?? recent[0];
  const cover = featured?.content.blocks.find((block) => block.kind === 'image' && !!block.url);
  const image = cover?.url || (featured?.content.title === 'The printmaker’s table' ? '/images/print-table.jpg' : '');
  const number = (n: number) => desk.data ? n.toLocaleString() : '—';
  return <>
    <PageHeading title="The editorial desk" actions={<AddButton onClick={() => setCreating(true)}>New issue</AddButton>} />
    {desk.error && <LoadError error={desk.error} retry={desk.refresh} />}
    {desk.loading && !desk.data && <Pending label="Opening the desk…" />}
    {featured ? <section className={image ? 'lead' : 'lead lead--text'} aria-labelledby="featured">
      <div className="lead-copy">
        <div className="lead-meta"><span className="eyebrow"><span className="accent-line" />On the desk</span><Chip state={featured.status} /></div>
        <h2 id="featured">{featured.subject || 'Untitled issue'}</h2>
        {featured.content.deck && <p>{featured.content.deck}</p>}
        <Link className="lead-link" href={issuePath(featured.id)}>Open issue <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </div>
      {image && <Link className="lead-image" href={issuePath(featured.id)} aria-label={'Open ' + (featured.subject || 'featured issue')}><img src={image} alt={cover?.alt || 'An ink roller on layered orange and lilac print proofs'} /></Link>}
    </section> : desk.data && <section className="blank-lead"><FilePenLine size={26} aria-hidden="true" /><h2>Make something worth sending.</h2><p>Start with a blank issue or choose a layout from your library.</p><AddButton onClick={() => setCreating(true)}>Create an issue</AddButton></section>}
    <section className="desk-counts" aria-label="Publication overview">
      <Link href="/studio/mail?status=draft"><span><FilePenLine size={17} aria-hidden="true" />Drafts</span><strong>{number(issues.filter((issue) => issue.status === 'draft').length)}</strong><ArrowDownRight className="stat-arrow" size={15} aria-hidden="true" /></Link>
      <Link href="/studio/mail?status=scheduled"><span><Clock3 size={17} aria-hidden="true" />Scheduled</span><strong>{number(issues.filter((issue) => issue.status === 'scheduled').length)}</strong><ArrowDownRight className="stat-arrow" size={15} aria-hidden="true" /></Link>
      <Link href="/studio/mail?status=sent"><span><Send size={17} aria-hidden="true" />Issues sent</span><strong>{number(issues.filter((issue) => issue.status === 'sent').length)}</strong><ArrowDownRight className="stat-arrow" size={15} aria-hidden="true" /></Link>
      <Link href="/studio/audience"><span><Users size={17} aria-hidden="true" />Confirmed memberships</span><strong>{number((desk.data?.audiences ?? []).reduce((sum, list) => sum + list.subscribed, 0))}</strong><ArrowDownRight className="stat-arrow" size={15} aria-hidden="true" /></Link>
    </section>
    <div className="desk-bottom">
      <section className="section-card" aria-labelledby="recent-title">
        <header className="section-head"><h2 id="recent-title">Recent issues</h2><Link className="text-link" href="/studio/mail">All mail <ArrowRight size={15} aria-hidden="true" /></Link></header>
        {recent.length > 0 ? <ul className="recent-list">{recent.map((issue) => <li key={issue.id}><Link href={issuePath(issue.id)}><span className="row-icon"><FilePenLine size={15} aria-hidden="true" /></span><span className="recent-title"><strong>{issue.subject || 'Untitled issue'}</strong><small>Edited {dateLabel(issue.updatedAt)}</small></span><Chip state={issue.status} /><ArrowUpRight className="recent-arrow" size={16} aria-hidden="true" /></Link></li>)}</ul> : desk.data && <p className="section-empty">Your drafts and sent issues will appear here.</p>}
      </section>
      <section className="section-card desk-tools" aria-labelledby="desk-tools-title">
        <header className="section-head"><h2 id="desk-tools-title">Desk tools</h2></header>
        <Link href="/studio/templates"><span className="row-icon"><BookOpen size={17} aria-hidden="true" /></span><span><strong>Template library</strong><small>Reuse an issue design</small></span><ArrowUpRight size={16} aria-hidden="true" /></Link>
        <Link href="/studio/lab"><span className="row-icon"><FlaskConical size={17} aria-hidden="true" /></span><span><strong>Delivery lab</strong><small>Inspect simulated mail</small></span><ArrowUpRight size={16} aria-hidden="true" /></Link>
      </section>
    </div>
    {creating && <NewIssue onClose={() => setCreating(false)} />}
  </>;
}

type ListIssue = Issue & { failureReason?: string; deliveryError?: string };
export function Mail({ search }: { search: string }) {
  const list = useData(() => api<ListIssue[]>('/api/issues'));
  const clock = useData(() => api<{ now: string }>('/api/lab').catch(() => ({ now: '' })));
  const audiences = useData(() => api<Audience[]>('/api/audiences'));
  const [creating, setCreating] = useState(false);
  const [remove, setRemove] = useState<Issue>();
  const [query, setQuery] = useState('');
  const action = useAction();
  const status = new URLSearchParams(search).get('status') || 'all';
  const filtered = (list.data ?? []).filter((item) => (status === 'all' || item.status === status) && (item.subject || 'Untitled issue').toLowerCase().includes(query.toLowerCase()));
  const duplicate = (issue: Issue) => void action.run(async () => navigate(issuePath((await request<Issue>('/api/issues/' + localPath(issue.id) + '/duplicate', 'POST')).id)));
  return <>
    <PageHeading eyebrow="Publication" title="Mail" description="Pick up a draft, manage a schedule, or review an issue’s delivery." actions={<AddButton onClick={() => setCreating(true)}>New issue</AddButton>} />
    <div className="toolbar">
      <nav className="tabs" aria-label="Filter issues">
        {['all', 'draft', 'scheduled', 'sending', 'sent', 'failed'].map((state) => <Link aria-current={state === status ? 'page' : undefined} href={'/studio/mail' + (state === 'all' ? '' : '?status=' + state)} key={state}>{state === 'all' ? 'All issues' : state.charAt(0).toUpperCase() + state.slice(1)}</Link>)}
      </nav>
      <input type="search" aria-label="Search issues" placeholder="Search issues" value={query} onChange={(event) => setQuery(event.target.value)} />
    </div>
    <Feedback error={action.error} />
    {list.error && <LoadError error={list.error} retry={list.refresh} />}
    {list.loading && !list.data && <Pending label="Loading issues…" />}
    {!!filtered.length && <div className="table-wrap"><table>
      <thead><tr><th>Issue</th><th>Status</th><th>Audience</th><th>Last edited</th><th><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{filtered.map((item) => <tr key={item.id}>
        <td><Link className="table-link" href={issuePath(item.id)}>{item.subject || 'Untitled issue'}</Link>{(item.failureReason || item.deliveryError) && <small className="block-text">{item.failureReason || item.deliveryError}</small>}</td>
        <td><Chip state={item.status} />{item.scheduledAt && <small className="block-text">{clock.data?.now && clock.data.now >= item.scheduledAt ? 'Overdue · ' : ''}{dateLabel(item.scheduledAt, true)}</small>}</td>
        <td>{audiences.data?.find((list) => list.id === item.audienceId)?.name || '—'}</td><td>{dateLabel(item.updatedAt)}</td>
        <td><div className="row-actions">{['sending', 'sent', 'failed'].includes(item.status) && <Link className="text-link" href={issuePath(item.id) + '/report'}>Results</Link>}
          <Button variant="quiet" onClick={() => duplicate(item)} disabled={action.busy} aria-label={'Duplicate ' + (item.subject || 'issue')}><Copy size={16} aria-hidden="true" /></Button>
          {item.status === 'draft' && <Button variant="quiet" onClick={() => setRemove(item)} aria-label={'Delete ' + (item.subject || 'issue')}><Trash2 size={16} aria-hidden="true" /></Button>}</div></td>
      </tr>)}</tbody>
    </table></div>}
    {!filtered.length && list.data && <Empty title={list.data.length ? 'No matching issues' : 'Your mail desk is empty'} description={list.data.length ? 'Try another search or status.' : 'Create an issue to start writing.'}>{!list.data.length && <AddButton onClick={() => setCreating(true)}>New issue</AddButton>}</Empty>}
    {creating && <NewIssue onClose={() => setCreating(false)} />}
    {remove && <Confirm title="Delete this draft?" action="Delete draft" onClose={() => setRemove(undefined)} onConfirm={async () => {
      await request('/api/issues/' + localPath(remove.id), 'DELETE');
      list.refresh();
    }}><p>“{remove.subject || 'Untitled issue'}” will be deleted.</p></Confirm>}
  </>;
}

export function Templates() {
  const catalog = useData(() => api<Template[]>('/api/templates'));
  const [creating, setCreating] = useState<Template>();
  const [remove, setRemove] = useState<Template>();
  return <>
    <PageHeading eyebrow="Design library" title="Templates" description="Start from an editorial layout, or reuse a design saved from one of your issues." actions={<Link className="button button--secondary" href="/studio/mail">Open mail <ArrowRight size={16} aria-hidden="true" /></Link>} />
    {catalog.error && <LoadError error={catalog.error} retry={catalog.refresh} />}
    {catalog.loading && !catalog.data && <Pending label="Loading the library…" />}
    {catalog.data && [true, false].map((builtIn) => {
      const templates = catalog.data!.filter((item) => item.builtIn === builtIn);
      return <section className="template-section" key={String(builtIn)}>
        <div className="section-heading"><h2>{builtIn ? 'Built-in layouts' : 'Personal layouts'}</h2><span>{templates.length}</span></div>
        {templates.length ? <div className="template-grid">{templates.map((item) => <article className="template-card" key={item.id}>
          <div className="template-art" aria-hidden="true" style={{ background: item.theme.paper }}><iframe title={item.name + ' preview'} src={'/api/templates/' + localPath(item.id) + '/preview'} sandbox="" tabIndex={-1} loading="lazy" /></div>
          <div className="template-info"><h3>{item.name}</h3>{item.description && <p>{item.description}</p>}
            <div className="row-actions"><Button onClick={() => setCreating(item)}><Plus size={15} aria-hidden="true" />Use template</Button>
              {!builtIn && <Button variant="quiet" aria-label={'Delete ' + item.name} onClick={() => setRemove(item)}><Trash2 size={16} aria-hidden="true" /></Button>}</div>
          </div>
        </article>)}</div> : <Empty title={builtIn ? 'No built-in layouts available' : 'No personal layouts yet'} description={builtIn ? 'Check your local studio setup and reload.' : 'Use “Save as template” from an open issue to add a design here.'} />}
      </section>;
    })}
    {creating && <NewIssue template={creating} onClose={() => setCreating(undefined)} />}
    {remove && <Confirm title="Delete saved template?" action="Delete template" onClose={() => setRemove(undefined)} onConfirm={async () => {
      await request('/api/templates/' + localPath(remove.id), 'DELETE');
      catalog.refresh();
    }}><p>“{remove.name}” will be removed from your library. Issues already created from it keep their design.</p></Confirm>}
  </>;
}

export function usePageTitle(title: string) {
  useEffect(() => { document.title = title + ' · Newsletter Studio'; }, [title]);
}
