import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Webhook } from 'standardwebhooks';
import { fixture, WorkerResponse } from './fixture.mjs';

test('the owner invites and revokes an individual editor on the shared publication', async (t) => {
  const {
    controls,
    db,
    origin,
    mf,
    account,
    confirm,
    link,
    sessionToken,
    auth,
    owner,
    read,
    post,
  } = await fixture(t);
  const unauth = await mf.dispatchFetch(origin + '/api/settings');
  assert.equal(unauth.status, 401);
  assert.equal(
    unauth.headers.get('Strict-Transport-Security'),
    'max-age=31536000',
  );
  assert.equal(unauth.headers.get('Cache-Control'), 'private, no-store');
  for (const path of ['/sign-in', '/sign-in/confirm', '/studio/settings']) {
    const headers = path.startsWith('/studio') ? { cookie: auth } : undefined;
    const page = await mf.dispatchFetch(origin + path, { headers });
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(page.headers.get('X-Frame-Options'), 'DENY');
    if (path.startsWith('/sign-in'))
      assert.equal(page.headers.get('Referrer-Policy'), 'no-referrer');
  }
  const previewPath = '/api/templates/letterpress/preview';
  const blockedPreview = await mf.dispatchFetch(origin + previewPath);
  assert.equal(blockedPreview.status, 401);
  assert.equal(blockedPreview.headers.get('X-Frame-Options'), 'DENY');
  const preview = await mf.dispatchFetch(origin + previewPath, {
    headers: { cookie: auth },
  });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  assert.match(
    preview.headers.get('Content-Security-Policy'),
    /(?:^|; )frame-ancestors 'self'$/,
  );
  assert.equal(preview.headers.get('Cache-Control'), 'private, no-store');
  assert.match(await preview.text(), /<h1 class="nl-display"/);
  const redirect = await mf.dispatchFetch(
    'http://newsletter.example.org/studio/settings?view=team',
    { redirect: 'manual' },
  );
  assert.equal(redirect.status, 308);
  assert.equal(
    redirect.headers.get('Location'),
    origin + '/studio/settings?view=team',
  );
  const session = await read('/api/studio/session');
  assert.deepEqual(session, { email: owner, role: 'owner' });
  assert.deepEqual((await read('/api/settings')).operator, session);
  const profile = '/api/studio/profile';
  assert.equal(
    (await post(profile, { name: 'Unauthenticated' }, 'PATCH', { cookie: '' }))
      .status,
    401,
  );
  assert.equal(
    (
      await post(profile, { name: 'Different origin' }, 'PATCH', {
        origin: 'https://other.example.org',
      })
    ).status,
    403,
  );
  assert.equal(
    (await post(profile, { name: 'x'.repeat(81) }, 'PATCH')).status,
    400,
  );
  const editedOwner = { ...session, name: 'Studio owner' };
  assert.deepEqual(
    await read(profile, { name: '  Studio owner  ' }, 'PATCH'),
    editedOwner,
  );
  assert.deepEqual((await read('/api/settings')).operator, editedOwner);
  const historicTime = '2000-01-01T00:00:00.000Z';
  await db
    .prepare('UPDATE pilot_clock SET now=? WHERE id=1')
    .bind(historicTime)
    .run();
  assert.ok(
    Math.abs(Date.parse((await read('/api/clock')).now) - Date.now()) < 5000,
  );
  await read('/api/audiences');
  assert.equal(
    await db.prepare('SELECT now FROM pilot_clock WHERE id=1').first('now'),
    historicTime,
  );
  const editor = 'editor@example.org';
  assert.equal(
    (
      await account(
        '/api/studio/sign-in',
        { email: editor },
        undefined,
        'https://other.example.org',
      )
    ).status,
    403,
  );
  assert.equal(
    (await account('/api/studio/sign-in', { email: editor })).status,
    200,
  );
  assert.equal(controls.authMail.length, 1);
  await read('/api/settings', { senderEmail: 'campaign@example.org' }, 'PATCH');
  assert.equal(
    (await account('/api/studio/team', { email: editor }, auth)).status,
    201,
  );
  assert.equal(controls.authMail.at(-1).from, 'studio@example.org');
  assert.equal(
    (await read('/api/studio/team')).find((user) => user.email === editor)
      .status,
    'invited',
  );
  const invitation = link(editor);
  assert.equal(invitation.url.href, origin + '/sign-in/confirm');
  const inviteToken = invitation.code;
  const editorCookie = sessionToken(await confirm(inviteToken));
  assert.equal((await confirm(inviteToken)).status, 400);
  const editorProfile = await post(
    profile,
    { name: 'Team editor', email: owner, role: 'owner' },
    'PATCH',
    { cookie: editorCookie },
  );
  assert.equal(editorProfile.status, 200);
  assert.deepEqual(await editorProfile.json(), {
    email: editor,
    role: 'editor',
    name: 'Team editor',
  });
  assert.deepEqual(await read('/api/studio/session'), editedOwner);
  const issue = await read('/api/issues', {
    subject: 'Shared publication edition',
  });
  const [summary] = await read('/api/issues?view=summary');
  assert.equal(summary.id, issue.id);
  assert.equal(summary.subject, issue.subject);
  assert.equal('content' in summary || 'theme' in summary, false);
  const editorIssue = await post('/api/issues/' + issue.id, undefined, 'GET', {
    cookie: editorCookie,
  });
  assert.equal(editorIssue.status, 200);
  assert.equal((await editorIssue.json()).subject, issue.subject);
  assert.equal(
    (
      await account(
        '/api/studio/team',
        { email: 'other@example.org' },
        editorCookie,
      )
    ).status,
    403,
  );
  assert.equal(
    (await read('/api/studio/team')).find((user) => user.email === editor)
      .status,
    'active',
  );
  assert.equal(
    (
      await post(
        '/api/studio/team/' + encodeURIComponent(editor),
        undefined,
        'DELETE',
      )
    ).status,
    200,
  );
  assert.equal(
    (await post('/api/issues', undefined, 'GET', { cookie: editorCookie }))
      .status,
    401,
  );
  assert.equal((await account('/api/studio/sign-out', {}, auth)).status, 200);
  assert.equal((await post('/api/settings', undefined, 'GET')).status, 401);
});

