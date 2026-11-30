import { publicPath } from '../workspace';
import { githubSourcesConfig } from '../provider/github';
import { openAIConfig } from '../provider/openai';
import {
  liveMail,
  publicationOrigin,
  verifiedSenderDomains,
} from '../provider/resend';
import { configureTracking, trackingSetup } from '../provider/tracking';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../env';
import type { Issue } from '../../shared/model';
import {
  canConfirm,
  confirm,
  createAudience,
  createMember,
  listAudiences,
  listMembers,
  publicPage,
  subscriptionPagePolicy,
  removeMember,
  sendReminders,
  signup,
  signupAudienceId,
  unsubscribe,
  unsubscribeIdentity,
} from './consent';
import { exportContacts, importCsv } from './csv';
import { importLegacyLinks, originalContactId } from './legacy-links';
import {
  addSource,
  assistantHistory,
  listCommits,
  listSources,
  proposeEdit,
  removeSource,
} from './integrations';
import { escapeHtml, renderBlock, renderEmail, type Recipient } from './render';
import { previewKeepLink, primaryDisplayId } from '../../shared/email';
import {
  audienceExists,
  createIssue,
  deleteIssue,
  deleteTemplate,
  duplicateIssue,
  firstAudience,
  getIssue,
  getSettings,
  listIssues,
  listIssueSummaries,
  listTemplates,
  requireIssue,
  requireTemplate,
  saveTemplate,
  senderReadiness,
  updateIssue,
  updateSettings,
} from './store';
import {
  cleanContent,
  cleanTheme,
  CoreError,
  emptyContent,
  field,
  line,
  mobileTheme,
  object,
  subjectFrom,
} from './values';

const core = new Hono<AppEnv>();

core.onError((error, c) => {
  if (error instanceof CoreError)
    return c.json({ error: error.message }, error.status);
  if (error instanceof HTTPException)
    return error.res ?? c.json({ error: error.message }, error.status);
  if (error instanceof SyntaxError)
    return c.json({ error: 'The request contains invalid data.' }, 400);
  console.error(error);
  return c.json({ error: 'The operation could not be completed.' }, 500);
});

core.get('/api/issues', async (c) =>
  c.json(
    c.req.query('view') === 'summary'
      ? await listIssueSummaries(c.env.DB)
      : await listIssues(c.env.DB),
  ),
);
core.post('/api/issues', async (c) => {
  const input = object(await c.req.json());
  const issue = await createIssue(c.env.DB, {
    templateId: field(input.templateId, 128),
    subject: field(input.subject, 300),
    audienceId: field(input.audienceId, 128) || null,
  });
  return c.json(issue, 201);
});
core.get('/api/issues/:id', async (c) =>
  c.json(await requireIssue(c.env.DB, c.req.param('id'))),
);
core.patch('/api/issues/:id', async (c) => {
  const input = object(await c.req.json());
  const id = c.req.param('id');
  const issue = await requireIssue(c.env.DB, id);
  if (!Number.isInteger(input.revision) || input.revision !== issue.revision) {
    return c.json(
      {
        error:
          'The issue has changed. Reconcile your edits with the latest revision.',
        issue,
      },
      409,
    );
  }
  if (input.status != null && input.status !== issue.status) {
    return c.json(
      {
        error:
          'Use the sending and scheduling actions to change delivery status.',
        issue,
      },
      409,
    );
  }
  const updated = await updateIssue(c.env.DB, issue, input);
  if (!updated)
    return c.json(
      {
        error: 'The issue changed while saving.',
        issue: await getIssue(c.env.DB, id),
      },
      409,
    );
  return c.json(updated);
});
core.delete('/api/issues/:id', async (c) => {
  await deleteIssue(c.env.DB, c.req.param('id'));
  return c.json({ ok: true });
});
core.post('/api/issues/:id/duplicate', async (c) =>
  c.json(await duplicateIssue(c.env.DB, c.req.param('id')), 201),
);

const sample: Recipient = {
  email: 'ari@example.test',
  firstName: 'Ari',
  lastName: 'Silva',
};
const templatePreviewPolicy =
  "default-src 'none'; img-src http: https:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'self'";
