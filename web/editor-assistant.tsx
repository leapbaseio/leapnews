import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { GitHubSource, Issue, Settings } from '../shared/model';
import { api, localPath, request } from './api';
import {
  Button,
  Feedback,
  Field,
  LoadError,
  Pending,
  useAction,
  useData,
} from './ui';

type Reply = {
  id: string;
  prompt: string;
  reply: string;
  sources: string[];
  operation: string;
  createdAt: string;
};
type Proposal = {
  reply: string;
  issue: Issue;
  sources: string[];
  blockIds: string[];
  operation: string;
};

export function Assistant({
  issue,
  settings,
  prepareIssue,
  blockId,
  readOnly,
  onClearTarget,
  onApply,
  onUndo,
  undoable,
}: {
  issue: Issue;
  settings: Settings;
  prepareIssue: () => Promise<Issue>;
  blockId?: string;
  readOnly: boolean;
  onClearTarget: () => void;
  onApply: (starting: Issue, proposal: Issue) => void;
  onUndo: () => void;
  undoable: boolean;
}) {
  const history = useData(
    () => api<Reply[]>('/api/issues/' + localPath(issue.id) + '/assistant'),
    issue.id,
  );
  const canUseGitHub =
    settings.assistantProvider === 'openai' &&
    !!settings.githubSourceRepo &&
    settings.githubEnabled === true;
  const githubSources = useData(
    () =>
      canUseGitHub ? api<GitHubSource[]>('/api/sources') : Promise.resolve([]),
    String(canUseGitHub),
  );
  const action = useAction();
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState('');
  const [includeGitHub, setIncludeGitHub] = useState(false);
  const [selection, setSelection] = useState<string[] | undefined>(() =>
    blockId ? [blockId] : undefined,
  );
  const [file, setFile] = useState<File>();
  const [uploaded, setUploaded] = useState<{ file: File; url: string }>();
  const [insertImage, setInsertImage] = useState(false);
  const [alt, setAlt] = useState('');
  const [candidate, setCandidate] = useState<{
    starting: Issue;
    proposal: Proposal;
  }>();
  const [applied, setApplied] = useState(false);
  useEffect(() => {
    if (blockId) setSelection([blockId]);
  }, [blockId]);
  const selected = selection?.filter((id) =>
    issue.content.blocks.some((block) => block.id === id),
  );
  const chosen = new Set(selected);
  const openAI = settings.assistantProvider === 'openai';
  const githubSource = canUseGitHub
    ? githubSources.data?.find((source) => source.status === 'connected')
    : undefined;
  const unavailable =
    settings.assistantEnabled === false ||
    settings.assistantAvailable === false;
  const disabled = action.busy || readOnly || unavailable;
  const answerOnly = candidate?.proposal.operation === 'answer';
  const proposalBlocks = candidate?.proposal.issue.content.blocks.filter(
    (block) =>
      !candidate.proposal.blockIds.length ||
      candidate.proposal.blockIds.includes(block.id) ||
      !candidate.starting.content.blocks.some(
        (original) => original.id === block.id,
      ),
  );
  return (
    <div className="assistant-grid">
      <section className="panel stack">
        <div className="section-heading">
          <div>
            <h2>
              <Sparkles size={18} aria-hidden="true" /> Editorial assistant
            </h2>
            <p>
              {openAI
                ? 'Draft, revise, or adjust issue design with OpenAI.'
                : 'Draft, revise, or adjust issue design with the simulated assistant.'}
            </p>
          </div>
        </div>
        {unavailable && (
          <Feedback error="The assistant is unavailable. Check its connection in Settings." />
        )}
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(async () => {
              let attachment: { url: string; alt: string } | undefined;
              if (file) {
                let url = uploaded?.file === file ? uploaded.url : '';
                if (!url) {
                  const form = new FormData();
                  form.append('file', file);
                  ({ url } = await api<{ url: string }>('/api/images', {
                    method: 'POST',
                    body: form,
                  }));
                  setUploaded({ file, url });
                }
                attachment = { url, alt };
              }
              const starting = openAI ? await prepareIssue() : issue;
              const proposal = await request<Proposal>(
                '/api/assistant',
                'POST',
                {
                  issue: starting,
                  prompt,
                  mode: mode || undefined,
                  blockIds: selected,
                  sourceIds:
                    githubSource && includeGitHub
                      ? [githubSource.id]
                      : undefined,
                  attachment,
                  insertImage: Boolean(attachment && insertImage),
                },
              );
              setCandidate({ starting, proposal });
              setApplied(false);
              setPrompt('');
              history.refresh();
            });
          }}
        >
          <Field label="Request type">
            <select
              value={mode}
              onChange={(event) => setMode(event.target.value)}
            >
              <option value="">Choose from prompt</option>
              <option value="draft">Draft an issue</option>
              <option value="rewrite">Revise copy</option>
              <option value="design">Adjust design</option>
              <option value="subject">Suggest a subject</option>
              <option value="preheader">Write preview text</option>
            </select>
          </Field>
          {issue.content.blocks.length > 0 && (
            <fieldset className="plain-fieldset stack" disabled={disabled}>
              <legend>Blocks to edit</legend>
              {issue.content.blocks.map((block, index) => (
                <label key={block.id} className="check">
                  <input
                    type="checkbox"
                    checked={chosen.has(block.id)}
                    onChange={(event) =>
                      setSelection(
                        event.target.checked
                          ? [...chosen, block.id]
                          : [...chosen].filter((id) => id !== block.id),
                      )
                    }
                  />
                  <span>
                    Block {index + 1} · {block.kind}
                    {block.text
                      ? ' · ' + block.text.replace(/\s+/g, ' ').slice(0, 72)
                      : ''}
                  </span>
                </label>
              ))}
              {chosen.size > 0 && (
                <div>
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setSelection([]);
                      onClearTarget();
                    }}
                  >
                    Clear block targets
                  </Button>
                </div>
              )}
            </fieldset>
          )}
          <Field
            label="Prompt"
            hint={
              openAI
                ? 'Include any release notes or facts you want the assistant to use.'
                : 'For a source-grounded draft, ask for an issue about activity in your configured repositories.'
            }
          >
            <textarea
              required
              rows={5}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="What would you like to change?"
            />
          </Field>
          {canUseGitHub && githubSources.error && (
            <LoadError
              error={githubSources.error}
              retry={githubSources.refresh}
            />
          )}
          {githubSource && (
            <div className="stack">
              <label className="check">
                <input
                  type="checkbox"
                  checked={includeGitHub}
                  disabled={disabled}
                  onChange={(event) => setIncludeGitHub(event.target.checked)}
                />
                Include recent commits from {githubSource.repo} (
                {githubSource.branch})
              </label>
              <p className="muted">
                Share up to five commit subjects, dates and SHAs with OpenAI for
                this proposal.
              </p>
            </div>
          )}
          <Field
            label="Attach an image"
            hint="Place the image in a proposal with your own alternative text."
          >
            <input
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
              disabled={disabled}
              onChange={(event) => {
                setFile(event.target.files?.[0]);
                setUploaded(undefined);
              }}
            />
          </Field>
          {file && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={insertImage}
                  disabled={disabled}
                  onChange={(event) => setInsertImage(event.target.checked)}
                />
                Insert image in proposal
              </label>
              <Field label="Attachment alternative text">
                <input
                  value={alt}
                  maxLength={400}
                  disabled={disabled}
                  onChange={(event) => setAlt(event.target.value)}
                />
              </Field>
            </>
          )}
          <div>
            <Button variant="primary" type="submit" disabled={disabled}>
              <Sparkles size={16} aria-hidden="true" />
              {action.busy ? 'Preparing a suggestion…' : 'Ask assistant'}
            </Button>
          </div>
        </form>
        <Feedback error={action.error} />
        {candidate && (
          <article className="proposal stack">
            <h3>{answerOnly ? 'Assistant reply' : 'Proposed changes'}</h3>
            <p>{candidate.proposal.reply}</p>
            {!answerOnly && (
              <details className="disclosure">
                <summary>Review suggestion</summary>
                <div className="stack">
                  <p>
                    <strong>{candidate.proposal.issue.subject}</strong>
                  </p>
                  {candidate.proposal.issue.preheader && (
                    <p>{candidate.proposal.issue.preheader}</p>
                  )}
                  {proposalBlocks?.map((item) =>
                    item.kind === 'image' && item.url ? (
                      <p key={item.id}>
                        <img src={item.url} alt={item.alt ?? ''} width={160} />
                      </p>
                    ) : (
                      item.text && <p key={item.id}>{item.text}</p>
                    ),
                  )}
                  {candidate.proposal.sources.length > 0 && (
                    <ul>
                      {candidate.proposal.sources.map((source) => (
                        <li key={source}>{source}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
            )}
            {applied ? (
              <div className="row-actions">
                <span>Applied to issue</span>
                <Button
                  onClick={() => {
                    onUndo();
                    setApplied(false);
                  }}
                  disabled={!undoable}
                >
                  Undo assistant change
                </Button>
              </div>
            ) : (
              <div className="actions">
                <Button onClick={() => setCandidate(undefined)}>Dismiss</Button>
                {!answerOnly && (
                  <Button
                    variant="primary"
                    disabled={readOnly}
                    onClick={() => {
                      onApply(candidate.starting, candidate.proposal.issue);
                      setApplied(true);
                    }}
                  >
                    Apply changes
                  </Button>
                )}
              </div>
            )}
          </article>
        )}
      </section>
      <section className="panel stack">
        <h2>Conversation</h2>
        {history.error && (
          <LoadError error={history.error} retry={history.refresh} />
        )}
        {history.loading && !history.data && (
          <Pending label="Loading conversation…" />
        )}
        {history.data?.length === 0 && (
          <p className="muted">
            Requests and responses for this issue appear here.
          </p>
        )}
        <ol className="assistant-history">
          {history.data?.map((turn) => (
            <li key={turn.id}>
              <strong>{turn.prompt}</strong>
              <p>{turn.reply}</p>
              {turn.sources.length > 0 && (
                <small>{turn.sources.join(' · ')}</small>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
