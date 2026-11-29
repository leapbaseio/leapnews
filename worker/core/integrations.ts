import type { GitHubSource, Issue } from '../../shared/model';
import { githubSourcesConfig, readGitHubCommits } from '../provider/github';
import {
  openAIConfig,
  proposeWithOpenAI,
  type EditorialOperation,
} from '../provider/openai';
import { liveMail } from '../provider/resend';
import { applyContacts, type ImportedContact } from './csv';
import { getNow, getSettings, requireIssue } from './store';
import {
  cleanContent,
  cleanTheme,
  CoreError,
  field,
  line,
  mobileTheme,
  object,
  subjectFrom,
} from './values';

interface SourceRow {
  id: string;
  repo: string;
  branch: string;
}
type SourceState = GitHubSource['status'];

function sourceState(source: SourceRow, connected: boolean): SourceState {
  if (!connected) return 'disconnected';
  const name = source.repo.split('/')[1];
  if (/(?:^|[-_.])(?:private|restricted)(?:$|[-_.])/.test(name))
    return 'private';
  if (/(?:^|[-_.])(?:offline|unavailable|missing)(?:$|[-_.])/.test(name))
    return 'unavailable';
  return 'connected';
}

export async function listSources(db: D1Database): Promise<GitHubSource[]> {
  const settings = await getSettings(db);
  const live = liveMail();
  if (live) {
    const github = githubSourcesConfig(live);
    if (!github) return [];
    const { results } = await db
      .prepare('SELECT id,repo,branch FROM sources WHERE repo = ?')
      .bind(github.repo)
      .all<SourceRow>();
    return results.map((source) => ({
      ...source,
      status: settings.githubEnabled ? 'connected' : 'disconnected',
    }));
  }
  const { results } = await db
    .prepare('SELECT id,repo,branch FROM sources ORDER BY rowid')
    .all<SourceRow>();
  return results.map((source) => ({
    ...source,
    status: sourceState(source, settings.githubEnabled),
  }));
}

export async function addSource(
  db: D1Database,
  input: Record<string, unknown>,
) {
  let repo = field(input.repo, 300)
    .replace(/\/$/, '')
    .replace(/\.git$/i, '');
  if (/^https?:/i.test(repo)) {
    try {
      const parsed = new URL(repo);
      if (
        parsed.hostname.toLowerCase() !== 'github.com' ||
        parsed.search ||
        parsed.hash ||
        parsed.username ||
        parsed.password ||
        parsed.port
      ) {
        throw new Error('Unsupported repository URL');
      }
      repo = parsed.pathname.slice(1);
    } catch {
      throw new CoreError('Enter a GitHub owner/repository or repository URL.');
    }
  }
  if (
    !/^[a-z\d](?:[a-z\d-]{0,38})\/[a-z\d_.-]{1,100}$/i.test(repo) ||
    /\/(?:\.|\.\.)$/.test(repo)
  ) {
    throw new CoreError('Enter a GitHub owner/repository or repository URL.');
  }
  repo = repo.toLowerCase();
  const branch = field(input.branch, 100) || 'main';
  if (
    !/^[a-z\d][a-z\d/._-]*$/i.test(branch) ||
    branch.includes('..') ||
    branch.endsWith('/')
  )
    throw new CoreError('Enter a valid branch name.');
  const live = liveMail();
  const settings = await getSettings(db);
  if (live) {
    const github = githubSourcesConfig(live);
    if (!github || github.repo !== repo)
      throw new CoreError('Choose the repository assigned to the GitHub App.');
    if (!settings.githubEnabled)
      throw new CoreError('Enable GitHub Sources in Settings first.', 503);
    await readGitHubCommits(github, branch, 1);
  }
  const saved = await db
    .prepare(
      `INSERT INTO sources(id,repo,branch,created_at)
    SELECT ?,?,?,now FROM pilot_clock WHERE id = 1 AND (SELECT count(*) FROM sources) < 10
    ON CONFLICT(repo) DO NOTHING RETURNING id,repo,branch`,
    )
    .bind(crypto.randomUUID(), repo, branch)
    .first<SourceRow>();
  if (!saved) {
    if (
      await db
        .prepare('SELECT id FROM sources WHERE repo = ?')
        .bind(repo)
        .first()
    ) {
      throw new CoreError('This repository is already connected.', 409);
    }
    throw new CoreError('Connect up to ten repositories.', 409);
  }
  return {
    ...saved,
    status: live ? 'connected' : sourceState(saved, settings.githubEnabled),
  };
}

