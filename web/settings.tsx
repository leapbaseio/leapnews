import { useEffect, useState } from 'react';
import { ArrowUpRight, FlaskConical, GitBranch, Mail, Plus, Save, Sparkles, Trash2, Users } from 'lucide-react';
import type { Audience, Settings } from '../shared/model';
import { api, dateLabel, localPath, request } from './api';
import { Button, Chip, Confirm, Empty, Feedback, Field, IconButton, Link, LoadError, PageHeading, Pending, useAction, useData } from './ui';

interface PilotSettings extends Settings {
  transport?: 'connected' | 'disconnected' | 'unavailable';
  assistantEnabled?: boolean;
  assistantAvailable?: boolean;
  githubEnabled?: boolean;
  crmAvailable?: boolean;
  trackingStartedAt?: string;
}
interface Source { id: string; repo: string; branch: string; status?: string }
interface Commit { sha: string; title: string; date: string }

export function SettingsPage({ onSaved }: { onSaved: () => void }) {
  const data = useData(() => api<PilotSettings>('/api/settings'));
  const audiences = useData(() => api<Audience[]>('/api/audiences'));
  const action = useAction();
  const [settings, setSettings] = useState<PilotSettings>();
  const [section, setSection] = useState<'publication' | 'integrations' | 'sources'>('publication');
  useEffect(() => { if (data.data) setSettings(data.data); }, [data.data]);
  if (data.error && !settings) return <LoadError error={data.error} retry={data.refresh} />;
  if (!settings) return <Pending label="Loading publication settings…" />;
  const live = settings.mailMode === 'resend';
  const update = (patch: Partial<PilotSettings>) => setSettings((latest) => latest ? { ...latest, ...patch } : latest);
  const updateSender = (index: number, patch: Partial<{ name: string; email: string }>) => update({ senders: settings.senders?.map((entry, position) => position === index ? { ...entry, ...patch } : entry) });
  const save = (values: Partial<PilotSettings>) => void action.run(async () => {
    const stored = await request<PilotSettings>('/api/settings', 'PATCH', values);
    setSettings((previous) => ({ ...previous, ...values, ...stored }));
    onSaved();
  }, 'Settings saved.');
  return <>
    <PageHeading eyebrow="Publication" title="Settings" description="Manage publication identity, senders, and local integrations." />
    <div className="toolbar"><nav aria-label="Settings sections" className="tabs">
      {(['publication', 'integrations', 'sources'] as const).map((item) => <button type="button" aria-pressed={section === item} key={item} onClick={() => { setSection(item); action.setError(''); action.setNote(''); }}>{item.charAt(0).toUpperCase() + item.slice(1)}</button>)}
    </nav></div>
    <Feedback error={action.error || data.error} note={action.note} />
    {section === 'publication' && <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      save({ publication: settings.publication, logo: settings.logo, footer: settings.footer, defaultAudienceId: settings.defaultAudienceId,
        senderName: settings.senderName, senderEmail: settings.senderEmail, senders: settings.senders });
    }}>
      <section className="panel stack">
        <h2>Publication details</h2>
        <div className="form-grid">
          <Field label="Publication name"><input required maxLength={100} value={settings.publication} onChange={(event) => update({ publication: event.target.value })} /></Field>
          <Field label="Logo URL"><input value={settings.logo ?? ''} onChange={(event) => update({ logo: event.target.value })} /></Field>
        </div>
        <Field label="Publication footer"><textarea rows={3} value={settings.footer} onChange={(event) => update({ footer: event.target.value })} /></Field>
        <Field label="Default broadcast audience"><select value={settings.defaultAudienceId ?? ''} onChange={(event) => update({ defaultAudienceId: event.target.value || null })}><option value="">First available audience</option>{audiences.data?.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}</select></Field>
        {audiences.error && <LoadError error={audiences.error} retry={audiences.refresh} />}
        <Link className="text-link" href="/studio/audience">Manage audiences <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </section>
      <section className="panel stack">
        <div className="section-heading"><h2>Senders</h2><Chip state={settings.transport ?? 'connected'} /></div>
        <h3>Primary sender</h3>
        <div className="form-grid">
          <Field label="Sender name"><input value={settings.senderName} onChange={(event) => update({ senderName: event.target.value })} /></Field>
          <Field label="Sender email"><input type="email" value={settings.senderEmail} onChange={(event) => update({ senderEmail: event.target.value })} /></Field>
        </div>
        <SenderStatus live={live} email={settings.senderEmail} />
        <h3>Alternate senders</h3>
        {settings.senders?.map((entry, index) => <div className="sender-row" key={index}>
          <Field label={'Alternate sender ' + (index + 1) + ' name'}><input value={entry.name} onChange={(event) => updateSender(index, { name: event.target.value })} /></Field>
          <Field label={'Alternate sender ' + (index + 1) + ' email'}><input type="email" required value={entry.email} onChange={(event) => updateSender(index, { email: event.target.value })} /></Field>
          <IconButton label={'Remove alternate sender ' + (index + 1)} onClick={() => update({ senders: settings.senders?.filter((_, position) => position !== index) })}><Trash2 size={17} /></IconButton>
          <SenderStatus live={live} email={entry.email} />
        </div>)}
        <div><Button onClick={() => update({ senders: [...(settings.senders ?? []), { name: '', email: '' }] })}><Plus size={16} aria-hidden="true" />Add alternate sender</Button></div>
      </section>
      <div><Button variant="primary" type="submit" disabled={action.busy}><Save size={16} aria-hidden="true" />{action.busy ? 'Saving…' : 'Save publication settings'}</Button></div>
    </form>}
    {section === 'integrations' && <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      save({ transport: settings.transport, tracking: settings.tracking, assistantEnabled: settings.assistantEnabled, assistantAvailable: settings.assistantAvailable, githubEnabled: settings.githubEnabled, crmEnabled: settings.crmEnabled, crmAvailable: settings.crmAvailable });
    }}>
      <div className="two-up">
        <section className="panel stack"><div className="section-heading"><h2><Mail size={18} aria-hidden="true" /> Email transport</h2><Chip state={settings.transport ?? 'connected'} /></div>
          {live ? <p>Resend sends mail from your verified domain. Scheduled campaigns and welcome flows run automatically.</p> : <><Field label="Simulated connection"><select value={settings.transport ?? 'connected'} onChange={(event) => update({ transport: event.target.value as PilotSettings['transport'] })}><option value="connected">Connected</option><option value="disconnected">Disconnected</option><option value="unavailable">Unavailable</option></select></Field>
          <p>{settings.transport === 'disconnected' ? 'Set the connection to Connected to enable mail handoff.' : settings.transport === 'unavailable' ? 'Restore the simulated connection, then retry outstanding work.' : 'Messages are captured locally. Sender and domain checks run before each send.'}</p>
          <Link className="text-link" href="/studio/lab"><FlaskConical size={16} aria-hidden="true" />Delivery lab <ArrowUpRight size={15} aria-hidden="true" /></Link></>}</section>
        <section className="panel stack"><div className="section-heading"><h2>Tracking</h2><Chip state={settings.tracking ? 'ready' : 'off'}>{settings.tracking ? 'Tracking on' : 'Tracking off'}</Chip></div>
          <label className="check"><input type="checkbox" checked={settings.tracking} onChange={(event) => update({ tracking: event.target.checked })} />{live ? 'Record engagement from Resend' : 'Enable simulated engagement tracking'}</label>
          <p>{live ? 'Events arrive at /api/resend/webhook.' : 'Record unique opens and clicks from simulated provider events.'}{settings.trackingStartedAt ? ' Enabled since ' + dateLabel(settings.trackingStartedAt) + '.' : ''}</p>{!live && <Link href="/studio/lab?tab=events" className="text-link">Tracking events <ArrowUpRight size={15} aria-hidden="true" /></Link>}</section>
        <section className="panel stack"><div className="section-heading"><h2><Sparkles size={18} aria-hidden="true" /> Assistant</h2><Chip state={settings.assistantEnabled === false ? 'off' : settings.assistantAvailable === false ? 'unavailable' : 'connected'} /></div>
          <label className="check"><input type="checkbox" checked={settings.assistantEnabled !== false} onChange={(event) => update({ assistantEnabled: event.target.checked })} />Enable the simulated assistant</label>
          <label className="check"><input type="checkbox" checked={settings.assistantAvailable !== false} onChange={(event) => update({ assistantAvailable: event.target.checked })} />Simulate an available assistant</label>
          <p>Suggest draft, rewrite, subject, preview text, or design changes in the issue editor.</p></section>
        <section className="panel stack"><div className="section-heading"><h2><Users size={18} aria-hidden="true" /> CRM</h2><Chip state={!settings.crmEnabled ? 'off' : settings.crmAvailable === false ? 'unavailable' : 'connected'} /></div>
          <label className="check"><input type="checkbox" checked={settings.crmEnabled} onChange={(event) => update({ crmEnabled: event.target.checked })} />Connect the synthetic CRM directory</label>
          <label className="check"><input type="checkbox" checked={settings.crmAvailable !== false} onChange={(event) => update({ crmAvailable: event.target.checked })} />Simulate an available CRM</label>
          <Link href="/studio/audience" className="text-link">Open audiences <ArrowUpRight size={15} aria-hidden="true" /></Link></section>
      </div>
      <div><Button variant="primary" type="submit" disabled={action.busy}><Save size={16} aria-hidden="true" />{action.busy ? 'Saving…' : 'Save integrations'}</Button></div>
    </form>}
    {section === 'sources' && <Sources enabled={settings.githubEnabled !== false} onToggle={(githubEnabled) => save({ githubEnabled })} updating={action.busy} />}
  </>;
}

