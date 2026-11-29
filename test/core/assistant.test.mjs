import assert from 'node:assert/strict';
import test from 'node:test';

const origin = process.env.PILOT_URL;
assert.ok(origin, 'Set PILOT_URL to the isolated local Worker.');
const issuePath = (id) => '/api/issues/' + id;
const texts = (issue) => issue.content.blocks.map((item) => item.text);

async function api(
  path,
  input,
  status = 200,
  method = input === undefined ? 'GET' : 'POST',
) {
  const response = await fetch(origin + path, {
    method,
    ...(input === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        }),
  });
  const body = await response.text();
  assert.equal(response.status, status, body);
  return JSON.parse(body);
}

async function issue() {
  const copy = await api('/api/issues', { subject: 'A field report' }, 201);
  return api(
    issuePath(copy.id),
    {
      revision: copy.revision,
      content: {
        eyebrow: '',
        title: '',
        deck: '',
        blocks: [
          { id: 'first', kind: 'text', text: 'The first paragraph.' },
          { id: 'second', kind: 'text', text: 'The second paragraph.' },
          { id: 'third', kind: 'quote', text: 'The quotation.' },
        ],
      },
    },
    200,
    'PATCH',
  );
}

test('assistant edits only selected blocks and repeats the effective instruction within the same issue', async () => {
  const current = await issue();
  const ask = (options, expected = 200) =>
    api('/api/assistant', { issue: current, ...options }, expected);
  const first = await ask({
    prompt: 'Rewrite to "The studio opens Saturday."',
    blockIds: ['first', 'third'],
  });
  assert.deepEqual(first.blockIds, ['first', 'third']);
  assert.deepEqual(texts(first.issue), [
    'The studio opens Saturday.',
    'The second paragraph.',
    'The studio opens Saturday.',
  ]);

  const repeated = await ask({ prompt: 'Same instruction.' });
  assert.deepEqual(repeated.blockIds, first.blockIds);
  assert.deepEqual(texts(repeated.issue), texts(first.issue));
  const retargeted = await ask({
    prompt: 'Do that again.',
    blockIds: ['second'],
  });
  assert.deepEqual(texts(retargeted.issue), [
    'The first paragraph.',
    'The studio opens Saturday.',
    'The quotation.',
  ]);
  const styled = await ask({
    prompt: 'Set the padding to 21 and alignment to right',
    blockIds: ['first', 'third'],
  });
  assert.deepEqual(
    styled.issue.content.blocks.map(({ padding, align }) => [padding, align]),
    [
      [21, 'right'],
      [undefined, undefined],
      [21, 'right'],
    ],
  );

  const history = await api(issuePath(current.id) + '/assistant');
  assert.deepEqual(
    history.map((turn) => turn.blockIds),
    [['first', 'third'], ['first', 'third'], ['second'], ['first', 'third']],
  );
  assert.equal(history[1].prompt, 'Same instruction.');
  assert.deepEqual(texts(await api(issuePath(current.id))), texts(current));
  await ask(
    { prompt: 'Rewrite these blocks', blockIds: ['first', 'first'] },
    400,
  );
  const unrelated = await issue();
  await api(
    '/api/assistant',
    { issue: unrelated, prompt: 'Same instruction.' },
    400,
  );
});

test('assistant places an uploaded image at the selected blocks without fabricating image analysis', async () => {
  const current = await issue();
  const form = new FormData();
  const sample = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+dX1sAAAAASUVORK5CYII=',
    'base64',
  );
  form.append('file', new Blob([sample], { type: 'image/png' }), 'sample.png');
  const response = await fetch(origin + '/api/images', {
    method: 'POST',
    body: form,
  });
  assert.equal(response.status, 201);
  const { url } = await response.json();
  const attachment = { url, alt: 'Ink proof from the studio' };
  const ask = (options, expected = 200) =>
    api('/api/assistant', { issue: current, attachment, ...options }, expected);
  await ask({ prompt: 'Describe the attached image.' }, 400);
  await ask(
    {
      prompt: 'Insert the attachment.',
      attachment: { url: 'https://example.test/unverified.png' },
    },
    400,
  );
  const copied = await ask({
    prompt: 'Rewrite to "Ink studio."',
    blockIds: ['first'],
  });
  assert.equal(
    copied.issue.content.blocks.some((block) => block.kind === 'image'),
    false,
  );
  const image = await ask({
    prompt: 'Insert the attached image.',
    blockIds: ['second', 'first'],
  });
  assert.equal(image.operation, 'image');
  const [third] = image.issue.content.blocks.slice(2);
  assert.deepEqual(
    { kind: third.kind, url: third.url, alt: third.alt },
    { kind: 'image', ...attachment },
  );
  assert.equal(image.issue.content.blocks[3].id, 'third');
  assert.deepEqual(texts(await api(issuePath(current.id))), texts(current));
  assert.deepEqual(
    Buffer.from(await (await fetch(origin + third.url)).arrayBuffer()),
    sample,
  );
});