export async function removeSource(db: D1Database, id: string) {
  const live = liveMail();
  const repo = live ? githubSourcesConfig(live)?.repo : null;
  if (
    (live && !repo) ||
    !(
      await db
        .prepare('DELETE FROM sources WHERE id = ? AND (? IS NULL OR repo = ?)')
        .bind(id, repo, repo)
        .run()
    ).meta.changes
  ) {
    throw new CoreError('This repository is not configured.', 404);
  }
}

function syntheticCommits(source: SourceRow) {
  const name = source.repo.split('/')[1].replace(/[-_.]+/g, ' ');
  const changes = [
    [`Add a materials index to ${name}`, '2030-04-14T15:30:00.000Z'],
    [
      `Revise the ${source.branch} release notes and paper samples`,
      '2030-04-12T10:10:00.000Z',
    ],
    [`Document keyboard navigation for ${name}`, '2030-04-09T12:45:00.000Z'],
  ];
  let fingerprint = 2166136261;
  for (const character of `${source.repo}:${source.branch}`)
    fingerprint = Math.imul(fingerprint ^ character.charCodeAt(0), 16777619);
  return changes.map(([title, date], index) => ({
    sha: ((fingerprint + index * 199) >>> 0).toString(16).padStart(8, '0'),
    title,
    date,
  }));
}

export async function listCommits(db: D1Database, id: string, query = '') {
  const source = (await listSources(db)).find((item) => item.id === id);
  if (!source) throw new CoreError('This repository is not configured.', 404);
  const github = githubSourcesConfig(liveMail());
  if (source.status !== 'connected') {
    const explanation = {
      disconnected: github
        ? 'Enable GitHub Sources in Settings.'
        : 'Connect the simulated GitHub integration in Settings.',
      private:
        'The simulated repository is private. Choose a readable repository.',
      unavailable:
        'The simulated repository is unavailable. Choose another repository or retry.',
    };
    throw new CoreError(explanation[source.status], 503);
  }
  const term = query.trim().toLowerCase();
  const commits = github
    ? await readGitHubCommits(github, source.branch)
    : syntheticCommits(source);
  return commits.filter(
    (commit) =>
      !term || `${commit.sha} ${commit.title}`.toLowerCase().includes(term),
  );
}

async function liveRepositoryContext(db: D1Database, ids: unknown) {
  if (ids == null || (Array.isArray(ids) && !ids.length)) return [];
  if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string') {
    throw new CoreError('Choose the GitHub source configured in Settings.');
  }
  const github = githubSourcesConfig(liveMail());
  const source =
    github && (await listSources(db)).find((item) => item.id === ids[0]);
  if (!github || !source)
    throw new CoreError('Choose the GitHub source configured in Settings.');
  if (source.status !== 'connected')
    throw new CoreError('Enable GitHub Sources in Settings.', 503);
  const commits = await readGitHubCommits(github, source.branch, 5);
  if (!commits.length)
    throw new CoreError(
      'The selected GitHub branch has no recent commit subjects.',
    );
  return commits.map(({ sha, title, date }) => ({
    repo: source.repo,
    branch: source.branch,
    sha,
    title,
    date,
  }));
}

type Operation = EditorialOperation;
const operations = [
  'draft',
  'rewrite',
  'design',
  'subject',
  'preheader',
  'image',
];
const repeatInstruction =
  /^(?:please\s+)?(?:(?:use|repeat|apply|follow)\s+(?:the\s+)?)?(?:same (?:instruction|change|edit|request)(?:s)?|(?:do|try) (?:that|it) again)[.!?]*$/i;
const insertionRequest =
  /\b(?:insert|add|place|include|embed)\b[^.!?\n]{0,75}\b(?:image|photo|picture|illustration|attachment)\b/i;
const placementOnly =
  /^(?:please\s+)?(?:insert|add|place|include|embed)\s+(?:(?:the|this|an?|my|attached)\s+)*(?:image|photo|picture|illustration|attachment)(?:\s+(?:here|below|above|at the end|after (?:the )?selected blocks?))?[.!?]*$/i;