function SenderStatus({ email, live }: { email: string; live: boolean }) {
  if (live) return <p className="sender-status">Review &amp; send checks this domain with Resend.</p>;
  const domain = email.trim().toLowerCase().split('@')[1];
  return <p className="sender-status"><Chip state={domain === 'example.test' ? 'verified' : domain ? 'warning' : 'off'}>{domain === 'example.test' ? 'Simulated DNS verified' : domain ? 'Domain unverified' : 'Sender missing'}</Chip>
    {domain !== 'example.test' && <small>{domain ? 'Choose an address on example.test for a verified local sender.' : 'Add a sender address to use email delivery.'}</small>}</p>;
}

function Sources({ enabled, onToggle, updating }: { enabled: boolean; onToggle: (enabled: boolean) => void; updating: boolean }) {
  const sources = useData(() => api<Source[]>('/api/sources'));
  const action = useAction();
  const [remove, setRemove] = useState<Source>();
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('');
  const [scope, setScope] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const repos = sources.data ?? [];
  return <div className="stack">
    <section className="panel stack">
      <div className="section-heading"><h2><GitBranch size={18} aria-hidden="true" /> GitHub sources</h2><Chip state={enabled ? 'connected' : 'disconnected'} /></div>
      <p>Connect repository identifiers to include recent simulated commit activity in assistant drafts.</p>
      <div><Button onClick={() => onToggle(!enabled)} disabled={updating}>{enabled ? 'Disconnect simulated GitHub' : 'Connect simulated GitHub'}</Button></div>
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          await request('/api/sources', 'POST', { repo, branch: branch || undefined });
          setRepo('');
          setBranch('');
          sources.refresh();
        }, 'Repository added.');
      }}>
        <div className="form-grid">
          <Field label="Repository" hint="An owner/repository identifier or a GitHub URL."><input value={repo} required onChange={(event) => setRepo(event.target.value)} placeholder="owner/repository" /></Field>
          <Field label="Branch" hint="Leave blank for the default branch."><input value={branch} onChange={(event) => setBranch(event.target.value)} /></Field>
        </div>
        <Feedback error={action.error} note={action.note} />
        <div><Button variant="primary" type="submit" disabled={action.busy || !enabled || repos.length >= 10}><Plus size={16} aria-hidden="true" />Add repository</Button> <span className="muted">{repos.length} of 10 configured</span></div>
      </form>
    </section>
    <section className="panel stack">
      <div className="section-heading"><h2>Recent activity</h2></div>
      {sources.error && <LoadError error={sources.error} retry={sources.refresh} />}
      {sources.loading && !sources.data && <Pending label="Loading configured sources…" />}
      {sources.data?.length === 0 && <Empty title="No repositories configured" />}
      {!!repos.length && <form className="toolbar search-toolbar" onSubmit={(event) => { event.preventDefault(); setSearch(query.trim()); }}>
        <Field label="Repository scope"><select value={scope} onChange={(event) => setScope(event.target.value)}><option value="">All configured repositories</option>{repos.map((source) => <option key={source.id} value={source.id}>{source.repo}</option>)}</select></Field>
        <Field label="Search commit subjects"><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></Field><Button type="submit">Search activity</Button>
      </form>}
      {repos.filter((source) => !scope || scope === source.id).map((source) => <Repository key={source.id} source={source} query={search} enabled={enabled} onRemove={() => setRemove(source)} />)}
    </section>
    {remove && <Confirm title="Remove this repository?" action="Remove source" onClose={() => setRemove(undefined)} onConfirm={async () => {
      await request('/api/sources/' + localPath(remove.id), 'DELETE');
      if (scope === remove.id) setScope('');
      sources.refresh();
    }}><p>{remove.repo} will be removed from future assistant requests.</p></Confirm>}
  </div>;
}

