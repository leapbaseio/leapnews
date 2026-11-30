import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';

const base = process.env.PILOT_URL ?? 'http://127.0.0.1:8846';
const request = (path, options) => fetch(new URL(path, base), options);
const write = (path, body, method = 'POST') =>
  request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
async function json(operation, status = 200) {
  const response = await operation;
  const text = await response.text();
  assert.equal(response.status, status, text);
  return JSON.parse(text);
}
async function newAudience() {
  return json(
    write('/api/audiences', { name: `Core check ${randomUUID()}` }),
    201,
  );
}

test('revisions, template snapshots and safe email personalization', async () => {
  const templates = await json(request('/api/templates'));
  assert.equal(templates.filter((row) => row.builtIn).length, 7);
  const blank = await json(write('/api/issues', {}), 201);
  const content = {
    eyebrow: '',
    title: '',
    deck: '',
    blocks: [
      {
        id: 'title',
        kind: 'heading',
        text: 'For {{first_name | default: "our readers"}}',
        preset: 'display',
      },
      {
        id: 'copy',
        kind: 'text',
        text: '**Typed** {{first_name}} / {{unknown}}. [Bad merge]({{email}})',
      },
      {
        id: 'custom',
        kind: 'html',
        text: '<script>window.alert(1)</script><form><input></form><em>Italic',
      },
      {
        id: 'outlook',
        kind: 'html',
        text: '<!--[if mso]><table><tr><td bgcolor="#112233" style="background:#112233;color:rgb(255,255,255)">Outlook<script>unsafeContent()</script></td></tr></table><![endif]--><a href="tel:+12025550100">Call</a><a href="https://example.test/events?subscriber={{email}}">Event</a><a href="https://{{email}}/events">Invalid destination</a>',
      },
      {
        id: 'linked-photo',
        kind: 'image',
        text: '',
        url: 'https://example.test/photo.png',
        href: 'https://example.test/album',
      },
      { id: 'last', kind: 'text', text: 'The next block' },
    ],
  };
  const saved = await json(
    write(
      `/api/issues/${blank.id}`,
      {
        revision: blank.revision,
        content,
        preheader: 'Edition for {{ first_name | friend }}',
        theme: { accent: '#123456', bodyFont: 'inter', pagePadding: 28 },
        mobileTheme: { accent: '#123456', bodySize: 21 },
      },
      'PATCH',
    ),
  );
  assert.equal(saved.subject, content.blocks[0].text);
  assert.deepEqual(saved.mobileTheme, { bodySize: 21 });
  const conflict = await json(
    write(
      `/api/issues/${blank.id}`,
      { revision: blank.revision, subject: 'Old revision' },
      'PATCH',
    ),
    409,
  );
  assert.equal(conflict.issue.revision, saved.revision);
  await json(
    write(
      `/api/issues/${blank.id}`,
      { revision: saved.revision, theme: { padding: 1000 } },
      'PATCH',
    ),
    400,
  );
  const { html } = await json(
    write('/api/preview', {
      issue: saved,
      recipient: { firstName: '*[<Reader>]*', email: 'alpha@example.test' },
    }),
  );
  assert.match(html, /\*\[&lt;Reader&gt;\]\*/);
  assert.match(html, /<strong>Typed<\/strong>/);
  assert.match(html, /{{unknown}}/);
  assert.match(html, /<em>Italic<\/em>/);
  assert.match(html, /font-size:21px!important/);
  assert.match(
    html,
    /<!--\[if mso\]><table>.*bgcolor="#112233" style="background:#112233;color:rgb\(255,255,255\)".*<!\[endif\]-->/,
  );
  assert.match(html, /href="tel:\+12025550100"/);
  assert.match(
    html,
    /href="https:\/\/example\.test\/events\?subscriber=alpha%40example\.test"/,
  );
  assert.match(html, /href="https:\/\/example\.test\/album"><img/);
  assert.match(html, /font-family:Inter,/);
  assert.match(html, /class="nl-page-pad"[^>]+padding:28px 28px/);
  assert.doesNotMatch(html, /unsafeContent|href="https:\/\/alpha/);
  assert.doesNotMatch(
    html,
    /<script|<form|<input|href="alpha@example.test"|<em>Italic[\s\S]*The next block<\/em>/,
  );
  const fallback = await json(
    write('/api/preview', { issue: saved, recipient: {} }),
  );
  assert.match(fallback.html, /For our readers/);
  const template = await json(
    write('/api/templates', {
      issueId: saved.id,
      revision: saved.revision,
      name: 'Core proof',
    }),
    201,
  );
  const created = await json(
    write('/api/issues', { templateId: template.id }),
    201,
  );
  await json(request(`/api/templates/${template.id}`, { method: 'DELETE' }));
  const resumed = await json(request(`/api/issues/${created.id}`));
  assert.deepEqual(resumed.content, saved.content);
  assert.deepEqual(resumed.theme, saved.theme);
  assert.deepEqual(resumed.mobileTheme, saved.mobileTheme);
  assert.equal(resumed.preheader, saved.preheader);
  assert.equal(resumed.templateId, null);
});

test('CSV confirmation evidence, active list optouts and safe export round-trip', async () => {
  const audience = await newAudience();
  const tenant = await newAudience();
  const url = `/api/audiences/${audience.id}`;
  const csv =
    '\uFEFFAddress;Full Name;State;Proof;Opt-in date\n' +
    'Pending@EXAMPLE.test;A Pending;active;none;\n' +
    'withdraw@example.test;A Reader;active;Signed before the studio visit;\n' +
    'withdraw@example.test;A Reader;withdrawn;;\n' +
    'keep@example.test;"=NAME Reader";active;"Row proof with ""quotes""\nand second line";2029-09-05T12:00:00Z\n' +
    'not-an-address;Invalid;active;;\n';
  const mapping = {
    email: 'Address',
    fullName: 'Full Name',
    status: 'State',
    evidence: 'Proof',
    consentAt: 'Opt-in date',
  };
  const planned = await json(
    write(`${url}/import`, { csv, mapping, preview: true }),
  );
  assert.equal(planned.rows.length, 5);
  assert.equal(planned.invalid, 1);
  assert.equal(planned.added, 3);
  assert.deepEqual(await json(request(`${url}/members`)), []);
  const imported = await json(write(`${url}/import`, { csv, mapping }));
  assert.equal(imported.added, 3);
  const saved = new Map(
    (await json(request(`${url}/members`))).map((row) => [row.email, row]),
  );
  assert.equal(saved.get('pending@example.test').status, 'pending');
  assert.equal(saved.get('withdraw@example.test').status, 'unsubscribed');
  assert.equal(
    saved.get('keep@example.test').consentAt,
    '2029-09-05T12:00:00.000Z',
  );
  const freshProof = 'Documented consent from the recent workshop.';
  const promoted = await json(
    write(`${url}/import`, {
      csv: `email,status,evidence
pending@example.test,subscribed,${freshProof}
`,
    }),
  );
  assert.equal(promoted.updated, 1);
  const promotedMember = (
    await json(request(`${url}/members?q=pending%40example.test`))
  )[0];
  assert.equal(promotedMember.status, 'subscribed');
  assert.equal(promotedMember.evidence, freshProof);
  await json(
    request(`${url}/members/${saved.get('withdraw@example.test').id}`, {
      method: 'DELETE',
    }),
  );
  const rerun = await json(
    write(`${url}/import`, {
      csv: 'email,status,evidence\nwithdraw@example.test,subscribed,undocumented later claim\n',
    }),
  );
  assert.equal(rerun.suppressed, 1);
  const exported = await request(`${url}/export`);
  assert.equal(exported.status, 200);
  const roundTripCsv = await exported.text();
  assert.match(roundTripCsv, /"'=NAME"/);
  await json(
    write(`/api/audiences/${tenant.id}/import`, { csv: roundTripCsv }),
  );
  const roundTrip = (
    await json(
      request(
        `/api/audiences/${tenant.id}/members?status=subscribed&q=keep%40example.test`,
      ),
    )
  )[0];
  assert.equal(roundTrip.firstName, '=NAME');
  assert.equal(roundTrip.evidence, saved.get('keep@example.test').evidence);
});

test('confirmation GET is inert, POST is single use and operator reminders respect cooldown', async () => {
  const audience = await newAudience();
  const email = `test-${randomUUID()}@example.test`;
  const url = `/api/audiences/${audience.id}`;
  const member = await json(write(`${url}/members`, { email }), 201);
  assert.equal(member.confirmationDue, 'first');
  const initial = await json(request('/api/lab'));
  assert.equal(
    initial.mailbox.filter((row) => row.recipient === email).length,
    0,
  );
  assert.equal(
    (await json(write(`${url}/remind`, { memberId: member.id }))).sent,
    1,
  );
  assert.equal(
    (await json(write(`${url}/remind`, { memberId: member.id }))).sent,
    0,
  );
  const sent = (await json(request('/api/lab'))).mailbox.find(
    (row) => row.recipient === email,
  );
  assert.equal(sent?.kind, 'confirmation');
  const link = sent.html.match(/href="([^"]+\/confirm\/[^"]+)"/)?.[1];
  assert.ok(link);
  assert.equal((await request(link)).status, 200);
  assert.equal((await json(request(`${url}/members`)))[0].status, 'pending');
  const results = await Promise.all([
    request(link, { method: 'POST' }),
    request(link, { method: 'POST' }),
  ]);
  assert.deepEqual(results.map((item) => item.status).sort(), [200, 410]);
  const [confirmed] = await json(request(`${url}/members`));
  assert.equal(confirmed.status, 'subscribed');
  assert.equal(confirmed.source, 'operator-confirmation');
});

test('R2 returns original upload bytes and rejects unsupported content', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+dX1sAAAAASUVORK5CYII=',
    'base64',
  );
  const file = new FormData();
  file.append('file', new Blob([png], { type: 'image/png' }), 'sample.png');
  const { url } = await json(
    request('/api/images', { method: 'POST', body: file }),
    201,
  );
  const retrieved = await request(url);
  assert.equal(retrieved.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(Buffer.from(await retrieved.arrayBuffer()), png);
  await json(request('/media/missing.png'), 404);
  const bad = new FormData();
  bad.append(
    'file',
    new Blob(['<svg/>'], { type: 'image/svg+xml' }),
    'sample.svg',
  );
  await json(request('/api/images', { method: 'POST', body: bad }), 415);
});