function requestedOperation(
  input: Record<string, unknown>,
): Operation | undefined {
  const requested = field(input.mode, 30).toLowerCase();
  if (requested && requested !== 'auto') {
    if (requested === 'style') return 'design';
    if (requested === 'revise') return 'rewrite';
    if (operations.includes(requested)) return requested as Operation;
    throw new CoreError(
      'Choose draft, rewrite, design, subject, preheader or image.',
    );
  }
}

function operationOf(
  prompt: string,
  selected: boolean,
  insertImage: boolean,
): Operation {
  if (
    /\b(?:design|style|color|colour|theme|font|spacing|padding|foreground|background)\b/i.test(
      prompt,
    )
  )
    return 'design';
  if (/\b(?:rewrite|revise|edit|shorten|tighten|concise)\b/i.test(prompt))
    return 'rewrite';
  if (insertImage) return 'image';
  if (selected) return 'rewrite';
  if (/\b(?:preheader|inbox preview)\b/i.test(prompt)) return 'preheader';
  if (/\bsubject\b/i.test(prompt)) return 'subject';
  return 'draft';
}

const examples = ['#263c44', '#f8f0df', '#a34936'] as const;
function designPrompt(issue: Issue, prompt: string): Issue {
  const colors = prompt.match(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi) ?? [];
  const palettes = {
    cool: examples[0],
    warm: examples[2],
    forest: '#40533c',
    blue: '#315779',
    red: '#a34936',
    green: '#426545',
  };
  const word = Object.keys(palettes).find((item) =>
    new RegExp(`\\b${item}\\b`, 'i').test(prompt),
  ) as keyof typeof palettes | undefined;
  const key = /\b(?:paper|page background)\b/i.test(prompt)
    ? 'paper'
    : /\b(?:surface|card|background)\b/i.test(prompt)
      ? 'surface'
      : 'accent';
  const font = prompt.match(/\b(?:sans|mono|serif)\b/i)?.[0].toLowerCase();
  const size = prompt.match(/\b(title|body)\s*(?:size)?\s*(?:to\s*)?(\d+)\b/i);
  const spacing = prompt.match(
    /\b(padding|spacing|width)\s*(?:to\s*)?(\d+)\b/i,
  );
  const changes: Record<string, unknown> = {};
  if (colors[0] || word) changes[key] = colors[0] || palettes[word!];
  if (colors[1]) changes.surface = colors[1];
  if (font) changes.font = font;
  if (size)
    changes[size[1].toLowerCase() === 'title' ? 'titleSize' : 'bodySize'] =
      Number(size[2]);
  if (spacing) changes[spacing[1].toLowerCase()] = Number(spacing[2]);
  if (!Object.keys(changes).length) {
    changes.accent = examples[0];
    changes.surface = examples[1];
  }
  if (/\bmobile\b/i.test(prompt)) {
    return {
      ...issue,
      mobileTheme: mobileTheme(
        { ...issue.mobileTheme, ...changes },
        issue.theme,
      ),
    };
  }
  const theme = cleanTheme(changes, issue.theme);
  return {
    ...issue,
    theme,
    mobileTheme: mobileTheme(issue.mobileTheme, theme),
  };
}

interface ConversationRow {
  id: string;
  prompt: string;
  reply: string;
  sources: string;
  operation: Operation;
  created_at: string;
  block_ids: string;
}

export async function assistantHistory(db: D1Database, issueId: string) {
  await requireIssue(db, issueId);
  const { results } = await db
    .prepare(
      `SELECT id,prompt,reply,sources,operation,created_at,block_ids FROM assistant_history
    WHERE issue_id = ? AND provider = ? ORDER BY rowid DESC LIMIT 75`,
    )
    .bind(issueId, liveMail() ? 'openai' : 'capture')
    .all<ConversationRow>();
  return results.reverse().map((row) => ({
    id: row.id,
    prompt: row.prompt,
    reply: row.reply,
    sources: JSON.parse(row.sources),
    operation: row.operation,
    blockIds: JSON.parse(row.block_ids),
    createdAt: row.created_at,
  }));
}