test('production Worker verifies domains, dispatches via cron and handles authenticated provider events', async (t) => {
  const { captured, attempts, secret, origin, mf, db, post, read, cron } =
    await fixture(t);
  assert.equal((await mf.dispatchFetch(origin + '/api/issues')).status, 401);
  assert.equal((await post('/api/lab/tick', { minutes: 1440 })).status, 404);
  const settings = await read(
    '/api/settings',
    {
      publication: 'Production fixture',
      senderName: 'Newsroom',
      senderEmail: 'letters@example.org',
    },
    'PATCH',
  );
  assert.equal(settings.mailMode, 'resend');
  const list = await read('/api/audiences', { name: 'Resend verification' });
  const reader = 'test-reader@example.net';
  const subscribe = await mf.dispatchFetch(origin + '/api/subscribe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ audience_id: list.id, email: reader }),
  });
  assert.equal(subscribe.status, 200);
  const confirmation = [...captured.values()].find((c) =>
    c.body.subject.startsWith('Confirm'),
  );
  assert.ok(
    confirmation,
    JSON.stringify({
      mail: await db
        .prepare(
          'SELECT result, provider_attempts, provider_due_at FROM mailbox',
        )
        .all(),
      status: await db
        .prepare('SELECT status,confirmation_error FROM members')
        .all(),
      calls: attempts.length,
    }),
  );
  assert.deepEqual(confirmation.body.to, [reader]);
  assert.match(
    confirmation.body.headers['List-Unsubscribe'],
    /https:\/\/newsletter\.example\.org\/unsubscribe\//,
  );
  const link = confirmation.body.html.match(
    /href="([^"]+\/confirm\/[^"]+)"/,
  )[1];
  assert.equal(new URL(link).origin, origin);
  assert.ok(
    (
      await mf.dispatchFetch(link, {
        method: 'POST',
        body: new URLSearchParams(),
      })
    ).ok,
  );
  const issue = await read('/api/issues', {
    audienceId: list.id,
    subject: 'Ambiguous handoff',
  });
  await read(
    '/api/issues/' + issue.id,
    {
      revision: issue.revision,
      subject: 'Ambiguous handoff',
      content: {
        title: 'Report',
        eyebrow: '',
        deck: '',
        blocks: [{ id: 'b', kind: 'text', text: 'Hello {{email}}' }],
      },
    },
    'PATCH',
  );
  const path = '/api/issues/' + issue.id;
  const preflight = await read(path + '/preflight');
  assert.equal(preflight.eligible, 1);
  assert.ok(
    preflight.checks.some((c) => c.label === 'DMARC' && c.status === 'pass'),
  );
  assert.ok(
    preflight.checks.some((c) => c.label === 'DKIM' && c.status === 'pass'),
  );
  await read(path + '/test', { email: 'test-copy@example.net' });
  assert.ok(
    [...captured.values()].some(
      (c) => c.body.to[0] === 'test-copy@example.net',
    ),
  );
  const at = new Date(Date.now() + 60000).toISOString();
  await read(path + '/schedule', { at });
  await cron();
  assert.equal((await read(path)).status, 'scheduled');
  // Move only this booking to the past, then let the exported wall-clock cron select its readers.
  const past = new Date(Date.now() - 60000).toISOString();
  await db.batch([
    db
      .prepare('UPDATE issues SET scheduled_at=? WHERE id=?')
      .bind(past, issue.id),
    db
      .prepare('UPDATE issue_schedules SET at=? WHERE issue_id=?')
      .bind(past, issue.id),
    db
      .prepare(
        "UPDATE delivery_jobs SET due_at=? WHERE kind='schedule' AND ref=?",
      )
      .bind(past, issue.id),
  ]);
  await cron();
  const sent = [...captured.values()].find(
    (c) => c.body.subject === 'Ambiguous handoff' && c.body.to[0] === reader,
  );
  assert.ok(sent);
  const report = () => read(path + '/report');
  assert.equal((await report()).recipients[0].status, 'uncertain');
  const delivery = sent.body.tags.find((t) => t.name === 'delivery').value;
  const eventId = 'msg_' + randomUUID();
  const time = new Date();
  const event = {
    type: 'email.bounced',
    created_at: time.toISOString(),
    data: {
      email_id: sent.id,
      to: [reader],
      tags: { delivery },
      bounce: { type: 'Permanent' },
    },
  };
  const raw = JSON.stringify(event);
  const headers = {
    'svix-id': eventId,
    'svix-timestamp': Math.floor(time.getTime() / 1000).toString(),
    'svix-signature': new Webhook(secret).sign(eventId, time, raw),
  };
  assert.equal(
    (await post('/api/resend/webhook', event, 'POST', { 'svix-id': eventId }))
      .status,
    401,
  );
  for (let n = 0; n < 2; n++)
    assert.ok((await post('/api/resend/webhook', event, 'POST', headers)).ok);
  await cron();
  const facts = await report();
  assert.equal(facts.counts.bounced, 1);
  assert.equal(facts.recipients[0].providerId, sent.id);
  assert.equal(
    (await read('/api/audiences/' + list.id + '/members'))[0].status,
    'bounced',
  );
  assert.equal(
    attempts.filter((a) => a.body.tags?.some((t) => t.value === delivery))
      .length,
    1,
  );
  assert.equal((await read(path + '/preflight')).eligible, 0);

  const retryAudience = await read('/api/audiences', {
    name: 'Resend retry and withdrawal',
  });
  const retryReader = 'retry-reader@example.net';
  const optedOut = 'retry-optout@example.net';
  for (const email of [retryReader, optedOut]) {
    await read('/api/audiences/' + retryAudience.id + '/members', {
      email,
      status: 'subscribed',
      evidence: 'Consented at the fixture registration desk.',
    });
  }
  const retryIssue = await read('/api/issues', {
    audienceId: retryAudience.id,
    subject: 'Ambiguous handoff',
  });
  const retryPath = '/api/issues/' + retryIssue.id;
  const approved = await read(
    retryPath,
    {
      revision: retryIssue.revision,
      content: {
        title: 'Frozen approved report',
        eyebrow: '',
        deck: '',
        blocks: [
          {
            id: 'retry-body',
            kind: 'text',
            text: 'The approved body remains fixed.',
          },
        ],
      },
    },
    'PATCH',
  );
  await read(retryPath + '/send', {});
  await cron();
  const pending = (await read(retryPath + '/report')).recipients;
  assert.deepEqual(
    pending.map((row) => row.status),
    ['uncertain', 'uncertain'],
  );
  const firstAttemptFor = (email) =>
    attempts.find((attempt) => attempt.body.to[0] === email);
  const expected = firstAttemptFor(retryReader);
  const withdrawn = firstAttemptFor(optedOut);
  const unsubscribe =
    withdrawn.body.headers['List-Unsubscribe'].match(/^<([^>]+)>$/)[1];
  assert.ok(
    (
      await mf.dispatchFetch(unsubscribe, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
      })
    ).ok,
  );
  await read(
    retryPath,
    {
      subject: 'Updated after approval',
      revision: (await read(retryPath)).revision,
      content: { ...approved.content, title: 'Changed title' },
    },
    'PATCH',
  );
  await db.batch(
    pending.map((row) =>
      db
        .prepare('UPDATE delivery_jobs SET due_at=? WHERE id=?')
        .bind(past, 'delivery-' + row.id),
    ),
  );
  await Promise.all([cron(), cron()]);
  const settled = (await read(retryPath + '/report')).recipients;
  assert.equal(
    settled.find((row) => row.email === retryReader).status,
    'accepted',
  );
  assert.equal(
    settled.find((row) => row.email === retryReader).providerId,
    captured.get(expected.key).id,
  );
  assert.equal(
    settled.find((row) => row.email === optedOut).status,
    'uncertain',
  );
  assert.deepEqual(
    attempts.filter((attempt) => attempt.body.to[0] === retryReader),
    [expected, expected],
  );
  assert.deepEqual(
    attempts.filter((attempt) => attempt.body.to[0] === optedOut),
    [withdrawn],
  );
  const optedIntent = settled.find((row) => row.email === optedOut);
  assert.equal(
    await db
      .prepare('SELECT status FROM delivery_jobs WHERE id=?')
      .bind('delivery-' + optedIntent.id)
      .first('status'),
    'done',
  );
});