core.post('/api/preview', async (c) => {
  const input = object(await c.req.json());
  const raw = object(input.issue);
  const content =
    raw.content == null ? emptyContent : cleanContent(raw.content);
  const theme = cleanTheme(raw.theme ?? {});
  const issue: Issue = {
    id: 'preview',
    subject: line(field(raw.subject, 300)) || subjectFrom(content),
    preheader: line(field(raw.preheader, 150)),
    content,
    theme,
    mobileTheme: mobileTheme(raw.mobileTheme, theme),
    status: 'draft',
    audienceId: null,
    templateId: null,
    scheduledAt: null,
    revision: 0,
    updatedAt: '',
    createdAt: '',
  };
  const rawRecipient =
    input.recipient == null ? undefined : object(input.recipient);
  const recipient = rawRecipient
    ? {
        email: field(rawRecipient.email, 254),
        firstName: field(rawRecipient.firstName, 140),
        lastName: field(rawRecipient.lastName, 140),
      }
    : sample;
  const blockId = field(input.blockId, 128);
  const origin = publicationOrigin(new URL(c.req.url).origin);
  if (blockId) {
    const block = issue.content.blocks.find((item) => item.id === blockId);
    if (!block) throw new CoreError('This block could not be found.', 404);
    return c.json({
      html: renderBlock(
        block,
        issue.theme,
        undefined,
        {},
        true,
        block.id === primaryDisplayId(content),
      ),
    });
  }
  const keep =
    typeof raw.inactivityDays === 'number' && raw.inactivityDays > 0
      ? previewKeepLink
      : undefined;
  return c.json({
    html: renderEmail(issue, await getSettings(c.env.DB), recipient, {
      origin,
      keep,
    }),
  });
});
core.get('/api/templates', async (c) => c.json(await listTemplates(c.env.DB)));
core.post('/api/templates', async (c) =>
  c.json(await saveTemplate(c.env.DB, object(await c.req.json())), 201),
);
core.get('/api/templates/:id/preview', async (c) => {
  const template = await requireTemplate(c.env.DB, c.req.param('id'));
  const issue: Issue = {
    ...template,
    subject: subjectFrom(template.content),
    preheader: '',
    status: 'draft',
    audienceId: null,
    templateId: template.id,
    scheduledAt: null,
    createdAt: '',
    updatedAt: '',
    revision: 0,
  };
  const html = renderEmail(issue, await getSettings(c.env.DB), sample, {
    origin: publicationOrigin(new URL(c.req.url).origin),
  });
  return c.html(html, 200, {
    'Content-Security-Policy': templatePreviewPolicy,
    'X-Frame-Options': 'SAMEORIGIN',
  });
});
core.delete('/api/templates/:id', async (c) => {
  await deleteTemplate(c.env.DB, c.req.param('id'));
  return c.json({ ok: true });
});