function selectedBlocks(
  input: Record<string, unknown>,
  issue: Issue,
  previous?: string,
) {
  const legacy = field(input.blockId, 128);
  const supplied =
    input.blockIds === undefined
      ? legacy
        ? [legacy]
        : undefined
      : input.blockIds;
  const ids: unknown = supplied ?? (previous ? JSON.parse(previous) : []);
  if (
    !Array.isArray(ids) ||
    ids.some((id) => typeof id !== 'string' || !id || id.length > 128) ||
    new Set(ids).size !== ids.length
  ) {
    throw new CoreError('Select distinct blocks in this issue.');
  }
  if (legacy && (ids.length !== 1 || ids[0] !== legacy))
    throw new CoreError('The selected blocks do not match.');
  if (ids.some((id) => !issue.content.blocks.some((block) => block.id === id)))
    throw new CoreError(
      'A selected block no longer exists. Choose the blocks again.',
    );
  return new Set<string>(ids);
}

async function attachedImage(input: unknown, images: R2Bucket) {
  if (input == null) return null;
  const value = object(input);
  const url = field(value.url, 90);
  const match =
    /^\/media\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:png|jpg|gif|webp|avif))$/.exec(
      url,
    );
  if (!match || !(await images.head(match[1])))
    throw new CoreError('Choose an uploaded image from this studio.');
  return { url, alt: field(value.alt, 400) };
}