const contentOf = (title) => ({
  title,
  eyebrow: '',
  deck: '',
  blocks: [{ id: 'body', kind: 'text', text: 'An approved edition.' }],
});
const addr = 'letters@example.org';
const proof = 'Signed up through a synthetic registration fixture.';

async function campaign(fixture, name, emails, title = name) {
  const { id } = await fixture.read('/api/audiences', { name });
  const route = '/api/audiences/' + id;
  const csv = [
    'email,status,consent_evidence',
    ...emails.map((email) => [email, 'subscribed', proof].join(',')),
  ].join('\n');
  await fixture.read(route + '/import', { csv });
  const issue = await fixture.read('/api/issues', { audienceId: id });
  const path = '/api/issues/' + issue.id;
  await fixture.read(
    path,
    { revision: issue.revision, content: contentOf(title) },
    'PATCH',
  );
  return { issue, path, route };
}

test('the live editorial assistant scopes OpenAI requests and stages changes for review', async (t) => {
  const f = await fixture(t, { openAI: true });
  const { controls, db, mf, origin, read, post } = f;
  const settings = await read('/api/settings');
  assert.equal(settings.assistantEnabled, true);
  assert.equal(settings.assistantProvider, 'openai');
  assert.equal(settings.assistantModel, 'gpt-6.1-terra');
  assert.doesNotMatch(JSON.stringify(settings), /openai-fixture-only/);
  const reader = 'private-reader@example.net';
  const { path } = await campaign(f, 'OpenAI editorial review', [reader]);
  const before = await read(path);
  const issue = await read(
    path,
    {
      revision: before.revision,
      content: {
        ...before.content,
        blocks: [
          ...before.content.blocks,
          { id: 'other', kind: 'text', text: 'Separate unselected paragraph.' },
        ],
      },
    },
    'PATCH',
  );
  await db
    .prepare(
      `INSERT INTO assistant_history(id,issue_id,prompt,reply,sources,operation,created_at)
    VALUES(?,?,'Old simulated instruction','Old simulated reply','["Fixture commit"]','draft','2030-01-02')`,
    )
    .bind(randomUUID(), issue.id)
    .run();
  assert.deepEqual(await read(path + '/assistant'), []);
  assert.equal(
    (await mf.dispatchFetch(origin + '/api/assistant', { method: 'POST' }))
      .status,
    401,
  );
  assert.equal((await post('/api/sources', undefined, 'GET')).status, 404);
  assert.equal(
    (
      await post('/api/assistant', {
        issue,
        prompt: 'Draft from repo activity',
        sourceIds: ['fixture'],
      })
    ).status,
    400,
  );
  assert.equal(controls.openAIRequests.length, 0);

  const complete = (reply, edit) =>
    WorkerResponse.json({
      status: 'completed',
      output: [
        {
          type: 'message',
          content: [
            { type: 'output_text', text: JSON.stringify({ reply, edit }) },
          ],
        },
      ],
    });
  const rewrite = (id) => ({
    operation: 'rewrite',
    eyebrow: null,
    title: null,
    deck: null,
    blocks: [{ id, text: 'A clearer opening.' }],
  });
  controls.openAIResponse = () =>
    complete('Tightened the opening.', rewrite('body'));
  const prompt = 'Tighten the selected paragraph.';
  const draft = await read('/api/assistant', {
    issue,
    prompt,
    mode: 'rewrite',
    blockIds: ['body'],
  });
  assert.equal(draft.operation, 'rewrite');
  assert.deepEqual(draft.issue.content.blocks, [
    { ...issue.content.blocks[0], text: 'A clearer opening.' },
    issue.content.blocks[1],
  ]);
  assert.deepEqual(draft.sources, []);
  assert.deepEqual(await read(path), issue);
  const [apiRequest] = controls.openAIRequests;
  assert.equal(apiRequest.model, 'gpt-6.1-terra');
  assert.equal(apiRequest.store, false);
  assert.equal(apiRequest.text.format.type, 'json_schema');
  assert.equal(apiRequest.text.format.strict, true);
  const context = JSON.parse(apiRequest.input);
  assert.deepEqual(context.selectedBlockIds, ['body']);
  assert.deepEqual(context.issue.content.blocks, [issue.content.blocks[0]]);
  assert.deepEqual(context.previousExchanges, []);
  assert.equal(context.issue.audienceId, undefined);
  assert.ok(!apiRequest.input.includes(reader));

  controls.openAIResponse = () =>
    complete('Please provide the release date.', { operation: 'answer' });
  const answer = await read('/api/assistant', {
    issue,
    prompt: 'Do we know the release date?',
  });
  assert.equal(answer.operation, 'answer');
  assert.deepEqual(answer.issue, issue);
  assert.deepEqual(
    JSON.parse(controls.openAIRequests[1].input).previousExchanges,
    [{ prompt, reply: draft.reply }],
  );

  controls.openAIResponse = () =>
    complete('Tightened another block.', rewrite('other'));
  const unsafe = await post('/api/assistant', {
    issue,
    prompt,
    mode: 'rewrite',
    blockIds: ['body'],
  });
  assert.equal(unsafe.status, 503);
  assert.match((await unsafe.json()).error, /unusable proposal/);
  controls.openAIResponse = () =>
    WorkerResponse.json(
      { error: { message: 'Fixture rate limit' } },
      { status: 429 },
    );
  const throttled = await post('/api/assistant', { issue, prompt });
  assert.equal(throttled.status, 503);
  assert.match((await throttled.json()).error, /usage limit/);
  assert.deepEqual(
    (await read(path + '/assistant')).map((turn) => turn.id),
    [draft.id, answer.id],
  );
  controls.openAIResponse = async () => {
    await db
      .prepare('UPDATE issues SET preheader=?, revision=revision+1 WHERE id=?')
      .bind('Saved during inference', issue.id)
      .run();
    return complete('Tightened the opening.', rewrite('body'));
  };
  const rebased = await read('/api/assistant', {
    issue,
    prompt,
    blockIds: ['body'],
  });
  assert.equal(rebased.latestIssue.preheader, 'Saved during inference');
  assert.equal(rebased.latestIssue.revision, issue.revision + 1);
  assert.equal(rebased.issue.content.blocks[0].text, 'A clearer opening.');
  assert.equal((await post('/api/assistant', { issue, prompt })).status, 409);
  controls.openAIResponse = async () => {
    await db
      .prepare("UPDATE issues SET status='sending' WHERE id=?")
      .bind(issue.id)
      .run();
    return complete('Tightened the opening.', rewrite('body'));
  };
  assert.equal(
    (await post('/api/assistant', { issue: rebased.latestIssue, prompt }))
      .status,
    409,
  );
  assert.equal((await read(path + '/assistant')).length, 3);
  assert.equal(
    (await read('/api/settings', { assistantEnabled: false }, 'PATCH'))
      .assistantEnabled,
    false,
  );
  assert.equal((await post('/api/assistant', { issue, prompt })).status, 503);
  assert.equal(controls.openAIRequests.length, 6);
});

