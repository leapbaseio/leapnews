import { Select, Option } from './select';
import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  Monitor,
  Redo2,
  Send,
  Smartphone,
  Sparkles,
  Undo2,
} from 'lucide-react';
import type { Issue, Template } from '../shared/model';
import { authored, reconcile, useWorkspaceApi } from './api';
import { useStudioData } from './studio-data';
import { useDraft } from './draft';
import { Assistant } from './editor-assistant';
import { Blocks } from './editor-blocks';
import { Design } from './editor-design';
import { SendDialog } from './delivery';
import {
  CampaignStatus,
  flowPath,
  issuePath,
  usePageTitle,
} from './publication';
import {
  Button,
  Feedback,
  Field,
  IconButton,
  Link,
  LoadError,
  Modal,
  Pending,
  useWorkspaceNavigate,
  useAction,
  useData,
  useRoute,
} from './ui';
import './editor.css';

export function Editor({ id }: { id: string }) {
  const { getIssue } = useWorkspaceApi();
  const result = useData(() => getIssue(id), id);
  if (result.error && !result.data)
    return <LoadError error={result.error} retry={result.refresh} />;
  if (!result.data) return <Pending label="Opening issue…" />;
  return <IssueEditor key={result.data.id} seed={result.data} />;
}

function IssueEditor({ seed }: { seed: Issue }) {
  const navigate = useWorkspaceNavigate();
  const draft = useDraft(seed);
  const { issue } = draft;
  const readOnly = issue.status === 'sending';
  const hasReport = ['sending', 'sent', 'failed'].includes(issue.status);
  const [screen, setScreen] = useState<'edit' | 'design' | 'assistant'>('edit');
  const [device, setDevice] = useState<'desktop' | 'mobile'>(() =>
    window.matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop',
  );
  const [dialog, setDialog] = useState<'preview' | 'send' | 'template'>();
  const [blockId, setBlockId] = useState<string>();
  const [note, setNote] = useState('');
  const route = issuePath(issue.id);
  const location = useRoute();
  const deliveryOpen =
    new URL(location, window.location.origin).searchParams.get('view') ===
    'delivery';
  const canOpenDelivery = !readOnly;
  const audiences = useStudioData('audiences');
  const settings = useStudioData('settings');
  const showAssistant =
    settings.data?.assistantProvider === 'openai' &&
    settings.data.assistantEnabled !== false;
  const activeScreen =
    screen === 'assistant' && !showAssistant ? 'edit' : screen;
  const audienceId = issue.audienceId || settings.data?.defaultAudienceId || '';
  const audience = audiences.data?.find((list) => list.id === audienceId);
  const back = issue.flowId ? flowPath(issue.flowId) : '/studio/mail';
  usePageTitle(issue.subject || 'Untitled issue');
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        readOnly ||
        event.defaultPrevented
      )
        return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        void draft.flush().catch(() => undefined);
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest(
          'input, textarea, select, [contenteditable], dialog[open]',
        )
      )
        return;
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        draft.restore(key === 'y' || event.shiftKey ? 'redo' : 'undo');
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [draft.flush, draft.restore, readOnly]);
  return (
    <>
      <Link
        className="text-link back-link"
        href={back}
        onClick={(event) => {
          if (
            readOnly ||
            draft.saveState === 'saved' ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.shiftKey
          )
            return;
          event.preventDefault();
          void draft
            .flush()
            .then(() => navigate(back))
            .catch(() => undefined);
        }}
      >
        <ArrowLeft size={16} aria-hidden="true" />
        {issue.flowId ? 'Back to flow' : 'All campaigns'}
      </Link>
      <div className="editor-heading">
        <div>
          <div className="editor-meta">
            <CampaignStatus issue={issue} />
            <span className="save-state" role="status">
              {draft.saveState === 'saved' && (
                <Check size={14} aria-hidden="true" />
              )}
              {
                {
                  saved: 'Saved',
                  unsaved: 'Unsaved changes',
                  saving: 'Saving…',
                  error: 'Save failed',
                }[draft.saveState]
              }
            </span>
          </div>
          <h1>{issue.subject || 'Untitled issue'}</h1>
        </div>
        <div className="heading-actions">
          <Button onClick={() => setDialog('preview')}>
            <Eye size={17} aria-hidden="true" />
            Preview
          </Button>
          {canOpenDelivery && (
            <Button
              variant={hasReport ? 'secondary' : 'primary'}
              onClick={() => setDialog('send')}
            >
              <Send size={16} aria-hidden="true" />
              {issue.flowId || hasReport
                ? 'Send test'
                : issue.status === 'scheduled'
                  ? 'Manage send'
                  : 'Review & send'}
            </Button>
          )}
          {hasReport && !issue.flowId && (
            <Link className="button button--primary" href={route + '/report'}>
              Delivery results <ArrowRight size={16} aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
      <div className="toolbar editor-toolbar">
        <nav className="tabs" aria-label="Issue workspace">
          {(['edit', 'design', 'assistant'] as const)
            .filter((section) => section !== 'assistant' || showAssistant)
            .map((section) => (
              <button
                type="button"
                key={section}
                aria-pressed={activeScreen === section}
                onClick={() => {
                  setScreen(section);
                  if (section === 'assistant') setBlockId(undefined);
                }}
              >
                {section === 'assistant' && (
                  <Sparkles size={15} aria-hidden="true" />
                )}
                {section === 'edit'
                  ? 'Compose'
                  : section.charAt(0).toUpperCase() + section.slice(1)}
              </button>
            ))}
        </nav>
        <div className="editor-segment" role="group" aria-label="Canvas width">
          {(['desktop', 'mobile'] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={device === value}
              onClick={() => setDevice(value)}
            >
              {value === 'desktop' ? 'Desktop' : 'Mobile'}
            </button>
          ))}
        </div>
        {!readOnly && (
          <div className="row-actions">
            <IconButton
              label="Undo"
              disabled={!draft.historyCount.undo}
              onClick={() => draft.restore('undo')}
            >
              <Undo2 size={17} />
            </IconButton>
            <IconButton
              label="Redo"
              disabled={!draft.historyCount.redo}
              onClick={() => draft.restore('redo')}
            >
              <Redo2 size={17} />
            </IconButton>
            <Button variant="quiet" onClick={() => setDialog('template')}>
              Save as template
            </Button>
            <Button
              onClick={() => void draft.flush().catch(() => undefined)}
              disabled={draft.saveState === 'saving'}
            >
              Save now
            </Button>
          </div>
        )}
      </div>
      <Feedback error={draft.saveError} note={draft.conflict || note} />
      {issue.deliveryDetail && <Feedback note={issue.deliveryDetail} />}
      {activeScreen !== 'assistant' && (
        <Blocks
          issue={issue}
          settings={settings.data}
          readOnly={readOnly}
          mobile={device === 'mobile'}
          onChange={(change, key) =>
            draft.change(
              (current) => ({ ...current, content: change(current.content) }),
              key,
            )
          }
          onAssist={
            showAssistant
              ? (id) => {
                  setBlockId(id);
                  setScreen('assistant');
                }
              : undefined
          }
          aside={
            activeScreen === 'design' ? (
              <Design
                issue={issue}
                readOnly={readOnly}
                device={device}
                onChange={(patch, key) =>
                  draft.change((current) => ({ ...current, ...patch }), key)
                }
              />
            ) : (
              <aside className="editor-aside" aria-label="Inbox details">
                <section className="panel stack audience-card">
                  <h2>Recipients</h2>
                  <Select
                    label="Audience"
                    value={audienceId}
                    disabled={
                      hasReport ||
                      !!issue.flowId ||
                      !!issue.inactivityDays ||
                      !audiences.data
                    }
                    onChange={(choice) =>
                      draft.change(
                        (current) => ({
                          ...current,
                          audienceId: choice,
                        }),
                        'audience',
                      )
                    }
                  >
                    <Option value="" disabled>
                      Choose an audience
                    </Option>
                    {audiences.data?.map((list) => (
                      <Option key={list.id} value={list.id}>
                        {list.name}
                      </Option>
                    ))}
                  </Select>
                  {audiences.error && (
                    <LoadError
                      error={audiences.error}
                      retry={audiences.refresh}
                    />
                  )}
                  {audience && (
                    <div className="contact-total">
                      <span>Confirmed contacts</span>
                      <strong>{audience.subscribed}</strong>
                    </div>
                  )}
                </section>
                <section className="panel stack">
                  <h2>Inbox details</h2>
                  <div className="mini-envelope">
                    <small>{settings.data?.senderName || 'LeapNews'}</small>
                    <strong>{issue.subject || 'Untitled campaign'}</strong>
                    <span>{issue.preheader}</span>
                  </div>
                  <Field
                    label="Preview text"
                    hint={(issue.preheader?.length ?? 0) + '/150 characters'}
                  >
                    <textarea
                      rows={4}
                      maxLength={150}
                      value={issue.preheader ?? ''}
                      readOnly={readOnly}
                      onChange={(event) =>
                        draft.change(
                          (current) => ({
                            ...current,
                            preheader: event.target.value,
                          }),
                          'preheader',
                        )
                      }
                    />
                  </Field>
                </section>
                <details className="panel tokens">
                  <summary>Personalization fields</summary>
                  <p>
                    Use a reader’s name with a fallback, for example{' '}
                    <code>{'{{ first_name | friend }}'}</code>.
                  </p>
                  <ul>
                    {['first_name', 'last_name', 'email'].map((key) => (
                      <li key={key}>
                        <code>{'{{ ' + key + ' }}'}</code>
                      </li>
                    ))}
                  </ul>
                </details>
              </aside>
            )
          }
        />
      )}

      {activeScreen === 'assistant' && settings.data && (
        <Assistant
          issue={issue}
          settings={settings.data}
          prepareIssue={draft.flush}
          blockId={blockId}
          readOnly={readOnly}
          onClearTarget={() => setBlockId(undefined)}
          onApply={(starting, proposal) => {
            draft.change((current) => ({
              ...current,
              ...authored(reconcile(starting, proposal, current)),
            }));
            setNote('Assistant changes applied.');
          }}
          onUndo={() => draft.restore('undo')}
          undoable={draft.historyCount.undo > 0}
        />
      )}
      {dialog === 'preview' && (
        <Preview
          issue={issue}
          startingDevice={device}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === 'template' && (
        <SaveTemplate
          issue={issue}
          flush={draft.flush}
          onClose={() => setDialog(undefined)}
          onSaved={(name) => {
            setNote('Template “' + name + '” saved.');
            setDialog(undefined);
          }}
        />
      )}
      {(dialog === 'send' || (deliveryOpen && canOpenDelivery)) && (
        <SendDialog
          issue={issue}
          flush={draft.flush}
          onUpdated={draft.synchronize}
          onClose={() => {
            setDialog(undefined);
            if (deliveryOpen) navigate(route, { replace: true });
          }}
        />
      )}
    </>
  );
}

function SaveTemplate({
  issue,
  flush,
  onClose,
  onSaved,
}: {
  issue: Issue;
  flush: () => Promise<Issue>;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const action = useAction();
  const { request } = useWorkspaceApi();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  return (
    <Modal title="Save as template" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            await flush();
            const template = await request<Template>('/api/templates', 'POST', {
              issueId: issue.id,
              name,
              description,
            });
            onSaved(template.name);
          });
        }}
      >
        <Field label="Template name">
          <input
            required
            maxLength={90}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Description">
          <textarea
            rows={3}
            maxLength={240}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Feedback error={action.error} />
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={action.busy}>
            {action.busy ? 'Saving…' : 'Save template'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Preview({
  issue,
  startingDevice,
  onClose,
}: {
  issue: Issue;
  startingDevice: 'desktop' | 'mobile';
  onClose: () => void;
}) {
  const { request } = useWorkspaceApi();
  const [device, setDevice] = useState(startingDevice);
  const [recipient, setRecipient] = useState({
    firstName: 'Avery',
    lastName: 'Park',
    email: 'avery@example.test',
  });
  const result = useData(
    () =>
      request<{ html: string }>('/api/preview', 'POST', { issue, recipient }),
    JSON.stringify({ issue, recipient }),
  );
  return (
    <Modal title="Issue preview" onClose={onClose} wide>
      <div className="stack">
        <div className="toolbar preview-toolbar">
          <div className="segmented" aria-label="Preview device">
            <Button
              variant="quiet"
              aria-pressed={device === 'desktop'}
              onClick={() => setDevice('desktop')}
            >
              <Monitor size={16} aria-hidden="true" />
              Desktop
            </Button>
            <Button
              variant="quiet"
              aria-pressed={device === 'mobile'}
              onClick={() => setDevice('mobile')}
            >
              <Smartphone size={16} aria-hidden="true" />
              Mobile
            </Button>
          </div>
          <span className="muted">
            {device === 'desktop' ? 'Desktop width' : '390 px wide'}
          </span>
        </div>
        <details className="disclosure">
          <summary>Preview as a sample reader</summary>
          <div className="form-grid">
            <Field label="Sample first name">
              <input
                value={recipient.firstName}
                onChange={(event) =>
                  setRecipient({ ...recipient, firstName: event.target.value })
                }
              />
            </Field>
            <Field label="Sample last name">
              <input
                value={recipient.lastName}
                onChange={(event) =>
                  setRecipient({ ...recipient, lastName: event.target.value })
                }
              />
            </Field>
            <Field label="Sample email">
              <input
                type="email"
                value={recipient.email}
                onChange={(event) =>
                  setRecipient({ ...recipient, email: event.target.value })
                }
              />
            </Field>
          </div>
        </details>
        {result.error && (
          <LoadError error={result.error} retry={result.refresh} />
        )}
        {result.loading && !result.data && <Pending label="Rendering issue…" />}
        {result.data && (
          <div className="preview-stage">
            <iframe
              title={
                device === 'desktop'
                  ? 'Desktop email preview'
                  : 'Mobile email preview'
              }
              className={'email-frame email-frame--' + device}
              srcDoc={result.data.html}
              sandbox=""
            />
          </div>
        )}
      </div>
    </Modal>
  );
}