async function simulateEdit(
  db: D1Database,
  input: Record<string, unknown>,
  issue: Issue,
  prompt: string,
  targets: Set<string>,
  operation: Operation,
) {
  let configured = await listSources(db);
  if (input.sourceIds != null) {
    if (
      !Array.isArray(input.sourceIds) ||
      input.sourceIds.some(
        (id) => !configured.some((source) => source.id === id),
      )
    ) {
      throw new CoreError('Choose sources currently configured in Settings.');
    }
    configured = configured.filter((source) =>
      (input.sourceIds as unknown[]).includes(source.id),
    );
  }
  const commits = configured
    .filter((source) => source.status === 'connected')
    .flatMap((source) =>
      syntheticCommits(source).map((commit) => ({
        ...commit,
        repo: source.repo,
      })),
    )
    .sort(
      (a, b) => b.date.localeCompare(a.date) || a.repo.localeCompare(b.repo),
    )
    .slice(0, 4);
  const sourceLines = commits.map(
    (commit) => `${commit.repo} · ${commit.sha} · ${commit.title}`,
  );
  const sources =
    operation === 'draft' || operation === 'rewrite' ? sourceLines : [];
  const topic = line(
    prompt.replace(
      /^(?:please\s+)?(?:draft|write|compose|create)(?:\s+an?)?(?:\s+(?:newsletter|issue|draft|email))?(?:\s+(?:about|on|from))?\s*/i,
      '',
    ),
  ).replace(/[.!?]+$/, '');
  let proposed = issue;
  let reply = '';
  if (operation === 'draft') {
    const title = commits.length
      ? `Working notes from ${commits[0].repo.split('/')[1].replace(/[-_.]+/g, ' ')}`
      : topic
        ? topic.charAt(0).toUpperCase() + topic.slice(1, 84)
        : 'Notes from the worktable';
    const deck = commits.length
      ? 'A short account of the changes worth carrying into the next edition.'
      : 'One object, one observation and a small detail worth keeping.';
    const lead = commits.length
      ? commits.map((commit) => `- ${commit.title} (${commit.repo})`).join('\n')
      : `Start with a close look at ${topic || 'the work in front of us'}. The revealing part is usually a detail that was easy to miss on the first pass.\n\nTell us what you noticed when you looked again.`;
    proposed = {
      ...issue,
      subject: title,
      preheader: deck,
      content: {
        eyebrow: 'Studio notes',
        title,
        deck,
        blocks: [
          { id: `assistant-draft-${issue.revision}`, kind: 'text', text: lead },
        ],
      },
    };
    reply = commits.length
      ? 'Drafted an opening and a short digest using the linked repository activity.'
      : 'Drafted an opening, a deck and a first section from your instruction.';
  } else if (operation === 'design') {
    if (targets.size) {
      const color = prompt.match(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/i)?.[0];
      const padding = prompt.match(/\bpadding\s*(?:to\s*)?(\d+)\b/i)?.[1];
      const alignment = prompt
        .match(/\balign(?:ment)?\s*(?:to\s*)?(left|center|right)\b/i)?.[1]
        .toLowerCase();
      if (!color && padding === undefined && !alignment)
        throw new CoreError(
          'For selected blocks, name a hex color, padding or alignment.',
        );
      const style = {
        ...(color
          ? {
              [/foreground|text color|text colour/i.test(prompt)
                ? 'foreground'
                : 'background']: color,
            }
          : {}),
        ...(padding === undefined ? {} : { padding: Number(padding) }),
        ...(alignment ? { align: alignment } : {}),
      };
      proposed = {
        ...issue,
        content: cleanContent({
          ...issue.content,
          blocks: issue.content.blocks.map((block) =>
            targets.has(block.id) ? { ...block, ...style } : block,
          ),
        }),
      };
    } else {
      proposed = designPrompt(issue, prompt);
    }
    reply = targets.size
      ? `Prepared style changes for ${targets.size} selected ${targets.size === 1 ? 'block' : 'blocks'}.`
      : 'Prepared the requested design changes for review.';
  } else if (operation === 'subject' || operation === 'preheader') {
    const explicit = prompt.match(/(?:to|:)\s*["“](.+?)["”]\s*$/i)?.[1];
    const title = subjectFrom(issue.content);
    proposed =
      operation === 'subject'
        ? {
            ...issue,
            subject: line(
              explicit ||
                (title === 'Untitled issue'
                  ? 'A new note from the studio'
                  : `From the studio • ${title}`),
            ).slice(0, 300),
          }
        : {
            ...issue,
            preheader: line(
              explicit ||
                issue.content.deck ||
                `In this edition, ${title.toLowerCase()}.`,
            ).slice(0, 150),
          };
    reply =
      operation === 'subject'
        ? 'Proposed an inbox subject.'
        : 'Proposed a short inbox preview.';
  } else if (operation === 'rewrite') {
    const explicit = prompt.match(/(?:to|:)\s*["“](.+?)["”]\s*$/i)?.[1];
    const rewrite = (inputText: string) => {
      if (explicit) return explicit;
      const text = inputText
        .replace(/\b(?:really|very|quite|just|actually|basically)\s+/gi, '')
        .trim();
      const shortened = /\b(?:shorten|brief|concise|tighten)\b/i.test(prompt)
        ? text
            .split(/(?<=[.!?])\s+/)
            .slice(0, 2)
            .join(' ')
        : text;
      const lead = commits[0]
        ? `Studio update: ${commits[0].title}.`
        : 'A detail worth a closer look.';
      return shortened && shortened !== inputText
        ? shortened
        : [shortened, lead].filter(Boolean).join('\n\n');
    };
    const writable = new Set([
      'text',
      'heading',
      'quote',
      'button',
      'list',
      'html',
    ]);
    const selected = targets.size
      ? issue.content.blocks.filter((block) => targets.has(block.id))
      : issue.content.blocks
          .filter((block) => writable.has(block.kind))
          .slice(0, 1);
    if (selected.some((block) => !writable.has(block.kind)))
      throw new CoreError('Select only text-bearing blocks to rewrite.');
    if (!selected.length)
      throw new CoreError('Add a text-bearing block to rewrite.');
    const selectedIds = new Set(selected.map((block) => block.id));
    proposed = {
      ...issue,
      content: {
        ...issue.content,
        blocks: issue.content.blocks.map((block) =>
          selectedIds.has(block.id)
            ? { ...block, text: rewrite(block.text) }
            : block,
        ),
      },
    };
    if (issue.subject === subjectFrom(issue.content))
      proposed.subject = subjectFrom(proposed.content);
    reply = targets.size
      ? `Prepared a rewrite for ${targets.size} selected ${targets.size === 1 ? 'block' : 'blocks'}.`
      : 'Prepared a rewrite for the first text-bearing block.';
  }
  return { proposed, reply, sources };
}

