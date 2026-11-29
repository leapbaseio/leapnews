import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Eye, Monitor, Redo2, Send, Smartphone, Sparkles, Undo2 } from 'lucide-react';
import type { Issue, Template } from '../shared/model';
import { api, authored, getIssue, getSettings, localPath, reconcile, request } from './api';
import { useDraft } from './draft';
import { Blocks } from './editor-blocks';
import { Design } from './editor-design';
import { SendDialog } from './delivery';
import { flowPath, issuePath, usePageTitle } from './publication';
import { Button, Chip, Feedback, Field, IconButton, Link, LoadError, Modal, Pending, navigate, useAction, useData } from './ui';

export function Editor({ id }: { id: string }) {
  const result = useData(() => getIssue(id), id);
  if (result.error && !result.data) return <LoadError error={result.error} retry={result.refresh} />;
  if (!result.data) return <Pending label="Opening issue…" />;
  return <IssueEditor seed={result.data} />;
}

function IssueEditor({ seed }: { seed: Issue }) {
  const draft = useDraft(seed);
  const { issue } = draft;
  const readOnly = ['sent', 'sending', 'failed'].includes(issue.status);
  const [screen, setScreen] = useState<'edit' | 'design' | 'assistant'>('edit');
  const [dialog, setDialog] = useState<'preview' | 'send' | 'template'>();
  const [blockId, setBlockId] = useState<string>();
  const [note, setNote] = useState('');
  const route = issuePath(issue.id);
  const back = issue.flowId ? flowPath(issue.flowId) : '/studio/mail';
  usePageTitle(issue.subject || 'Untitled issue');
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === 's' && !readOnly) {
        event.preventDefault();
        void draft.flush().catch(() => undefined);
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [draft.flush, readOnly]);
  return <>
    <Link className="text-link back-link" href={back} onClick={(event) => {
      if (readOnly || draft.saveState === 'saved' || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      void draft.flush().then(() => navigate(back)).catch(() => undefined);
    }}><ArrowLeft size={16} aria-hidden="true" />{issue.flowId ? 'Back to flow' : 'Back to mail'}</Link>
    <div className="editor-heading">
      <div><div className="editor-meta"><Chip state={issue.status} /><span className="save-state" role="status">{draft.saveState === 'saved' && <Check size={14} aria-hidden="true" />}{({ saved: 'Saved', unsaved: 'Unsaved changes', saving: 'Saving…', error: 'Save failed' })[draft.saveState]}</span></div>
        <h1>{issue.subject || 'Untitled issue'}</h1>
      </div>
      <div className="heading-actions">
        <Button onClick={() => setDialog('preview')}><Eye size={17} aria-hidden="true" />Preview</Button>
        {(!readOnly || issue.flowId) && <Button variant="primary" onClick={() => setDialog('send')}><Send size={16} aria-hidden="true" />{issue.flowId ? 'Send test' : issue.status === 'scheduled' ? 'Manage send' : 'Send'}</Button>}
        {readOnly && !issue.flowId && <Link className="button button--primary" href={route + '/report'}>Delivery results <ArrowRight size={16} aria-hidden="true" /></Link>}
      </div>
    </div>
    <div className="toolbar editor-toolbar">
      <nav className="tabs" aria-label="Issue workspace">
        {(['edit', 'design', 'assistant'] as const).map((section) => <button type="button" key={section} aria-pressed={screen === section} onClick={() => { setScreen(section); if (section === 'assistant') setBlockId(undefined); }}>{section === 'assistant' && <Sparkles size={15} aria-hidden="true" />}{section.charAt(0).toUpperCase() + section.slice(1)}</button>)}
      </nav>
      {!readOnly && <div className="row-actions">
        <IconButton label="Undo" disabled={!draft.historyCount.undo} onClick={() => draft.restore('undo')}><Undo2 size={17} /></IconButton>
        <IconButton label="Redo" disabled={!draft.historyCount.redo} onClick={() => draft.restore('redo')}><Redo2 size={17} /></IconButton>
        <Button variant="quiet" onClick={() => setDialog('template')}>Save as template</Button>
        <Button onClick={() => void draft.flush().catch(() => undefined)} disabled={draft.saveState === 'saving'}>Save now</Button>
      </div>}
    </div>
    <Feedback error={draft.saveError} note={draft.conflict || note} />
    {screen === 'edit' && <div className="editor-grid">
      <Blocks issue={issue} readOnly={readOnly} onChange={(content, key) => draft.change((current) => ({ ...current, content: typeof content === 'function' ? content(current.content) : content }), key)} onAssist={(id) => { setBlockId(id); setScreen('assistant'); }} />
      <aside className="editor-aside" aria-label="Inbox details">
        <section className="panel stack">
          <h2>Inbox details</h2>
          <div className="field"><span>Subject</span><p className="inbox-subject">{issue.subject || 'Untitled issue'}</p><small>Derived from the issue’s heading or body.</small></div>
          <Field label="Preview text" hint={(issue.preheader?.length ?? 0) + '/150 characters'}>
            <textarea rows={4} maxLength={150} value={issue.preheader ?? ''} readOnly={readOnly} onChange={(event) => draft.change((current) => ({ ...current, preheader: event.target.value }), 'preheader')} />
          </Field>
        </section>
        <details className="panel tokens"><summary>Personalization fields</summary><p>Use a reader’s name with a fallback, for example <code>{'{{ first_name | friend }}'}</code>.</p><ul>{['first_name', 'last_name', 'email'].map((key) => <li key={key}><code>{'{{ ' + key + ' }}'}</code></li>)}</ul></details>
      </aside>
    </div>}
    {screen === 'design' && <Design issue={issue} readOnly={readOnly} onChange={(patch, key) => draft.change((current) => ({ ...current, ...patch }), key)} />}
    {screen === 'assistant' && <Assistant issue={issue} blockId={blockId} readOnly={readOnly} onClearTarget={() => setBlockId(undefined)} onApply={(starting, proposal) => {
      draft.change((current) => ({ ...current, ...authored(reconcile(starting, proposal, current)) }));
      setNote('Assistant changes applied.');
    }} onUndo={() => draft.restore('undo')} undoable={draft.historyCount.undo > 0} />}
    {dialog === 'preview' && <Preview issue={issue} onClose={() => setDialog(undefined)} />}
    {dialog === 'template' && <SaveTemplate issue={issue} flush={draft.flush} onClose={() => setDialog(undefined)} onSaved={(name) => { setNote('Template “' + name + '” saved.'); setDialog(undefined); }} />}
    {dialog === 'send' && <SendDialog issue={issue} flush={draft.flush} onClose={() => setDialog(undefined)} onUpdated={draft.synchronize} />}
  </>;
}

