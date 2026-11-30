import { expect, test } from '@playwright/test';
import type { Issue } from '../../shared/model';
import { connectedSettings, modal, readApi, saveIssue } from './support';

test('targets several blocks from the inspector and applies an uploaded image proposal', async ({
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
    .getByRole('button', { name: 'Details for markdown text block 1' })
    .click();
  await modal(page, 'Block details')
    .getByRole('button', { name: 'Ask assistant about block 1' })
    .click();
  const scope = page.getByRole('group', { name: 'Blocks to edit' });
  const block = (no: number) =>
    scope.getByRole('checkbox', { name: new RegExp('Block ' + no + ' ·') });
  await expect(block(1)).toBeChecked();
  await block(2).check();
  await expect(block(3)).not.toBeChecked();
  await page
    .getByLabel('Prompt', { exact: true })
    .fill('Rewrite to "New wording."');
  await page
    .getByRole('button', { name: 'Ask assistant', exact: true })
    .click();
  const proposal = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Proposed changes' }) });
  await expect(
    proposal.getByText('Prepared a rewrite for 2 selected blocks.'),
  ).toBeVisible();
  await proposal.getByRole('button', { name: 'Apply changes' }).click();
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
  await page.getByLabel('Insert image in proposal', { exact: true }).check();
  await page.getByLabel('Prompt', { exact: true }).fill('Place the attachment');
  await page
    .getByRole('button', { name: 'Ask assistant', exact: true })
    .click();
  await expect(
    proposal.getByText('Placed the attached image in the proposal.'),
  ).toBeVisible();
  await proposal.getByText('Review suggestion', { exact: true }).click();
  await expect(
    proposal.getByRole('img', { name: 'A blue ink sample' }),
  ).toBeVisible();
  await proposal.getByRole('button', { name: 'Apply changes' }).click();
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