export async function proposeEdit(
  db: D1Database,
  input: Record<string, unknown>,
  images: R2Bucket,
) {
  const settings = await getSettings(db);
  const live = liveMail();
  const openai = openAIConfig(live);
  const provider = live ? 'openai' : 'capture';
  if (!settings.assistantEnabled)
    throw new CoreError('Enable the editorial assistant in Settings.', 503);
  if (live && !openai)
    throw new CoreError(
      'Configure OPENAI_API_KEY on the Worker to use the editorial assistant.',
      503,
    );
  if (!live && !settings.assistantAvailable)
    throw new CoreError(
      'The simulated assistant is temporarily unavailable.',
      503,
    );
  const request = field(input.prompt, 2500);
  if (!request) throw new CoreError('Enter an instruction for the assistant.');
  const raw = object(input.issue);
  const current = await requireIssue(db, field(raw.id, 128));
  if (current.status === 'sending')
    throw new CoreError(
      'Wait until the current send finishes before editing this issue.',
      409,
    );
  if (current.revision !== raw.revision)
    throw new CoreError(
      'Refresh the issue before asking for an assistant edit.',
      409,
    );
  const issue: Issue = {
    ...current,
    content: raw.content ? cleanContent(raw.content) : current.content,
    theme: raw.theme ? cleanTheme(raw.theme, current.theme) : current.theme,
    preheader:
      typeof raw.preheader === 'string'
        ? line(raw.preheader).slice(0, 150)
        : current.preheader,
    subject:
      typeof raw.subject === 'string'
        ? line(raw.subject).slice(0, 300)
        : current.subject,
  };
  issue.mobileTheme = mobileTheme(
    Object.hasOwn(raw, 'mobileTheme') ? raw.mobileTheme : current.mobileTheme,
    issue.theme,
  );
  const followUp = repeatInstruction.test(request);
  const prior = followUp
    ? await db
        .prepare(
          `SELECT COALESCE(effective_prompt,prompt) AS prompt,operation,block_ids
    FROM assistant_history WHERE issue_id=? AND provider=? ORDER BY rowid DESC LIMIT 1`,
        )
        .bind(issue.id, provider)
        .first<Pick<ConversationRow, 'prompt' | 'operation' | 'block_ids'>>()
    : null;
  if (followUp && !prior)
    throw new CoreError(
      'Start with an instruction for this issue before asking to repeat it.',
    );
  const prompt = prior?.prompt ?? request;
  const targets = selectedBlocks(input, issue, prior?.block_ids);
  const attachment = await attachedImage(input.attachment, images);
  const insertImage =
    input.insertImage === true ||
    prior?.operation === 'image' ||
    ((attachment ||
      /^(?:please\s+)?(?:insert|add|place|include|embed)\b/i.test(prompt)) &&
      insertionRequest.test(prompt));
  const requested = requestedOperation(input) ?? prior?.operation;
  const initialOperation =
    requested ??
    (live
      ? placementOnly.test(prompt)
        ? 'image'
        : undefined
      : operationOf(prompt, targets.size > 0, insertImage));
  if ((insertImage || initialOperation === 'image') && !attachment)
    throw new CoreError('Attach an image to insert it.');
  if (
    attachment &&
    !insertImage &&
    initialOperation !== 'image' &&
    /\b(?:describ\w*|analy[sz]\w*|identif\w*|caption|recogniz\w*|what is|what does)\b[^.!?\n]{0,60}\b(?:image|photo|picture|illustration|attachment)\b/i.test(
      prompt,
    )
  ) {
    throw new CoreError(
      live
        ? 'Use the attachment to place an image with your own alternative text.'
        : 'Image analysis is unavailable in the simulated assistant. You can place the attachment using your own alternative text.',
    );
  }
  if (
    targets.size &&
    initialOperation &&
    !['rewrite', 'design', 'image', 'answer'].includes(initialOperation)
  ) {
    throw new CoreError(
      'Choose rewrite, design or image placement for selected blocks.',
    );
  }
  let operation = initialOperation ?? 'draft';
  let proposed = issue;
  let reply = '';
  let sources: string[] = [];
  if (openai && operation !== 'image') {
    const repositoryCommits = await liveRepositoryContext(db, input.sourceIds);
    sources = repositoryCommits.map(
      (commit) =>
        `${commit.repo}@${commit.branch} · ${commit.sha.slice(0, 8)} · ${commit.title}`,
    );
    const { results } = await db
      .prepare(
        `SELECT prompt,reply FROM assistant_history
      WHERE issue_id=? AND provider='openai' AND (sources='[]' OR ?) ORDER BY rowid DESC LIMIT 6`,
      )
      .bind(issue.id, repositoryCommits.length ? 1 : 0)
      .all<{ prompt: string; reply: string }>();
    const history = results.reverse().map((turn) => ({
      prompt: turn.prompt.slice(0, 1200),
      reply: turn.reply.slice(0, 1200),
    }));
    ({ operation, proposed, reply } = await proposeWithOpenAI(openai, {
      prompt,
      mode: initialOperation,
      issue,
      targets,
      history,
      repositoryCommits,
    }));
  } else if (!live) {
    ({ proposed, reply, sources } = await simulateEdit(
      db,
      input,
      issue,
      prompt,
      targets,
      operation,
    ));
  }
  if (attachment && (insertImage || operation === 'image')) {
    const blocks = [...proposed.content.blocks];
    const lastTarget = blocks
      .map((block) => block.id)
      .reduce((last, id, index) => (targets.has(id) ? index : last), -1);
    blocks.splice(lastTarget < 0 ? blocks.length : lastTarget + 1, 0, {
      id: crypto.randomUUID(),
      kind: 'image',
      text: '',
      ...attachment,
    });
    proposed = {
      ...proposed,
      content: cleanContent({ ...proposed.content, blocks }),
    };
    if (operation === 'answer') operation = 'image';
    reply = [reply, 'Placed the attached image in the proposal.']
      .filter(Boolean)
      .join(' ');
  } else if (attachment) {
    reply +=
      ' The attached image is available for placement with a separate request.';
  }
  if (followUp) {
    reply = 'Repeated the previous instruction for this issue. ' + reply;
  }

  const id = crypto.randomUUID();
  const now = await getNow(db);
  const written = await db
    .prepare(
      `INSERT INTO assistant_history(id,issue_id,prompt,reply,sources,operation,created_at,effective_prompt,block_ids,provider)
    SELECT ?,id,?,?,?,?,?,?,?,? FROM issues WHERE id = ? AND revision = ? AND status != 'sending'`,
    )
    .bind(
      id,
      request,
      reply,
      JSON.stringify(sources),
      operation,
      now,
      prompt,
      JSON.stringify([...targets]),
      provider,
      current.id,
      current.revision,
    )
    .run();
  if (!written.meta.changes)
    throw new CoreError('The issue changed. Refresh it and try again.', 409);
  return {
    id,
    prompt: request,
    reply,
    issue: proposed,
    sources,
    operation,
    blockIds: [...targets],
    createdAt: now,
  };
}