function presentedSettings(settings: Awaited<ReturnType<typeof getSettings>>) {
  const senders = [
    senderReadiness(settings),
    ...(settings.senders ?? []).map((sender) =>
      senderReadiness(settings, sender.email),
    ),
  ];
  const live = liveMail();
  const assistant = openAIConfig(live);
  const github = githubSourcesConfig(live);
  return {
    ...settings,
    mailMode: live ? 'resend' : 'capture',
    senderReadiness: senders,
    assistantProvider: live ? (assistant ? 'openai' : null) : 'capture',
    assistantModel: assistant?.model ?? null,
    githubSourceRepo: github?.repo ?? null,
    ...(live
      ? {
          transport: live.RESEND_API_KEY ? 'connected' : 'disconnected',
          assistantEnabled: !!assistant && settings.assistantEnabled,
          assistantAvailable: !!assistant,
          githubEnabled: !!github && settings.githubEnabled,
          crmEnabled: false,
          crmAvailable: false,
        }
      : {}),
  };
}
core.get('/api/settings', async (c) =>
  c.json({
    ...presentedSettings(await getSettings(c.env.DB)),
    operator: c.get('operator'),
  }),
);
core.patch('/api/settings', async (c) =>
  c.json({
    ...presentedSettings(await updateSettings(c.env.DB, await c.req.json())),
    operator: c.get('operator'),
  }),
);
core.get('/api/settings/senders', async (c) =>
  liveMail()
    ? c.json({ domains: await verifiedSenderDomains() })
    : c.notFound(),
);
core.get('/api/tracking', async (c) =>
  liveMail()
    ? c.json(await trackingSetup(c.env.DB, new URL(c.req.url).origin))
    : c.notFound(),
);
core.post('/api/tracking', async (c) => {
  if (c.get('operator')?.role !== 'owner')
    return c.json(
      { error: 'Only the workspace owner can set up delivery reporting.' },
      403,
    );
  return c.json(await configureTracking(c.env.DB, new URL(c.req.url).origin));
});
core.put('/api/tracking/secret', async (c) => {
  if (c.get('operator')?.role !== 'owner')
    return c.json(
      { error: 'Only the workspace owner can set up delivery reporting.' },
      403,
    );
  const input = object(await c.req.json());
  return c.json(
    await configureTracking(c.env.DB, new URL(c.req.url).origin, {
      secret: input.secret,
    }),
  );
});
core.get('/api/audiences', async (c) => c.json(await listAudiences(c.env.DB)));
core.post('/api/audiences', async (c) =>
  c.json(await createAudience(c.env.DB, object(await c.req.json()).name), 201),
);
core.get('/api/audiences/:id/members', async (c) => {
  const { members, total } = await listMembers(
    c.env.DB,
    c.req.param('id'),
    c.req.query(),
  );
  c.header('X-Total-Count', String(total));
  return c.json(members);
});
core.post('/api/audiences/:id/members', async (c) =>
  c.json(
    await createMember(c.env.DB, c.req.param('id'), object(await c.req.json())),
    201,
  ),
);
core.delete('/api/audiences/:id/members/:memberId', async (c) => {
  await removeMember(c.env.DB, c.req.param('id'), c.req.param('memberId'));
  return c.json({ ok: true });
});
core.get('/api/audiences/:id/export', async (c) => {
  const result = await exportContacts(c.env.DB, c.req.param('id'));
  c.header('Content-Type', 'text/csv; charset=UTF-8');
  c.header('Content-Disposition', 'attachment; filename="audience.csv"');
  return c.body(result);
});
core.post('/api/audiences/:id/import', async (c) =>
  c.json(
    await importCsv(c.env.DB, c.req.param('id'), object(await c.req.json())),
  ),
);
core.post('/api/audiences/:id/legacy-links', async (c) => {
  const raw = await c.req.text();
  if (raw.length > 400_000)
    throw new CoreError('This link import is too large.', 413);
  return c.json(
    await importLegacyLinks(
      c.env.DB,
      c.req.param('id'),
      object(JSON.parse(raw)),
    ),
  );
});
core.post('/api/audiences/:id/remind', async (c) => {
  const text = await c.req.text();
  const input = text.trim() ? object(JSON.parse(text)) : {};
  return c.json(
    await sendReminders(
      c.env.DB,
      c.req.param('id'),
      publicationOrigin(new URL(c.req.url).origin),
      field(input.memberId, 128),
    ),
  );
});
core.get('/api/sources', async (c) =>
  c.json(await listSources(c.env.DB), 200, {
    'Cache-Control': 'private, no-store',
  }),
);
core.post('/api/sources', async (c) =>
  c.json(await addSource(c.env.DB, object(await c.req.json())), 201),
);
core.delete('/api/sources/:id', async (c) => {
  await removeSource(c.env.DB, c.req.param('id'));
  return c.json({ ok: true });
});
core.get('/api/sources/:id/commits', async (c) =>
  c.json(
    await listCommits(c.env.DB, c.req.param('id'), c.req.query('q')),
    200,
    { 'Cache-Control': 'private, no-store' },
  ),
);
core.get('/api/issues/:id/assistant', async (c) =>
  c.json(await assistantHistory(c.env.DB, c.req.param('id'))),
);
core.post('/api/assistant', async (c) =>
  c.json(await proposeEdit(c.env.DB, object(await c.req.json()), c.env.IMAGES)),
);