function Repository({ source, query, enabled, onRemove }: { source: Source; query: string; enabled: boolean; onRemove: () => void }) {
  const commits = useData(() => enabled ? api<Commit[]>('/api/sources/' + localPath(source.id) + '/commits?' + new URLSearchParams({ q: query })) : Promise.resolve([]), source.id + ':' + query + ':' + enabled);
  return <article className="repository stack">
    <div className="section-heading"><div><h3>{source.repo}</h3><p>{source.branch}</p></div><div className="row-actions"><Chip state={!enabled ? 'disconnected' : commits.error ? 'unavailable' : source.status || 'connected'} /><IconButton label={'Remove ' + source.repo} onClick={onRemove}><Trash2 size={17} /></IconButton></div></div>
    {commits.error && <LoadError error={commits.error} retry={commits.refresh} />}
    {commits.loading && <Pending label="Loading commit subjects…" />}
    {enabled && commits.data?.length === 0 && !commits.loading && <p className="muted">{query ? 'No commit subjects match this search.' : 'No recent activity in this repository.'}</p>}
    {enabled && !!commits.data?.length && <ul className="commit-list">{commits.data.map((commit) => <li key={commit.sha}><span>{commit.title}<small>{dateLabel(commit.date)}</small></span><code>{commit.sha.slice(0, 8)}</code></li>)}</ul>}
  </article>;
}
