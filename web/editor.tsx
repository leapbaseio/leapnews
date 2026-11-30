import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Monitor,
  Redo2,
  Send,
  Smartphone,
  Undo2,
} from 'lucide-react';
import type { Issue, Template } from '../shared/model';
import { authored, reconcile, same, useWorkspaceApi } from './api';
import { useStudioData } from './studio-data';
import { useDraft } from './draft';
import { Assistant } from './editor-assistant';
import { Blocks } from './editor-blocks';
import { Design } from './editor-design';
import { SendDialog } from './delivery';
import { flowPath, issuePath, usePageTitle } from './publication';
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

export function Editor({
  id,
  navigation,
}: {
  id: string;
  navigation: ReactNode;
}) {
  const { getIssue } = useWorkspaceApi();
  const result = useData(() => getIssue(id), id);
  if (result.error && !result.data)
    return <LoadError error={result.error} retry={result.refresh} />;
  if (!result.data) return <Pending label="Opening issue…" />;
  return (
    <IssueEditor
      key={result.data.id}
      seed={result.data}
      navigation={navigation}
    />
  );
}

function IssueEditor({
  seed,
  navigation,
}: {
  seed: Issue;
  navigation: ReactNode;
}) {
  const navigate = useWorkspaceNavigate();
  const draft = useDraft(seed);
  const { issue } = draft;
  const readOnly = issue.status === 'sending';
  const hasReport = ['sending', 'sent', 'failed'].includes(issue.status);
  const [preview, setPreview] = useState(false);
  const [pane, setPane] = useState<'canvas' | 'chat' | 'design'>('canvas');
  const [device, setDevice] = useState<'desktop' | 'mobile'>(() =>
    window.matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop',
  );
  const [dialog, setDialog] = useState<'send' | 'template'>();
  const [targets, setTargets] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const route = issuePath(issue.id);
  const location = useRoute();
  const deliveryOpen =
    new URL(location, window.location.origin).searchParams.get('view') ===
    'delivery';
  const canOpenDelivery = !readOnly;
  const settings = useStudioData('settings');
  const canAssist =
    !!settings.data?.assistantProvider &&
    settings.data.assistantEnabled !== false &&
    !!settings.data.assistantAvailable;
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
    <div className="issue-editor" data-pane={pane}>
      <header className="issue-bar">
        <div className="issue-identity">
          {navigation}
          <Link
            href={back}
            className="icon-button"
            aria-label={issue.flowId ? 'Back to flow' : 'All campaigns'}
            title={issue.flowId ? 'Back to flow' : 'All campaigns'}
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
            <ArrowLeft size={16} />
          </Link>
          <span className="issue-kind">{issue.flowId ? 'Flow' : 'Mail'}</span>
          <h1 title={issue.subject}>{issue.subject || 'Untitled issue'}</h1>
          <span className="save-state" role="status">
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
        <div className="issue-actions">
          <div className="editor-history">
            <IconButton
              label="Undo"
              disabled={readOnly || !draft.historyCount.undo}
              onClick={() => draft.restore('undo')}
            >
              <Undo2 size={16} />
            </IconButton>
            <IconButton
              label="Redo"
              disabled={readOnly || !draft.historyCount.redo}
              onClick={() => draft.restore('redo')}
            >
              <Redo2 size={16} />
            </IconButton>
          </div>
          <div
            className="editor-segment device-toggle"
            role="group"
            aria-label="Canvas width"
          >
            <IconButton
              label="Desktop"
              aria-pressed={device === 'desktop'}
              onClick={() => setDevice('desktop')}
            >
              <Monitor size={16} />
            </IconButton>
            <IconButton
              label="Mobile"
              aria-pressed={device === 'mobile'}
              onClick={() => setDevice('mobile')}
            >
              <Smartphone size={16} />
            </IconButton>
          </div>
          {!readOnly && (
            <Button
              variant="quiet"
              aria-label="Save as template"
              onClick={() => setDialog('template')}
            >
              Save as…
            </Button>
          )}
          {canOpenDelivery && (
            <Button variant="primary" onClick={() => setDialog('send')}>
              <Send size={14} />
              {issue.flowId || hasReport
                ? 'Send test'
                : issue.status === 'scheduled'
                  ? 'Manage send'
                  : 'Send'}
            </Button>
          )}
          {hasReport && !issue.flowId && (
            <Link className="button button--secondary" href={route + '/report'}>
              Delivery results <ArrowRight size={14} />
            </Link>
          )}
          <div
            className="editor-segment mode-toggle"
            role="group"
            aria-label="Editor mode"
          >
            <button
              type="button"
              aria-pressed={!preview}
              onClick={() => {
                setPreview(false);
                setPane('canvas');
              }}
            >
              Edit
            </button>
            <button
              type="button"
              aria-pressed={preview}
              onClick={() => {
                setPreview(true);
                setPane('canvas');
              }}
            >
              Preview
            </button>
          </div>
        </div>
      </header>
      <Feedback error={draft.saveError} note={draft.conflict || note} />
      {draft.saveError && (
        <Button onClick={() => void draft.flush().catch(() => undefined)}>
          Retry save
        </Button>
      )}
      {issue.deliveryDetail && <Feedback note={issue.deliveryDetail} />}
      <nav className="editor-pane-tabs" aria-label="Editor panels">
        {(['chat', 'canvas', 'design'] as const).map((tab) => (
          <button
            type="button"
            key={tab}
            aria-pressed={pane === tab}
            onClick={() => setPane(tab)}
          >
            {tab === 'chat'
              ? 'Assistant'
              : tab === 'canvas'
                ? 'Canvas'
                : 'Design'}
          </button>
        ))}
      </nav>
      <div className="editor-layout">
        <div className="editor-chat-rail">
          {settings.data ? (
            <Assistant
              issue={issue}
              settings={settings.data}
              readOnly={readOnly}
              targets={targets}
              onRemoveTarget={(id) =>
                setTargets((items) => items.filter((item) => item !== id))
              }
              prepareIssue={draft.flush}
              synchronize={draft.synchronize}
              onApply={(starting, proposal) =>
                draft.change((current) => {
                  if (current.status === 'sending') return current;
                  const updated = authored(
                    reconcile(starting, current, proposal),
                  );
                  if (!same(authored(starting), authored(current)))
                    setNote(
                      'Kept the author edits made while the assistant was responding.',
                    );
                  return { ...current, ...updated };
                })
              }
            />
          ) : settings.error ? (
            <LoadError error={settings.error} retry={settings.refresh} />
          ) : (
            <Pending label="Opening assistant…" />
          )}
        </div>
        <div
          className="editor-center"
          style={
            {
              '--email-width': issue.theme.width + 'px',
            } as React.CSSProperties
          }
        >
          {preview ? (
            <Preview issue={issue} device={device} />
          ) : (
            <div className="editor-document" data-device={device}>
              <section className="editor-envelope" aria-label="Inbox details">
                <div>
                  <span>Subject</span>
                  <strong>{issue.subject || 'Untitled issue'}</strong>
                </div>
                <label>
                  <span>Preview text</span>
                  <input
                    value={issue.preheader ?? ''}
                    readOnly={readOnly}
                    placeholder="Shown after the subject in the inbox"
                    maxLength={150}
                    onChange={(e) =>
                      draft.change(
                        (current) => ({
                          ...current,
                          preheader: e.target.value,
                        }),
                        'preheader',
                      )
                    }
                  />
                </label>
                <p>
                  Personalize text with <code>{'{{first_name|there}}'}</code>,{' '}
                  <code>{'{{last_name}}'}</code> or <code>{'{{email}}'}</code>.
                  Preview uses a sample reader.
                </p>
              </section>
              <Blocks
                issue={issue}
                settings={settings.data}
                readOnly={readOnly}
                mobile={device === 'mobile'}
                onChange={(change, key) =>
                  draft.change(
                    (current) => ({
                      ...current,
                      content: change(current.content),
                    }),
                    key,
                  )
                }
                onAssist={
                  canAssist
                    ? (id) => {
                        setTargets((ids) =>
                          ids.includes(id) ? [...ids] : [...ids, id],
                        );
                        setPane('chat');
                      }
                    : undefined
                }
              />
            </div>
          )}
        </div>
        <aside className="editor-design-rail" aria-label="Design inspector">
          <Design
            issue={issue}
            device={device}
            readOnly={readOnly}
            onChange={(patch, key) =>
              draft.change((current) => ({ ...current, ...patch }), key)
            }
          />
        </aside>
      </div>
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
    </div>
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
  const [name, setName] = useState(issue.subject.slice(0, 90));
  const nameInput = useRef<HTMLInputElement>(null);
  return (
    <Modal title="Save as template" onClose={onClose} initialFocus={nameInput}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const saved = await flush();
            const template = await request<Template>('/api/templates', 'POST', {
              issueId: issue.id,
              revision: saved.revision,
              name,
            });
            onSaved(template.name);
          });
        }}
      >
        <Field label="Template name">
          <input
            ref={nameInput}
            required
            maxLength={90}
            value={name}
            onChange={(event) => setName(event.target.value)}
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
  device,
}: {
  issue: Issue;
  device: 'desktop' | 'mobile';
}) {
  const { request } = useWorkspaceApi();
  const recipient = {
    firstName: 'Avery',
    lastName: 'Park',
    email: 'avery@example.test',
  };
  const result = useData(
    () =>
      request<{ html: string }>('/api/preview', 'POST', {
        issue,
        recipient,
        device,
      }),
    device + JSON.stringify(authored(issue)),
  );
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);
  return (
    <section
      className="editor-preview"
      aria-label="Issue preview"
      data-device={device}
    >
      {result.error && (
        <LoadError error={result.error} retry={result.refresh} />
      )}
      {!result.data && !result.error && <Pending label="Rendering issue…" />}
      {result.data && (
        <iframe
          ref={frame}
          sandbox="allow-same-origin"
          title={
            (device === 'mobile' ? 'Mobile' : 'Desktop') + ' email preview'
          }
          srcDoc={result.data.html}
          onLoad={() => {
            observer.current?.disconnect();
            const element = frame.current;
            const body = element?.contentDocument?.body;
            if (!element || !body) return;
            observer.current = new ResizeObserver(() => {
              element.style.height =
                Math.ceil(body.getBoundingClientRect().height) + 'px';
            });
            observer.current.observe(body);
          }}
        />
      )}
    </section>
  );
}