function imageType(
  bytes: Uint8Array,
): { type: string; extension: string } | null {
  const is = (prefix: number[]) =>
    prefix.every((value, i) => bytes[i] === value);
  const word = (offset: number, length: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (is([137, 80, 78, 71, 13, 10, 26, 10]))
    return { type: 'image/png', extension: 'png' };
  if (is([255, 216, 255])) return { type: 'image/jpeg', extension: 'jpg' };
  if (word(0, 6) === 'GIF87a' || word(0, 6) === 'GIF89a')
    return { type: 'image/gif', extension: 'gif' };
  if (word(0, 4) === 'RIFF' && word(8, 4) === 'WEBP')
    return { type: 'image/webp', extension: 'webp' };
  if (word(4, 4) === 'ftyp' && ['avif', 'avis'].includes(word(8, 4)))
    return { type: 'image/avif', extension: 'avif' };
  return null;
}
async function formData(request: Request): Promise<FormData> {
  try {
    return await request.formData();
  } catch {
    throw new CoreError('Submit a valid form.');
  }
}

core.post('/api/images', async (c) => {
  if (!c.req.header('Content-Type')?.startsWith('multipart/form-data'))
    throw new CoreError('Upload an image as a multipart file.', 415);
  const data = await formData(c.req.raw);
  const file = data.get('file');
  if (!file || typeof file === 'string')
    throw new CoreError('Choose an image file.');
  if (!file.size || file.size > 5 * 1024 * 1024)
    throw new CoreError('Choose an image up to 5 MB.', 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = imageType(bytes);
  if (
    !image ||
    (file.type &&
      file.type !== 'application/octet-stream' &&
      file.type !== image.type)
  ) {
    throw new CoreError('Use a PNG, JPEG, GIF, WebP or AVIF image.', 415);
  }
  const key = `${crypto.randomUUID()}.${image.extension}`;
  await c.env.IMAGES.put(key, bytes, {
    httpMetadata: { contentType: image.type },
  });
  return c.json({ url: publicPath(`/media/${key}`) }, 201);
});
core.get('/media/:key', async (c) => {
  const object = await c.env.IMAGES.get(c.req.param('key'));
  if (!object) throw new CoreError('This image could not be found.', 404);
  const headers = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=86400',
  });
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  return new Response(object.body, { headers });
});