test('the live GitHub source reads only the assigned branch and shares metadata on request', async (t) => {
  const { controls, mf, origin, read, post, db } = await fixture(t, {
    openAI: true,
    gitHub: true,
  });
  const repo = 'example-org/newsletter';
  const settings = await read('/api/settings');
  assert.equal(settings.githubEnabled, true);
  assert.equal(settings.githubSourceRepo, repo);
  assert.doesNotMatch(
    JSON.stringify(settings),
    /PRIVATE KEY|github-installation-fixture/,
  );
  assert.equal((await mf.dispatchFetch(origin + '/api/sources')).status, 401);
  await db
    .prepare(
      "INSERT INTO sources (id,repo,branch,created_at) VALUES ('old','capture/fixture','main','2026-11-28')",
    )
    .run();
  assert.deepEqual(await read('/api/sources'), []);
  assert.equal(
    (await post('/api/sources', { repo: 'other/project' })).status,
    400,
  );
  assert.equal(
    (await post('/api/sources/old', undefined, 'DELETE')).status,
    404,
  );
  assert.equal(controls.githubVisits.length, 0);
  const source = await read('/api/sources', { repo, branch: 'main' });
  const sha = 'a'.repeat(40);
  const title = 'Add the office hours signup';
  const date = '2026-11-28T12:00:00Z';
  const commits = '/api/sources/' + source.id + '/commits';
  assert.deepEqual(await read(commits + '?q=OFFICE'), [
    { sha, title, date, url: 'https://github.com/' + repo + '/commit/' + sha },
  ]);
  assert.deepEqual(await read(commits + '?q=missing'), []);
  const issue = await read('/api/issues', { subject: 'Next update' });
  controls.openAIResponse = () =>
    WorkerResponse.json({
      status: 'completed',
      output: [
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: JSON.stringify({
                reply: 'Reviewed ' + title,
                edit: { operation: 'subject', text: 'What’s new this week' },
              }),
            },
          ],
        },
      ],
    });
  const response = await read('/api/assistant', {
    issue,
    prompt: 'Suggest a subject',
    mode: 'subject',
    sourceIds: [source.id],
  });
  assert.deepEqual(response.sources, [repo + '@main · aaaaaaaa · ' + title]);
  const input = controls.openAIRequests[0].input;
  assert.deepEqual(JSON.parse(input).repositoryCommits, [
    { repo, branch: 'main', sha, title, date },
  ]);
  assert.doesNotMatch(
    input,
    /Private commit explanation|github-author@example\.net|github-installation-fixture/,
  );
  const visits = controls.githubVisits.length;
  const unsourced = await read('/api/assistant', {
    issue,
    prompt: 'Suggest another subject',
    mode: 'subject',
  });
  const unsourcedInput = JSON.parse(controls.openAIRequests[1].input);
  assert.deepEqual(unsourced.sources, []);
  assert.equal(unsourcedInput.repositoryCommits, undefined);
  assert.deepEqual(unsourcedInput.previousExchanges, []);
  assert.equal(controls.githubVisits.length, visits);
  assert.equal(
    controls.githubVisits.filter(([method]) => method === 'POST').length,
    1,
  );
  controls.githubStatus = 429;
  const limited = await post(commits, undefined, 'GET');
  assert.equal(limited.status, 503);
  assert.match((await limited.json()).error, /request limit/);
  await read('/api/settings', { githubEnabled: false }, 'PATCH');
  assert.equal((await post(commits, undefined, 'GET')).status, 503);
});