function SaveTemplate({ issue, flush, onClose, onSaved }: { issue: Issue; flush: () => Promise<Issue>; onClose: () => void; onSaved: (name: string) => void }) {
  const action = useAction();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return <Modal title="Save as template" onClose={onClose}><form className="stack" onSubmit={(event) => {
    event.preventDefault();
    void action.run(async () => {
      await flush();
      const template = await request<Template>('/api/templates', 'POST', { issueId: issue.id, name, description });
      onSaved(template.name);
    });
  }}>
    <Field label="Template name"><input required maxLength={90} value={name} onChange={(event) => setName(event.target.value)} /></Field>
    <Field label="Description"><textarea rows={3} maxLength={240} value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
    <Feedback error={action.error} />
    <div className="actions"><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : 'Save template'}</Button></div>
  </form></Modal>;
}

function Preview({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [recipient, setRecipient] = useState({ firstName: 'Avery', lastName: 'Park', email: 'avery@example.test' });
  const result = useData(() => request<{ html: string }>('/api/preview', 'POST', { issue, recipient }), JSON.stringify(recipient));
  return <Modal title="Issue preview" onClose={onClose} wide>
    <div className="stack">
      <div className="toolbar preview-toolbar">
        <div className="segmented" aria-label="Preview device">
          <Button variant="quiet" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}><Monitor size={16} aria-hidden="true" />Desktop</Button>
          <Button variant="quiet" aria-pressed={device === 'mobile'} onClick={() => setDevice('mobile')}><Smartphone size={16} aria-hidden="true" />Mobile</Button>
        </div>
        <span className="muted">{device === 'desktop' ? 'Desktop width' : '390 px wide'}</span>
      </div>
      <details className="disclosure"><summary>Preview as a sample reader</summary><div className="form-grid">
        <Field label="Sample first name"><input value={recipient.firstName} onChange={(event) => setRecipient({ ...recipient, firstName: event.target.value })} /></Field>
        <Field label="Sample last name"><input value={recipient.lastName} onChange={(event) => setRecipient({ ...recipient, lastName: event.target.value })} /></Field>
        <Field label="Sample email"><input type="email" value={recipient.email} onChange={(event) => setRecipient({ ...recipient, email: event.target.value })} /></Field>
      </div></details>
      {result.error && <LoadError error={result.error} retry={result.refresh} />}
      {result.loading && !result.data && <Pending label="Rendering issue…" />}
      {result.data && <div className="preview-stage"><iframe title={device === 'desktop' ? 'Desktop email preview' : 'Mobile email preview'} className={'email-frame email-frame--' + device} srcDoc={result.data.html} sandbox="" /></div>}
    </div>
  </Modal>;
}