core.get('/widget.js', (c) => {
  const origin = publicationOrigin(new URL(c.req.url).origin);
  const script = `(() => {
  const script = document.currentScript;
  if (!script) return;
  function mount(host) {
    if (host !== script && host.querySelector('iframe[data-newsletter-widget]')) return;
    const frame = document.createElement('iframe');
    const url = new URL(${JSON.stringify(publicPath('/signup'))}, ${JSON.stringify(origin)});
    const audience = host.dataset.audience || host.dataset.audienceId || script.dataset.audience || script.dataset.audienceId;
    if (audience) url.searchParams.set('audienceId', audience);
    url.searchParams.set('embedded', '1');
    frame.src = url.href;
    frame.title = 'Newsletter signup';
    frame.style.cssText = 'display:block;border:0;width:100%;max-width:550px;height:550px';
    frame.loading = 'lazy';
    frame.dataset.newsletterWidget = '';
    if (host === script) script.after(frame);
    else host.append(frame);
  }
  function init() {
    const hosts = document.querySelectorAll('[data-newsletter-subscribe]');
    if (hosts.length) hosts.forEach(mount);
    else mount(script);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();`;
  return c.body(script, 200, {
    'Content-Type': 'application/javascript; charset=UTF-8',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
  });
});
core.get('/signup', async (c) => {
  const audience =
    signupAudienceId(c.req.query()) ?? (await firstAudience(c.env.DB));
  await audienceExists(c.env.DB, audience);
  c.header('Content-Security-Policy', subscriptionPagePolicy);
  return c.html(
    await publicPage(
      c.env.DB,
      'Join the mailing list',
      `<p>New editions and occasional notes, sent by email.</p>
<form action="${publicPath('/api/subscribe')}" method="post">
<input name="audienceId" type="hidden" value="${escapeHtml(audience)}">
${c.req.query('embedded') === '1' ? '<input name="embedded" type="hidden" value="1">' : ''}
<label>Email address <input name="email" type="email" autocomplete="email" required></label>
<label>First name <input name="firstName" autocomplete="given-name"></label>
<label>Last name <input name="lastName" autocomplete="family-name"></label>
<label class="trap" aria-hidden="true">Website <input name="website" tabindex="-1" autocomplete="off"></label>
<button type="submit">Subscribe</button></form>`,
    ),
  );
});
core.use(
  '/api/subscribe',
  cors({
    origin: '*',
    allowMethods: ['POST', 'OPTIONS'],
    allowHeaders: ['Content-Type'],
  }),
);
const receipt = 'Check your inbox for a confirmation link if a message is due.';
core.post('/api/subscribe', async (c) => {
  const form = !(c.req.header('Content-Type') ?? '').includes(
    'application/json',
  );
  let retryPath = '/signup';
  try {
    const input = form
      ? Object.fromEntries((await formData(c.req.raw)).entries())
      : object(await c.req.json());
    if (form && !input.website && !input.company) {
      retryPath = '';
      const audience = signupAudienceId(input);
      const params = new URLSearchParams();
      if (audience) params.set('audienceId', audience);
      if (input.embedded === '1') params.set('embedded', '1');
      retryPath = params.size ? '/signup?' + params : '/signup';
    }
    await signup(
      c.env.DB,
      input,
      publicationOrigin(new URL(c.req.url).origin),
      c.req.header('CF-Connecting-IP') || 'local-network',
    );
  } catch (error) {
    if (form && error instanceof CoreError) {
      c.header('Content-Security-Policy', subscriptionPagePolicy);
      const retry = retryPath
        ? `<p><a href="${escapeHtml(publicPath(retryPath))}">Try again</a></p>`
        : '';
      return c.html(
        await publicPage(
          c.env.DB,
          'Check your signup',
          `<p>${escapeHtml(error.message)}</p>${retry}`,
        ),
        error.status,
      );
    }
    throw error;
  }
  if (!form) return c.json({ ok: true, message: receipt });
  c.header('Content-Security-Policy', subscriptionPagePolicy);
  return c.html(
    await publicPage(c.env.DB, 'Check your inbox', `<p>${receipt}</p>`),
  );
});
// Preserve query-style link URLs when the original opaque token was carried forward.
core.on(['GET', 'POST'], '/api/confirm', (c) => {
  const value = c.req.query('token') ?? '';
  const token = /^(?:[a-f0-9]{32}|[a-f0-9]{48})$/.test(value)
    ? value
    : 'expired';
  return c.redirect(publicPath('/confirm/' + token), 307);
});
core.on(['GET', 'POST'], '/api/unsubscribe', (c) => {
  const value = c.req.query('c') ?? '';
  const token = originalContactId.test(value) ? value : 'expired';
  return c.redirect(
    publicPath('/unsubscribe/' + encodeURIComponent(token)),
    307,
  );
});
core.get('/confirm/:token', async (c) => {
  c.header('Content-Security-Policy', subscriptionPagePolicy);
  const token = c.req.param('token');
  if (!(await canConfirm(c.env.DB, token)))
    return c.html(
      await publicPage(
        c.env.DB,
        'Link expired or used',
        '<p>Start a new signup to receive a current link.</p>',
      ),
      410,
    );
  return c.html(
    await publicPage(
      c.env.DB,
      'Confirm your subscription',
      `<p>Choose Confirm subscription to receive future editions.</p>
<form method="post" action="${publicPath('/confirm/' + encodeURIComponent(token))}"><button type="submit">Confirm subscription</button></form>`,
    ),
  );
});
core.post('/confirm/:token', async (c) => {
  c.header('Content-Security-Policy', subscriptionPagePolicy);
  const changed = await confirm(c.env.DB, c.req.param('token'));
  return changed
    ? c.html(
        await publicPage(
          c.env.DB,
          'Subscription confirmed',
          '<p>You’re on the list. Look for the next edition in your inbox.</p>',
        ),
      )
    : c.html(
        await publicPage(
          c.env.DB,
          'Link expired or used',
          '<p>Start a new signup to receive a current link.</p>',
        ),
        410,
      );
});
core.get('/unsubscribe/:token', async (c) => {
  c.header('Content-Security-Policy', subscriptionPagePolicy);
  const token = c.req.param('token');
  if (!(await unsubscribeIdentity(c.env.DB, token)))
    return c.html(
      await publicPage(
        c.env.DB,
        'Link unavailable',
        '<p>This link does not identify a mailing list subscription.</p>',
      ),
      404,
    );
  return c.html(
    await publicPage(
      c.env.DB,
      'Unsubscribe',
      `<p>Choose Unsubscribe to stop future mail from this list.</p>
<form method="post" action="${publicPath('/unsubscribe/' + encodeURIComponent(token))}"><button type="submit">Unsubscribe</button></form>`,
    ),
  );
});
core.post('/unsubscribe/:token', async (c) => {
  c.header('Content-Security-Policy', subscriptionPagePolicy);
  const changed = await unsubscribe(c.env.DB, c.req.param('token'));
  return changed
    ? c.html(
        await publicPage(
          c.env.DB,
          'You’re unsubscribed',
          '<p>The address has been removed from future sends to this list.</p>',
        ),
      )
    : c.html(
        await publicPage(
          c.env.DB,
          'Link unavailable',
          '<p>This link does not identify a mailing list subscription.</p>',
        ),
        404,
      );
});

export default core;
