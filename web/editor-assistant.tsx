import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUp, GitBranch, ImagePlus, Plus, Sparkles, X } from 'lucide-react';
import {
  Button as MenuButton,
  Menu,
  MenuItem,
  MenuTrigger,
  Popover,
} from 'react-aria-components';
import type { GitHubSource, Issue, Settings } from '../shared/model';
import { localPath, useWorkspaceApi } from './api';
import {
  Feedback,
  IconButton,
  Link,
  LoadError,
  useAction,
  useData,
} from './ui';

type Turn = { id: string; prompt: string; reply: string; sources: string[] };
type Response = Turn & { operation: string; issue: Issue; latestIssue?: Issue };
type Props = {
  issue: Issue;
  settings: Settings;
  readOnly: boolean;
  targets: string[];
  onRemoveTarget: (id: string) => void;
  prepareIssue: () => Promise<Issue>;
  synchronize: (remote: Issue) => void;
  onApply: (starting: Issue, proposal: Issue) => void;
};

export function Assistant({
  issue,
  settings,
  readOnly,
  targets,
  onRemoveTarget,
  prepareIssue,
  synchronize,
  onApply,
}: Props) {
  const { api, request } = useWorkspaceApi();
  const history = useData(
    () => api<Turn[]>('/api/issues/' + localPath(issue.id) + '/assistant'),
    issue.id,
  );
  const hasSource = !!settings.githubSourceRepo && !!settings.githubEnabled;
  const sources = useData(
    () =>
      hasSource ? api<GitHubSource[]>('/api/sources') : Promise.resolve([]),
    String(hasSource),
  );
  const repo = sources.data?.find((source) => source.status === 'connected');
  const [includeRepo, setIncludeRepo] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [attachment, setAttachment] = useState<File>();
  const [alt, setAlt] = useState('');
  const uploaded = useRef<{ file: File; url: string } | null>(null);
  const [lastTurn, setLastTurn] = useState<Turn>();
  const entry = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const action = useAction();
  const unavailable =
    !settings.assistantProvider ||
    !settings.assistantAvailable ||
    settings.assistantEnabled === false;
  const locked = unavailable || readOnly || action.busy;
  const turns = history.data ?? [];
  const transcriptTurns =
    lastTurn && !turns.some((turn) => turn.id === lastTurn.id)
      ? [...turns, lastTurn]
      : turns;
  const blocks = issue.content.blocks.filter((block) =>
    targets.includes(block.id),
  );
  useEffect(() => {
    if (targets.length) entry.current?.focus();
  }, [targets]);
  useEffect(() => {
    if (transcript.current)
      transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [transcriptTurns.length, action.busy]);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (locked || !prompt.trim()) return;
    void action.run(async () => {
      let image;
      if (attachment) {
        if (uploaded.current?.file !== attachment) {
          const data = new FormData();
          data.append('file', attachment);
          const { url } = await api<{ url: string }>('/api/images', {
            method: 'POST',
            body: data,
          });
          uploaded.current = { file: attachment, url };
        }
        image = { url: uploaded.current.url, alt };
      }
      const starting = await prepareIssue();
      const response = await request<Response>('/api/assistant', 'POST', {
        issue: starting,
        prompt: prompt.trim(),
        blockIds: blocks.length ? blocks.map((block) => block.id) : undefined,
        attachment: image,
        sourceIds: includeRepo && repo ? [repo.id] : undefined,
      });
      if (response.latestIssue) synchronize(response.latestIssue);
      if (response.operation !== 'answer') onApply(starting, response.issue);
      setLastTurn(response);
      setPrompt('');
      setAttachment(undefined);
      setAlt('');
      uploaded.current = null;
      history.refresh();
      entry.current?.focus();
    });
  }
  return (
    <section className="editor-chat" aria-label="Editorial assistant">
      <h2>
        <Sparkles size={16} aria-hidden="true" />
        Assistant
      </h2>
      <div
        className="chat-transcript"
        ref={transcript}
        role="log"
        aria-label="Conversation"
      >
        {history.error && (
          <LoadError error={history.error} retry={history.refresh} />
        )}
        {!history.loading && !history.error && !transcriptTurns.length && (
          <div className="chat-empty">
            <Sparkles size={21} />
            <h3>Write with the assistant</h3>
            {unavailable && (
              <p>
                <Link href="/studio/settings/integrations">Connect OpenAI</Link>{' '}
                to chat.
              </p>
            )}
          </div>
        )}
        {transcriptTurns.map((turn) => (
          <div className="chat-turn" key={turn.id}>
            <p className="chat-question">{turn.prompt}</p>
            <p>{turn.reply}</p>
            {turn.sources.length > 0 && (
              <details>
                <summary>Sources</summary>
                {turn.sources.map((source) => (
                  <p key={source}>{source}</p>
                ))}
              </details>
            )}
          </div>
        ))}
        {action.busy && <p role="status">Thinking…</p>}
        <Feedback error={action.error} />
      </div>
      <form className="chat-composer" onSubmit={submit}>
        {blocks.map((block) => (
          <button
            type="button"
            className="chat-context"
            key={block.id}
            disabled={locked}
            onClick={() => onRemoveTarget(block.id)}
            aria-label={
              'Remove block ' +
              (issue.content.blocks.indexOf(block) + 1) +
              ' from context'
            }
          >
            Block {issue.content.blocks.indexOf(block) + 1}
            <X size={12} />
          </button>
        ))}
        {includeRepo && repo && (
          <button
            type="button"
            className="chat-context"
            disabled={locked}
            onClick={() => setIncludeRepo(false)}
          >
            {repo.repo}
            <X size={12} />
          </button>
        )}
        {attachment && (
          <div className="chat-file">
            <button
              type="button"
              className="chat-context"
              disabled={locked}
              onClick={() => {
                setAttachment(undefined);
                setAlt('');
              }}
            >
              {attachment.name}
              <X size={12} />
            </button>
            <input
              aria-label="Attachment alternative text"
              placeholder="Image description"
              value={alt}
              disabled={locked}
              onChange={(e) => setAlt(e.target.value)}
              maxLength={400}
            />
          </div>
        )}
        <textarea
          ref={entry}
          aria-label="Prompt"
          rows={2}
          value={prompt}
          disabled={locked}
          placeholder={
            readOnly
              ? 'Sending in progress'
              : unavailable
                ? 'Connect OpenAI to chat'
                : 'Message the assistant…'
          }
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="chat-buttons">
          <MenuTrigger>
            <MenuButton
              className="icon-button"
              isDisabled={locked}
              aria-label="Add context"
            >
              <Plus size={16} />
            </MenuButton>
            <Popover
              className="control-popover chat-menu"
              placement="top start"
            >
              <Menu
                aria-label="Add context"
                onAction={(key) => {
                  if (key === 'image') file.current?.click();
                  else setIncludeRepo(true);
                }}
              >
                <MenuItem id="image">
                  <ImagePlus size={14} />
                  Attach image
                </MenuItem>
                {repo && !includeRepo && (
                  <MenuItem id="repo">
                    <GitBranch size={14} />
                    Include recent commits
                  </MenuItem>
                )}
              </Menu>
            </Popover>
          </MenuTrigger>
          <IconButton
            label="Send message"
            type="submit"
            disabled={locked || !prompt.trim()}
          >
            <ArrowUp size={16} />
          </IconButton>
        </div>
        <input
          hidden
          ref={file}
          type="file"
          aria-label="Attach an image"
          accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
          onChange={(e) => {
            setAttachment(e.target.files?.[0]);
            setAlt('');
            e.target.value = '';
            entry.current?.focus();
          }}
        />
      </form>
    </section>
  );
}