const contacts = [
  {
    id: 'crm-001',
    email: 'mira@example.test',
    firstName: 'Mira',
    lastName: 'Kane',
    eligible: true,
  },
  {
    id: 'crm-002',
    email: 'theo@example.test',
    firstName: 'Theo',
    lastName: 'Iqbal',
    eligible: true,
  },
  {
    id: 'crm-003',
    email: 'arden@example.test',
    firstName: 'Arden',
    lastName: 'Lin',
    eligible: true,
  },
  {
    id: 'crm-004',
    email: 'ruth@example.test',
    firstName: 'Ruth',
    lastName: 'Vale',
    eligible: true,
  },
  {
    id: 'crm-005',
    email: 'eli@example.test',
    firstName: 'Eli',
    lastName: 'Mora',
    eligible: true,
  },
  {
    id: 'crm-006',
    email: 'rory@example.test',
    firstName: 'Rory',
    lastName: 'Park',
    eligible: true,
  },
  {
    id: 'crm-007',
    email: 'jo@example.test',
    firstName: 'Jo',
    lastName: 'Bell',
    eligible: true,
  },
  {
    id: 'crm-008',
    email: 'withdrawn@example.test',
    firstName: 'Kit',
    lastName: 'Holt',
    eligible: false,
  },
  {
    id: 'crm-009',
    email: 'devon@example.test',
    firstName: 'Devon',
    lastName: 'Chen',
    eligible: true,
  },
  {
    id: 'crm-010',
    email: 'jules@example.test',
    firstName: 'Jules',
    lastName: 'Park',
    eligible: true,
  },
  {
    id: 'crm-011',
    email: 'asha@example.test',
    firstName: 'Asha',
    lastName: 'Quinn',
    eligible: true,
  },
  {
    id: 'crm-012',
    email: 'indir@example.test',
    firstName: 'Indir',
    lastName: 'Stone',
    eligible: true,
  },
  {
    id: 'crm-013',
    email: 'ida@example.test',
    firstName: 'Ida',
    lastName: 'Powell',
    eligible: true,
  },
  {
    id: 'crm-014',
    email: 'pax@example.test',
    firstName: 'Pax',
    lastName: 'Avery',
    eligible: true,
  },
  {
    id: 'crm-015',
    email: 'sanvi@example.test',
    firstName: 'Sanvi',
    lastName: 'Khan',
    eligible: true,
  },
];