test('public signup is list-scoped and neutral across a harmless duplicate and honeypot', async () => {
  const { id } = await newAudience();
  const address = `public-${randomUUID()}@example.test`;
  const decoy = `decoy-${randomUUID()}@example.test`;
  const form = await request(`/signup?audienceId=${id}`);
  assert.equal(form.status, 200);
  assert.match(await form.text(), new RegExp(`name="audienceId"[^>]*${id}`));
  assert.match(await (await request('/widget.js')).text(), /dataset\.audience/);
  const origin = 'http://127.0.0.1:8765';
  const preflight = await request('/api/subscribe', {
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
  const submit = (email, website = '') =>
    json(
      request('/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ audienceId: id, email, website }),
      }),
    );
  assert.deepEqual(await submit(address), await submit(decoy, 'bot trap'));
  assert.deepEqual(await submit(address), {
    ok: true,
    message: 'Check your inbox for a confirmation link if a message is due.',
  });
  const members = await json(request(`/api/audiences/${id}/members`));
  assert.deepEqual(
    members.map((item) => [item.email, item.status]),
    [[address, 'pending']],
  );
  const hits = (await json(request('/api/lab'))).mailbox.filter(
    (row) => row.recipient === address,
  );
  assert.equal(hits.length, 1);
  const link = hits[0].html.match(/href="([^"]+\/confirm\/[^"]+)"/)?.[1];
  assert.equal((await request(link, { method: 'POST' })).status, 200);
  assert.equal(
    (await json(request(`/api/audiences/${id}/members`)))[0].source,
    'signup',
  );
});

test('assistant proposal cites configured simulation activity and CRM import respects proof and holds', async () => {
  const { id } = await newAudience();
  const repo = `fieldnotes/material-${randomUUID().slice(0, 8)}`;
  const source = await json(
    write('/api/sources', {
      repo: `https://github.com/${repo.toUpperCase()}.git/`,
    }),
    201,
  );
  assert.equal(source.repo, repo);
  const latest = (
    await json(request(`/api/sources/${source.id}/commits?q=materials`))
  )[0];
  assert.ok(latest.title);
  const issue = await json(write('/api/issues', { audienceId: id }), 201);
  const { sources, issue: proposed } = await json(
    write('/api/assistant', {
      issue,
      prompt: 'Draft from the configured repository',
      mode: 'draft',
      sourceIds: [source.id],
    }),
  );
  assert.ok(sources.some((line) => line.includes(latest.sha)));
  assert.ok(
    proposed.content.blocks.some((block) => block.text.includes(latest.title)),
  );
  assert.deepEqual(
    (await json(request(`/api/issues/${issue.id}/assistant`)))[0].sources,
    sources,
  );
  assert.equal(
    (await json(request(`/api/issues/${issue.id}`))).revision,
    issue.revision,
  );
  await json(
    write('/api/assistant', {
      issue,
      prompt: 'Use title 999 padding 12',
      mode: 'design',
    }),
    400,
  );
  assert.equal(
    (await json(request(`/api/issues/${issue.id}/assistant`))).length,
    1,
  );
  await json(request(`/api/sources/${source.id}`, { method: 'DELETE' }));
  await json(request(`/api/sources/${source.id}/commits`), 404);
  const crm = await json(request(`/api/crm/contacts?audienceId=${id}&limit=3`));
  assert.equal(crm.contacts.length, 3);
  const contact = crm.contacts.find((item) => item.status === 'available');
  assert.ok(contact);
  await json(
    write(`/api/audiences/${id}/import-crm`, {
      ids: [contact.id],
      evidence: 'yes',
    }),
    400,
  );
  const imported = await json(
    write(`/api/audiences/${id}/import-crm`, {
      ids: [contact.id, 'crm-does-not-exist'],
      evidence: 'Signed source documentation from the studio.',
    }),
  );
  assert.equal(imported.invalid, 1);
  assert.equal(imported.added, 1);
  const [member] = await json(request(`/api/audiences/${id}/members`));
  assert.equal(member.source, 'crm');
  assert.equal(member.status, 'subscribed');
});

test('manual addition records documented consent while preserving durable list withdrawals', async () => {
  const { id } = await newAudience();
  const url = `/api/audiences/${id}`;
  const email = `documented-${randomUUID()}@example.test`;
  const evidence = 'Signed consent card from the book fair.';
  const member = await json(write(`${url}/members`, { email, evidence }), 201);
  assert.equal(member.status, 'subscribed');
  assert.equal(member.source, 'manual');
  assert.equal(member.evidence, evidence);
  assert.match(member.consentAt, /Z$/);
  assert.equal(member.confirmationDue, null);
  assert.equal(
    (await json(request('/api/lab'))).mailbox.filter(
      (row) => row.recipient === email,
    ).length,
    0,
  );
  await json(
    write(`${url}/import`, { csv: `email,status\n${email},unsubscribed` }),
  );
  await json(request(`${url}/members/${member.id}`, { method: 'DELETE' }));
  const suppressed = await json(
    write(`${url}/members`, { email, evidence }),
    201,
  );
  assert.equal(suppressed.status, 'unsubscribed');
  assert.equal(suppressed.consentAt, null);
});

test('image sizing from the editor stays relative to the email column', async () => {
  const [issue] = await json(request('/api/issues'));
  const block = {
    id: 'proof-image',
    kind: 'image',
    text: '',
    url: '/images/print-table.jpg',
    width: 50,
    align: 'right',
  };
  const preview = await json(
    write('/api/preview', {
      issue: { ...issue, content: { ...issue.content, blocks: [block] } },
      blockId: block.id,
    }),
  );
  assert.match(preview.html, /margin:0 0 0 auto;width:50%;max-width:100%/);
});

test('renders the Display fallback, inline Markdown lists and the re-engagement preview action', async () => {
  const blank = await json(write('/api/issues', {}), 201);
  const content = {
    eyebrow: '',
    title: '',
    deck: '',
    blocks: [
      { id: 'earlier-heading', kind: 'heading', text: 'Earlier section' },
      {
        id: 'display-copy',
        kind: 'text',
        preset: 'display',
        text: 'Primary display',
      },
      {
        id: 'examples',
        kind: 'list',
        text: '**Bold** and [a guide](https://example.test)\n*For {{ first_name | reader }}*',
      },
      { id: 'rule', kind: 'divider', text: '' },
      {
        id: 'example-image',
        kind: 'image',
        text: 'Sample caption',
        url: 'https://example.test/image.png',
      },
    ],
  };
  const saved = await json(
    write(
      `/api/issues/${blank.id}`,
      {
        revision: blank.revision,
        content,
        theme: {
          headingFont: 'sans',
          bodyFont: 'mono',
          link: '#1122aa',
          border: '#334455',
          secondary: '#555566',
          imageRadius: 14,
          autoButtonText: false,
          buttonText: '#ffeeaa',
        },
        mobileTheme: { padding: blank.theme.padding, headingFont: 'mono' },
      },
      'PATCH',
    ),
  );
  assert.equal(saved.subject, 'Primary display');
  assert.equal(saved.mobileTheme.padding, blank.theme.padding);
  const recipient = { firstName: 'Taylor' };
  const ordinary = await json(
    write('/api/preview', { issue: saved, recipient }),
  );
  assert.doesNotMatch(ordinary.html, /Keep me subscribed/);
  const { html } = await json(
    write('/api/preview', {
      issue: { ...saved, inactivityDays: 30 },
      recipient,
    }),
  );
  assert.match(
    html,
    /<h1 class="nl-display"[^>]*font-family:Arial, Helvetica, sans-serif[^>]*>Primary display<\/h1>/,
  );
  assert.match(
    html,
    /<li><strong>Bold<\/strong> and <a href="https:\/\/example.test"[^>]*color:#1122aa[^>]*>a guide<\/a><\/li>/,
  );
  assert.match(html, /<li><em>For Taylor<\/em><\/li>/);
  assert.match(html, /<hr class="nl-divider"[^>]*#334455/);
  assert.match(html, /<img class="nl-image"[^>]*border-radius:14px/);
  assert.match(
    html,
    /<a class="nl-button nl-button-filled" href="#keep-preview"[^>]*color:#ffeeaa[^>]*>Keep me subscribed<\/a>/,
  );
  assert.match(
    html,
    /<div class="nl-secondary"[^>]*color:#555566[^>]*>Sample caption<\/div>/,
  );

  const patched = await json(
    write(
      `/api/issues/${blank.id}`,
      { revision: saved.revision, theme: { bodySize: 18 } },
      'PATCH',
    ),
  );
  assert.equal(patched.theme.link, '#1122aa');
  const reset = await json(
    write(
      `/api/issues/${blank.id}`,
      { revision: patched.revision, theme: blank.theme, replaceTheme: true },
      'PATCH',
    ),
  );
  assert.equal(reset.theme.link, undefined);
  assert.equal(reset.theme.bodyFont, undefined);
  assert.equal(reset.theme.imageRadius, 0);
});