test('live setup provisions signed events, installs layouts, and excludes simulations', async (t) => {
  const f = await fixture(t, { workerSecret: false });
  const { controls, origin, read, post, secret } = f;
  assert.equal(
    (await read('/api/templates')).filter((item) => item.builtIn).length,
    7,
  );
  assert.equal(
    (await read('/api/issues')).length,
    0,
    'the built-ins migration added no demo issues',
  );
  const settings = await read(
    '/api/settings',
    { senderName: 'Journal', senderEmail: addr },
    'PATCH',
  );
  assert.equal(settings.assistantEnabled, false);
  assert.equal(settings.assistantProvider, null);
  assert.equal(settings.githubEnabled, false);
  assert.equal(settings.crmEnabled, false);
  const updated = await read(
    '/api/settings',
    { transport: 'unavailable', crmEnabled: true },
    'PATCH',
  );
  assert.equal(updated.transport, 'connected');
  assert.equal(updated.crmEnabled, false);
  const issue = await read('/api/issues', {});
  for (const path of [
    '/api/lab',
    '/api/crm/contacts',
    '/api/sources',
    '/api/issues/' + issue.id + '/assistant',
  ]) {
    assert.equal((await post(path, undefined, 'GET')).status, 404, path);
  }
  assert.equal((await post('/api/assistant', {})).status, 404);
  assert.deepEqual(await read('/api/settings/senders'), {
    domains: ['example.org'],
  });
  const initial = await read('/api/tracking');
  assert.equal(initial.source, null);
  const flow = await read('/api/flows', {
    name: 'Sender setup check',
    audienceId: (await read('/api/audiences'))[0].id,
    starter: 'welcome',
  });
  const flowPath = '/api/flows/' + flow.id;
  const activate = () =>
    post(flowPath, { status: 'live', revision: flow.revision }, 'PATCH');
  assert.match(flow.steps[0].emailProblem, /Resend webhook/i);
  assert.equal((await activate()).status, 409);
  assert.equal(initial.endpoint, origin + '/api/resend/webhook');
  assert.equal(
    (
      await post('/api/issues/' + issue.id + '/test', {
        email: 'before-setup@example.net',
      })
    ).status,
    503,
  );
  assert.equal(f.attempts.length, 0);
  controls.webhookStatus = 403;
  const refused = await post('/api/tracking');
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /cannot manage webhooks/);
  assert.equal(
    (await read('/api/tracking/secret', { secret }, 'PUT')).source,
    'studio',
  );
  controls.webhookStatus = 200;
  for (let i = 0; i < 2; i++) {
    const setup = await read('/api/tracking', {});
    assert.equal(setup.source, 'studio');
    assert.equal(setup.signing_secret, undefined);
  }
  assert.equal(controls.registrations, 1);
  const started = await campaign(f, 'Sender diagnostics', [
    'diagnostics@example.net',
  ]);
  controls.domainStatus = 403;
  assert.equal((await read(flowPath)).steps[0].emailProblem, null);
  const checks = await read(started.path + '/preflight');
  assert.equal(
    checks.checks.find((row) => row.label === 'Sender and domain').status,
    'warn',
  );
  await read(started.path + '/test', {
    email: 'restricted-key-test@example.net',
  });

  await read(started.path + '/schedule', {
    at: new Date(Date.now() + 60_000).toISOString(),
  });
  const past = new Date(Date.now() - 60_000).toISOString();
  await f.db.batch([
    f.db
      .prepare('UPDATE issue_schedules SET at=? WHERE issue_id=?')
      .bind(past, started.issue.id),
    f.db
      .prepare(
        "UPDATE delivery_jobs SET due_at=? WHERE kind='schedule' AND ref=?",
      )
      .bind(past, started.issue.id),
  ]);
  controls.domainStatus = 503;
  assert.match((await read(flowPath)).steps[0].emailProblem, /503/);
  assert.equal((await activate()).status, 409);
  await f.cron();
  const waiting = await read(started.path);
  assert.equal(waiting.status, 'scheduled');
  assert.match(waiting.deliveryDetail, /Resend.*HTTP 503/);
  controls.domainStatus = 200;
  await f.db
    .prepare(
      "UPDATE delivery_jobs SET due_at=? WHERE kind='schedule' AND ref=?",
    )
    .bind(past, started.issue.id)
    .run();
  await f.cron();
  assert.equal((await read(started.path)).status, 'sent');
  assert.equal((await read(started.path)).deliveryDetail, null);
});