type Reply = { id: string; prompt: string; reply: string; sources: string[]; operation: string; createdAt: string };
type Proposal = { reply: string; issue: Issue; sources: string[] };

function Assistant({ issue, blockId, readOnly, onClearTarget, onApply, onUndo, undoable }: {
  issue: Issue; blockId?: string; readOnly: boolean; onClearTarget: () => void; onApply: (starting: Issue, proposal: Issue) => void; onUndo: () => void; undoable: boolean;
}) {
  const settings = useData(getSettings);
  const history = useData(() => api<Reply[]>('/api/issues/' + localPath(issue.id) + '/assistant'), issue.id);
  const action = useAction();
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState('');
  const [candidate, setCandidate] = useState<{ starting: Issue; proposal: Proposal }>();
  const [applied, setApplied] = useState(false);
  const block = issue.content.blocks.findIndex((item) => item.id === blockId);
  const unavailable = settings.data as (typeof settings.data & { assistantEnabled?: boolean; assistantAvailable?: boolean }) | undefined;
  return <div className="assistant-grid">
    <section className="panel stack">
      <div className="section-heading"><div><h2><Sparkles size={18} aria-hidden="true" /> Editorial assistant</h2><p>Draft, revise, or adjust issue design with the simulated assistant.</p></div>{block >= 0 && <Button variant="quiet" onClick={onClearTarget}>Clear block target</Button>}</div>
      {block >= 0 && <p className="target-badge">Targeting block {block + 1}</p>}
      {(unavailable?.assistantEnabled === false || unavailable?.assistantAvailable === false) && <Feedback error="The assistant is unavailable. Check its connection in Settings." />}
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        void action.run(async () => {
          const starting = issue;
          const proposal = await request<Proposal>('/api/assistant', 'POST', { issue, prompt, mode: mode || undefined, blockId });
          setCandidate({ starting, proposal });
          setApplied(false);
          setPrompt('');
          history.refresh();
        });
      }}>
        <Field label="Request type"><select value={mode} onChange={(event) => setMode(event.target.value)}>
          <option value="">Choose from prompt</option><option value="draft">Draft an issue</option><option value="rewrite">Revise copy</option><option value="design">Adjust design</option><option value="subject">Suggest a subject</option><option value="preheader">Write preview text</option>
        </select></Field>
        <Field label="Prompt" hint="For a source-grounded draft, ask for an issue about activity in your configured repositories."><textarea required rows={5} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="What would you like to change?" /></Field>
        <div><Button variant="primary" type="submit" disabled={action.busy || readOnly || unavailable?.assistantEnabled === false || unavailable?.assistantAvailable === false}><Sparkles size={16} aria-hidden="true" />{action.busy ? 'Preparing a suggestion…' : 'Ask assistant'}</Button></div>
      </form>
      <Feedback error={action.error} />
      {candidate && <article className="proposal stack">
        <h3>Proposed changes</h3><p>{candidate.proposal.reply}</p>
        <details className="disclosure"><summary>Review suggestion</summary><div className="stack">
          <p><strong>{candidate.proposal.issue.subject}</strong></p>
          {candidate.proposal.issue.preheader && <p>{candidate.proposal.issue.preheader}</p>}
          {(block >= 0 ? candidate.proposal.issue.content.blocks.filter((item) => item.id === blockId) : candidate.proposal.issue.content.blocks).map((item) => item.text && <p key={item.id}>{item.text}</p>)}
          {candidate.proposal.sources.length > 0 && <ul>{candidate.proposal.sources.map((source) => <li key={source}>{source}</li>)}</ul>}
        </div></details>
        {applied ? <div className="row-actions"><span>Applied to issue</span><Button onClick={() => { onUndo(); setApplied(false); }} disabled={!undoable}>Undo assistant change</Button></div> :
          <div className="actions"><Button onClick={() => setCandidate(undefined)}>Dismiss</Button><Button variant="primary" disabled={readOnly} onClick={() => { onApply(candidate.starting, candidate.proposal.issue); setApplied(true); }}>Apply changes</Button></div>}
      </article>}
    </section>
    <section className="panel stack">
      <h2>Conversation</h2>
      {history.error && <LoadError error={history.error} retry={history.refresh} />}
      {history.loading && !history.data && <Pending label="Loading conversation…" />}
      {history.data?.length === 0 && <p className="muted">Requests and responses for this issue appear here.</p>}
      <ol className="assistant-history">{history.data?.map((turn) => <li key={turn.id}><strong>{turn.prompt}</strong><p>{turn.reply}</p>{turn.sources.length > 0 && <small>{turn.sources.join(' · ')}</small>}</li>)}</ol>
    </section>
  </div>;
}
