import { expect, test } from '@playwright/test';
import type { Issue } from '../../shared/model';
import { connectedSettings, readApi, saveIssue } from './support';

test('keeps a later author edit and remembers the previous block on repeat after reload', async ({
  page,
  request,
}) => {
  await connectedSettings(page);
  await page.setViewportSize({ width: 1580, height: 940 });
  const response = await request.post('/api/w/default/issues', {
    data: { subject: 'Market hours' },
  });
  const seed: Issue = await response.json();
  const path = '/api/w/default/issues/' + seed.id;
  const setup = await request.patch(path, {
    data: {
      revision: seed.revision,
      content: {
        ...seed.content,
        blocks: [
          { id: 'first', kind: 'text', text: 'Neighbor' },
          { id: 'second', kind: 'text', text: 'Opens at seven.' },
        ],
      },
    },
  });
  expect(setup.ok()).toBeTruthy();
  await page.goto('/studio/w/default/mail/' + seed.id);
  await page
    .getByRole('button', { name: 'Edit markdown text block 2' })
    .click();
  await page
    .getByRole('button', { name: 'Ask assistant about block 2' })
    .click();
  const finished = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(
    '**/api/w/default/assistant',
    async (route) => {
      const result = await route.fetch();
      finished.resolve();
      await release.promise;
      await route.fulfill({ response: result });
    },
    { times: 1 },
  );
  const prompt = page.getByLabel('Prompt', { exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  await prompt.fill('Rewrite to "Opens Friday."');
  await send.click();
  await finished.promise;
  try {
    await page
      .getByRole('textbox', { name: 'Markdown', exact: true })
      .fill('Opens at eight.');
  } finally {
    release.resolve();
  }
  const log = page.getByRole('log', { name: 'Conversation' });
  await expect(log).toContainText('Prepared a rewrite for 1 selected block.');
  await saveIssue(page);
  expect(
    (await readApi<Issue>(request, path)).content.blocks.map((b) => b.text),
  ).toEqual(['Neighbor', 'Opens at eight.']);
  await page.reload();
  await prompt.fill('Do that again');
  await send.click();
  await expect(log).toContainText('Repeated the previous instruction');
  await saveIssue(page);
  expect(
    (await readApi<Issue>(request, path)).content.blocks.map((b) => b.text),
  ).toEqual(['Neighbor', 'Opens Friday.']);
});

test('targets several blocks from the inspector and edits the draft from a chat with an attachment', async ({
  page,
  request,
}) => {
  await connectedSettings(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const created = await request.post('/api/w/default/issues', {
    data: { subject: 'News from the studio' },
  });
  expect(created.ok()).toBeTruthy();
  const issue: Issue = await created.json();
  const updated = await request.patch('/api/w/default/issues/' + issue.id, {
    data: {
      revision: issue.revision,
      content: {
        eyebrow: '',
        title: '',
        deck: '',
        blocks: [
          { id: 'first', kind: 'text', text: 'First note.' },
          { id: 'second', kind: 'text', text: 'Second note.' },
          { id: 'third', kind: 'text', text: 'Third note.' },
        ],
      },
    },
  });
  expect(updated.ok()).toBeTruthy();
  await page.goto('/studio/w/default/mail/' + issue.id);
  await page
    .getByRole('button', { name: 'Edit markdown text block 1' })
    .click();
  await page
    .getByRole('button', { name: 'Ask assistant about block 1' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Remove block 1 from context' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Canvas', exact: true }).click();
  await page
    .getByRole('button', { name: 'Edit markdown text block 2' })
    .click();
  await page
    .getByRole('button', { name: 'Ask assistant about block 2' })
    .click();
  await page
    .getByLabel('Prompt', { exact: true })
    .fill('Rewrite to "New wording."');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  const conversation = page.getByRole('log', { name: 'Conversation' });
  await expect(
    conversation.getByText('Prepared a rewrite for 2 selected blocks.'),
  ).toBeVisible();
  await saveIssue(page);
  const withCopy = await readApi<Issue>(
    request,
    '/api/w/default/issues/' + issue.id,
  );
  expect(withCopy.content.blocks.map((item) => item.text)).toEqual([
    'New wording.',
    'New wording.',
    'Third note.',
  ]);

  await page.getByLabel('Attach an image', { exact: true }).setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+dX1sAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await page
    .getByLabel('Attachment alternative text', { exact: true })
    .fill('A blue ink sample');
  await page
    .getByLabel('Prompt', { exact: true })
    .fill('Insert the attached image');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(
    conversation.getByText('Placed the attached image in the proposal.'),
  ).toBeVisible();
  await saveIssue(page);
  const saved = await readApi<Issue>(
    request,
    '/api/w/default/issues/' + issue.id,
  );
  expect(saved.content.blocks.map((item) => item.kind)).toEqual([
    'text',
    'text',
    'image',
    'text',
  ]);
  expect(saved.content.blocks[2]).toMatchObject({
    alt: 'A blue ink sample',
    url: expect.stringMatching(/^\/media\//),
  });
});