test('live reminders preserve a valid link and count accepted notices only', async (t) => {
  const { read, db, controls, origin, mf, captured } = await fixture(t);
  await read(
    '/api/settings',
    { senderName: 'Journal', senderEmail: addr },
    'PATCH',
  );
  const { id } = await read('/api/audiences', {
    name: 'Confirmation failure recovery',
  });
  const route = '/api/audiences/' + id;
  const email = 'notice-recovery@example.net';
  await read('/api/subscribe', { email, audienceId: id });
  const linkOf = (mail) =>
    mail.body.html.match(/href="([^"]+\/confirm\/[^"]+)"/)[1];
  const [first] = [...captured.values()];
  const original = linkOf(first);
  const yesterday = new Date(Date.now() - 25 * 3600_000).toISOString();
  await db
    .prepare('UPDATE members SET last_confirmation_at=? WHERE email=?')
    .bind(yesterday, email)
    .run();
  controls.emailFailure = () => ({ status: 403, name: 'validation_error' });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await read(route + '/remind', {}), {
      sent: 0,
      failed: 1,
      queued: 0,
      due: 1,
    });
    const [member] = await read(route + '/members');
    assert.equal(member.confirmationCount, 1);
    assert.equal(member.lastConfirmationAt, yesterday);
    assert.equal((await mf.dispatchFetch(original)).status, 200);
  }
  controls.emailFailure = () => null;
  assert.equal((await read(route + '/remind', {})).sent, 1);
  assert.equal((await read(route + '/members'))[0].confirmationCount, 2);
  const accepted = [...captured.values()];
  assert.equal(accepted.length, 2);
  assert.equal(linkOf(accepted[1]), original);
  assert.equal(new URL(original).origin, origin);
  assert.equal(
    (await mf.dispatchFetch(original, { method: 'POST' })).status,
    200,
  );
});