async function requireCrm(db: D1Database) {
  const settings = await getSettings(db);
  if (!settings.crmEnabled)
    throw new CoreError('Enable the simulated CRM in Settings.', 503);
  if (!settings.crmAvailable)
    throw new CoreError('The simulated CRM is temporarily unavailable.', 503);
}

export async function listCrm(
  db: D1Database,
  query: Record<string, string | undefined>,
) {
  await requireCrm(db);
  const term = (query.q ?? '').trim().toLowerCase();
  const filtered = contacts.filter((contact) =>
    `${contact.email} ${contact.firstName} ${contact.lastName}`
      .toLowerCase()
      .includes(term),
  );
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const limit = Math.min(
    100,
    Math.max(
      1,
      Number.parseInt(query.limit ?? query.pageSize ?? '10', 10) || 10,
    ),
  );
  const local = await db
    .prepare(
      `SELECT email,status FROM members WHERE audience_id = ?
    UNION SELECT email,CASE WHEN reason = 'import-bounce' THEN 'bounced' ELSE 'unsubscribed' END FROM list_optouts WHERE audience_id = ?
    UNION SELECT email,CASE WHEN reason = 'complaint' THEN 'unsubscribed' ELSE 'bounced' END FROM suppressions`,
    )
    .bind(query.audienceId ?? '', query.audienceId ?? '')
    .all<{ email: string; status: string }>();
  const statuses = new Map<string, string>();
  for (const contact of local.results) {
    const prior = statuses.get(contact.email);
    if (
      !prior ||
      ['bounced', 'unsubscribed', 'pending', 'subscribed'].indexOf(
        contact.status,
      ) < ['bounced', 'unsubscribed', 'pending', 'subscribed'].indexOf(prior)
    ) {
      statuses.set(contact.email, contact.status);
    }
  }
  return {
    total: filtered.length,
    contacts: filtered
      .slice((page - 1) * limit, page * limit)
      .map((contact) => ({
        ...contact,
        status:
          statuses.get(contact.email) ??
          (contact.eligible ? 'available' : 'unsubscribed'),
      })),
  };
}

export async function importCrm(
  db: D1Database,
  audience: string,
  input: Record<string, unknown>,
) {
  await requireCrm(db);
  const evidence = field(input.evidence, 2000);
  if (evidence.length < 12)
    throw new CoreError('Provide at least 12 characters of consent evidence.');
  const selected = input.ids;
  if (
    !Array.isArray(selected) ||
    selected.length < 1 ||
    selected.length > 200 ||
    new Set(selected).size !== selected.length ||
    selected.some((id) => typeof id !== 'string' || !id)
  ) {
    throw new CoreError('Select 1 to 200 distinct CRM contacts.');
  }
  const inputRows: ImportedContact[] = [];
  const rejected: { id: string; email?: string; reason: string }[] = [];
  let invalid = 0;
  for (const [index, id] of selected.entries()) {
    const fresh = contacts.find((contact) => contact.id === id);
    if (!fresh || !fresh.eligible) {
      if (!fresh) invalid += 1;
      rejected.push({
        id,
        email: fresh?.email,
        reason: fresh
          ? 'The CRM marks this contact withdrawn or ineligible.'
          : 'The contact no longer exists in the CRM.',
      });
      continue;
    }
    inputRows.push({
      ...fresh,
      status: 'subscribed',
      evidence,
      source: 'crm',
      consentAt: null,
      withdrawnAt: null,
      row: index + 1,
      contactId: fresh.id,
    });
  }
  const { outcomes, ...summary } = await applyContacts(db, audience, inputRows);
  for (const outcome of outcomes) {
    if (outcome.outcome === 'suppressed')
      rejected.push({
        id: inputRows.find((row) => row.email === outcome.email)!.contactId!,
        email: outcome.email,
        reason: 'The local membership is withdrawn or suppressed.',
      });
  }
  return {
    ...summary,
    skipped: rejected.length - invalid + summary.unchanged,
    invalid,
    rejected,
  };
}