test('live delivery paces small campaigns and safely retries with a corrected sender', async (t) => {
  const f = await fixture(t);
  const { controls, captured, attempts, db, read, cron } = f;
  await read(
    '/api/settings',
    { senderName: 'Before correction', senderEmail: addr },
    'PATCH',
  );
  controls.rateLimit = 10;
  const addresses = Array.from(
    { length: 65 },
    (_, index) => 'reader-' + index + '@example.net',
  );
  const bulk = await campaign(f, 'Paced handoff', addresses);
  await read(bulk.path + '/send', {});
  for (let i = 0; i < 3; i++) await cron();
  const totals = (await read(bulk.path + '/report')).counts;
  assert.deepEqual(
    [totals.total, totals.accepted, totals.queued, totals.failed],
    [65, 65, 0, 0],
  );
  assert.equal(attempts.length, 65);
  assert.equal(captured.size, 65);

  const rejected = 'fix-sender@example.net';
  const partial = await campaign(f, 'Correct the rejected sender', [
    'already-accepted@example.net',
    rejected,
  ]);
  controls.emailFailure = (body) =>
    body.to.includes(rejected) && body.from.includes(addr)
      ? { status: 403, name: 'validation_error' }
      : null;
  await read(partial.path + '/send', {});
  await cron();
  assert.equal((await read(partial.path)).deliveryPartial, true);
  const first = attempts.find((row) => row.body.to.includes(rejected));
  const accepted = (await read(partial.path + '/report')).recipients.find(
    (row) => row.email === 'already-accepted@example.net',
  );
  await read(
    '/api/settings',
    { senderName: 'Corrected sender', senderEmail: 'corrected@example.org' },
    'PATCH',
  );
  const draft = await read(partial.path);
  await read(
    partial.path,
    { revision: draft.revision, content: contentOf('Edit after approval') },
    'PATCH',
  );
  assert.equal((await read(partial.path + '/retry', {})).queued, 1);
  await cron();
  const [old, corrected] = attempts.filter((row) =>
    row.body.to.includes(rejected),
  );
  assert.deepEqual(old, first);
  assert.notEqual(corrected.key, first.key);
  assert.match(corrected.body.from, /corrected@example\.org/);
  assert.match(corrected.body.html, /Correct the rejected sender/);
  assert.doesNotMatch(corrected.body.html, /Edit after approval/);
  assert.equal((await read(partial.path)).deliveryPartial, false);
  assert.equal(
    (await read(partial.path + '/report')).recipients.find(
      (row) => row.email === accepted.email,
    ).providerId,
    accepted.providerId,
  );

  const timed = await campaign(f, 'Provider backoff', ['backoff@example.net']);
  await read(timed.path + '/send', {});
  controls.emailFailure = (body) =>
    body.to.includes('backoff@example.net')
      ? {
          status: 429,
          name: 'rate_limit_exceeded',
          headers: { 'Retry-After': '75' },
        }
      : null;
  await cron();
  const [queued] = (await read(timed.path + '/report')).recipients;
  assert.equal(queued.status, 'queued');
  const due = await db
    .prepare('SELECT due_at FROM delivery_jobs WHERE id=?')
    .bind('delivery-' + queued.id)
    .first('due_at');
  assert.ok(Date.parse(due) - Date.parse(queued.attemptedAt) >= 74_000);
  assert.equal(
    await db
      .prepare('SELECT cycle_attempts FROM deliveries WHERE id=?')
      .bind(queued.id)
      .first('cycle_attempts'),
    0,
  );
  await cron();
  assert.equal(
    attempts.filter((row) => row.body.to.includes('backoff@example.net'))
      .length,
    1,
  );
  await db
    .prepare('UPDATE resend_dispatch_gate SET blocked_until=0 WHERE id=1')
    .run();
  await db
    .prepare('UPDATE delivery_jobs SET due_at=? WHERE id=?')
    .bind(new Date(Date.now() - 60000).toISOString(), 'delivery-' + queued.id)
    .run();
  controls.emailFailure = () => null;
  await cron();
  assert.equal((await read(timed.path + '/report')).counts.accepted, 1);

  const quota = await campaign(f, 'Provider quota', ['quota@example.net']);
  controls.emailFailure = () => ({
    status: 429,
    name: 'daily_quota_exceeded',
    headers: { 'Retry-After': '3600' },
  });
  await read(quota.path + '/send', {});
  await cron();
  const [refusal] = (await read(quota.path + '/report')).recipients;
  assert.equal(refusal.status, 'failed');
  assert.match(refusal.detail, /quota reached/);
  await cron();
  assert.equal(
    attempts.filter((row) => row.body.to.includes('quota@example.net')).length,
    1,
  );
});

test('missing credentials keep the studio private and never enable fixture delivery', async (t) => {
  const { mf, origin, db, attempts } = await fixture(t, {
    authenticate: false,
    resendKey: false,
  });
  const get = (path) => mf.dispatchFetch(origin + path, { redirect: 'manual' });
  assert.equal(
    (await get('/studio/overview')).headers.get('Location'),
    '/sign-in',
  );
  assert.equal((await get('/api/settings')).status, 401);
  for (const path of [
    '/studio/lab',
    '/api/lab',
    '/api/crm/contacts',
    '/api/sources',
    '/api/assistant',
  ]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await get('/signup')).status, 503);
  assert.equal(
    (await db.prepare('SELECT count(*) AS total FROM mailbox').first()).total,
    0,
  );
  assert.equal(attempts.length, 0);
});

test('a legacy capture configuration requires an explicit upgrade', async (t) => {
  const { mf, origin, attempts } = await fixture(t, {
    authenticate: false,
    mailMode: 'capture',
  });
  const result = await mf.dispatchFetch(origin + '/api/settings');
  assert.equal(result.status, 503);
  assert.match((await result.json()).error, /MAIL_MODE/);
  assert.equal(attempts.length, 0);
});
