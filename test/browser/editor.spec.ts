import { expect, test, type Page } from '@playwright/test';
import type { Issue } from '../../shared/model';
import {
  chooseOption,
  addBlock,
  closeModal,
  createIssue,
  modal,
  openSection,
  readApi,
  runId,
  connectedSettings,
  saveIssue,
} from './support';

async function openBlock(page: Page, kind: string) {
  if (
    kind === 'Markdown text' &&
    (await page.getByLabel('Markdown', { exact: true }).isVisible())
  )
    return;
  await page
    .getByRole('button', {
      name: new RegExp('^Edit ' + kind.toLowerCase() + ' block '),
    })
    .click();
}

test('stays in the editor when a breadcrumb cannot save, then returns to the parent on retry', async ({
  page,
}) => {
  await page.goto('/studio/w/default/mail');
  const id = await createIssue(page);
  const issueUrl = page.url();
  const apiPath = '/api/w/default/issues/' + id;
  const subject = 'Draft before leaving ' + runId;
  const parent = page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Campaigns' });
  await page.route('**' + apiPath, async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({
        status: 503,
        json: { error: 'Save temporarily unavailable.' },
      });
    } else {
      await route.continue();
    }
  });
  await page
    .getByRole('textbox', { name: 'Message heading', exact: true })
    .fill(subject);
  await parent.click();
  await expect(
    page.getByText('Save temporarily unavailable.', { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(issueUrl);
  await page.unroute('**' + apiPath);
  await parent.click();
  await expect(page).toHaveURL('/studio/w/default/mail');
  expect((await readApi<Issue>(page.request, apiPath)).subject).toBe(subject);
});

test('an old breadcrumb click cannot redirect after leaving and reopening the same editor', async ({
  page,
}) => {
  await page.goto('/studio/w/default/mail');
  const id = await createIssue(page);
  const url = page.url();
  const started = Promise.withResolvers<void>();
  const hold = Promise.withResolvers<void>();
  const apiPath = '/api/w/default/issues/' + id;
  await page.route('**' + apiPath, async (route) => {
    if (route.request().method() === 'PATCH') {
      started.resolve();
      await hold.promise;
    }
    await route.continue();
  });
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(apiPath) &&
      response.request().method() === 'PATCH',
  );
  try {
    await page
      .getByRole('textbox', { name: 'Message heading', exact: true })
      .fill('Waiting to leave');
    await page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Campaigns' })
      .click();
    await started.promise;
    await openSection(page, 'Templates');
    await page.goBack();
    await expect(
      page.getByRole('textbox', { name: 'Message heading', exact: true }),
    ).toBeVisible();
  } finally {
    hold.resolve();
  }
  await (await saved).finished();
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(url);
});

test('authors, saves, previews and reuses an issue through the studio', async ({
  page,
  request,
}, testInfo) => {
  await page.goto('/studio/w/default/mail');
  await expect(
    page.getByRole('heading', { name: 'Campaigns', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'The printmaker’s table', exact: true }),
  ).toBeVisible();
  const initialDrafts = Number(
    await page
      .getByRole('region', { name: 'Campaign totals' })
      .getByRole('link', { name: /^Drafts/ })
      .locator('strong')
      .textContent(),
  );
  const id = await createIssue(page);
  const title = 'Notes for {{ first_name | friend }}';
  const preheader = 'From the press, {{ first_name | friend }}.';
  const body = 'A **fresh** print for {{ first_name | friend }}.';
  const markdown = page
    .getByRole('article', { name: /^Markdown text block / })
    .getByLabel('Markdown', { exact: true });
  await page
    .getByRole('textbox', { name: 'Message heading', exact: true })
    .fill(title);
  await page.getByLabel('Preview text').fill(preheader);
  await addBlock(page, 'Markdown text');
  await markdown.fill(body);
  await addBlock(page, 'Heading', 'Insert block before markdown text 1');
  await page.getByLabel('Heading text').fill('Printing notes');
  await page.getByRole('button', { name: 'Move block 1 down' }).click();
  await expect(
    page.getByRole('article', { name: 'Heading block 2' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Remove block 2' }).click();
  await expect(
    page.getByRole('article', { name: /Heading block/ }),
  ).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(
    page
      .getByRole('article', { name: 'Heading block 2' })
      .getByRole('heading', { name: 'Printing notes' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(
    page.getByRole('article', { name: /Heading block/ }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();

  await openBlock(page, 'Markdown text');
  await page
    .getByRole('button', { name: 'Convert markdown text to HTML' })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Cancel' })
    .click();
  await openBlock(page, 'Markdown text');
  await expect(markdown).toHaveValue(body);
  await addBlock(page, 'Custom HTML', 'Insert block before heading 2');
  const htmlEditor = modal(page, 'Edit block HTML');
  await htmlEditor
    .getByLabel('Editable HTML')
    .fill(
      '<strong>Press proof<script>document.body.textContent="bad"</script><form><input></form><a href="javascript:alert(1)">Text link</a>',
    );
  await expect(
    htmlEditor
      .getByRole('region', { name: 'Live HTML preview' })
      .locator('script, form'),
  ).toHaveCount(0);
  await htmlEditor.getByRole('button', { name: 'Save HTML' }).click();
  await addBlock(page, 'Image');
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGM8se0DAwMDEwMDAwMDAwAdKgJycbgO8wAAAABJRU5ErkJggg==',
    'base64',
  );
  const upload = page.getByLabel('Upload image');
  await upload.setInputFiles({
    name: 'invalid.png',
    mimeType: 'image/png',
    buffer: Buffer.from('plain text'),
  });
  await expect(page.getByRole('alert')).toContainText('Use a PNG');
  await page.getByLabel('Alt text').fill('A lilac color swatch');
  await page
    .getByRole('spinbutton', { name: 'Image width (%)', exact: true })
    .fill('50');
  await upload.setInputFiles({
    name: 'swatch.png',
    mimeType: 'image/png',
    buffer: image,
  });
  await expect(
    page.getByText('Image uploaded.', { exact: true }),
  ).toBeVisible();
  const imageUrl = await page.getByLabel('Image URL').inputValue();
  await closeModal(modal(page, 'Block details'));
  const swatch = page.getByRole('img', { name: 'A lilac color swatch' });
  await expect(swatch).toBeVisible();
  await expect(swatch).toHaveJSProperty('naturalWidth', 2);
  const stored = await request.get(imageUrl);
  expect(stored.ok()).toBeTruthy();
  expect(stored.headers()['content-type']).toBe('image/png');
  expect(await stored.body()).toEqual(image);
  expect((await request.get('/media/absent-' + runId + '.png')).status()).toBe(
    404,
  );
  await addBlock(page, 'Columns');
  const firstColumn = page.getByRole('group', {
    name: 'Column 1',
    exact: true,
  });
  await firstColumn.getByLabel('Heading').fill('First proof');
  await page
    .getByRole('group', { name: 'Column 2', exact: true })
    .getByLabel('Heading')
    .fill('Second proof');
  await firstColumn.getByLabel('Upload image for column 1').setInputFiles({
    name: 'column.png',
    mimeType: 'image/png',
    buffer: image,
  });
  await expect(firstColumn.getByLabel('Image URL')).toHaveValue(/^\/media\//);
  expect(
    await (
      await request.get(await firstColumn.getByLabel('Image URL').inputValue())
    ).body(),
  ).toEqual(image);

  await closeModal(modal(page, 'Block details'));
  await page.getByLabel('Background', { exact: true }).fill('#fffbeb');
  await page.getByLabel('Title size', { exact: true }).fill('52');
  await expect(
    page
      .getByRole('region', { name: 'Message canvas' })
      .getByRole('textbox', { name: 'Message heading', exact: true }),
  ).toHaveCSS('font-size', '52px');
  await page.getByRole('button', { name: 'Mobile', exact: true }).click();
  await page.getByLabel('Title size', { exact: true }).fill('32');
  await page.getByLabel('Body size', { exact: true }).fill('999');
  await expect(
    page.getByText('Enter a value between 11 and 32.'),
  ).toBeVisible();
  await page.getByRole('heading', { name: 'Typography' }).click();
  await expect(page.getByLabel('Body size', { exact: true })).not.toHaveValue(
    '999',
  );
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Issue preview' });
  await page.getByRole('button', { name: 'Desktop', exact: true }).click();
  const desktop = preview.frameLocator('iframe[title="Desktop email preview"]');
  await expect(
    desktop.getByRole('heading', { name: 'Notes for Avery' }),
  ).toHaveCSS('font-size', '52px');
  await expect(desktop.getByText('fresh', { exact: true })).toBeVisible();
  await expect(
    desktop.getByRole('heading', { name: 'Printing notes' }),
  ).toBeVisible();
  const desktopImage = desktop.getByRole('img', {
    name: 'A lilac color swatch',
  });
  const issueImageBounds = await desktopImage.evaluate((element) => {
    const figure = element.parentElement!;
    return {
      image: element.getBoundingClientRect().width,
      container: figure.parentElement!.getBoundingClientRect().width,
    };
  });
  expect(issueImageBounds.image / issueImageBounds.container).toBeCloseTo(
    0.5,
    1,
  );
  await expect(desktop.locator('.nl-column')).toHaveCount(2);
  await expect(desktop.locator('.nl-column').first()).toHaveCSS(
    'display',
    'table-cell',
  );
  await expect(
    desktop.getByText('Press proof', { exact: false }).last(),
  ).toBeVisible();
  await expect(desktop.getByRole('link', { name: 'Text link' })).toHaveCount(0);
  await expect(desktop.locator('script, form')).toHaveCount(0);
  await expect(
    desktop.getByRole('link', { name: 'Unsubscribe', exact: true }),
  ).toBeVisible();
  await expect(desktop.locator('input, textarea, button')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mobile', exact: true }).click();
  const mobile = preview.frameLocator('iframe[title="Mobile email preview"]');
  await expect(
    mobile.getByRole('heading', { name: 'Notes for Avery' }),
  ).toHaveCSS('font-size', '32px');
  await expect(mobile.locator('.nl-column').first()).toHaveCSS(
    'display',
    'block',
  );
  await expect(
    mobile.getByRole('heading', { name: 'Second proof' }),
  ).toBeVisible();
  const previewScreenshot = testInfo.outputPath('mobile-issue-preview.png');
  await page.screenshot({ path: previewScreenshot });
  await testInfo.attach('mobile issue preview', {
    path: previewScreenshot,
    contentType: 'image/png',
  });
  await page.getByRole('button', { name: 'Edit', exact: true }).click();

  const template = 'Press proof ' + runId;
  await page.getByRole('button', { name: 'Save as template' }).click();
  const saveTemplate = modal(page, 'Save as template');
  const templateName = saveTemplate.getByLabel('Template name');
  await expect(templateName).toBeFocused();
  await templateName.fill(template);
  await templateName.press('Enter');
  await expect(
    page.getByText('Template “' + template + '” saved.'),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: 'Message heading', exact: true }),
  ).toHaveValue(title);
  await expect(page.getByLabel('Preview text')).toHaveValue(preheader);
  await page
    .getByRole('button', { name: /^Change image for image block/ })
    .click();
  await expect(page.getByLabel('Alt text')).toHaveValue('A lilac color swatch');
  await closeModal(modal(page, 'Block details'));
  const original = await readApi<Issue>(request, '/api/w/default/issues/' + id);
  expect(original.theme.surface).toBe('#fffbeb');
  expect(original.mobileTheme).toEqual({ titleSize: 32 });

  await openSection(page, 'Templates');
  await expect(
    page.getByRole('button', { name: 'Use template', exact: true }),
  ).toHaveCount(7);
  const letterpress = page.locator('iframe[title="Letterpress preview"]');
  await letterpress.scrollIntoViewIfNeeded();
  await expect(letterpress.contentFrame().locator('.nl-display')).toHaveText(
    'The printmaker’s table',
  );
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  const card = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: template, exact: true }),
  });
  const savedPreview = card.locator('iframe');
  await savedPreview.scrollIntoViewIfNeeded();
  await expect(savedPreview.contentFrame().locator('.nl-display')).toHaveText(
    'Notes for Ari',
  );
  await card.getByRole('button', { name: 'Use template' }).click();
  await expect(page.getByLabel('Preview text')).toHaveValue(preheader);
  await expect(
    page.getByRole('textbox', { name: 'Message heading', exact: true }),
  ).toHaveValue(title);
  const adoptedUrl = page.url();
  expect(adoptedUrl).not.toContain(id);
  await openBlock(page, 'Markdown text');
  await expect(markdown).toHaveValue(body);
  await expect(page.getByLabel('Background', { exact: true })).toHaveValue(
    '#fffbeb',
  );
  await expect(page.getByLabel('Title size', { exact: true })).toHaveValue(
    '52',
  );
  await openSection(page, 'Templates');
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  await page
    .getByRole('button', { name: 'Delete ' + template, exact: true })
    .click();
  await modal(page, 'Delete saved template?')
    .getByRole('button', { name: 'Delete template' })
    .click();
  await expect(
    page.getByRole('heading', { name: template, exact: true }),
  ).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(adoptedUrl);
  await openBlock(page, 'Markdown text');
  await expect(markdown).toHaveValue(body);
  await expect(page.getByLabel('Background', { exact: true })).toHaveValue(
    '#fffbeb',
  );
  await page.goForward();
  await expect(
    page.getByRole('heading', { name: 'Templates', exact: true }),
  ).toBeVisible();
  await openSection(page, 'Campaigns');
  await expect(
    page
      .getByRole('region', { name: 'Campaign totals' })
      .getByRole('link', { name: /^Drafts/ })
      .locator('strong'),
  ).toHaveText(String(initialDrafts + 2));
});

test('reconciles stale editor tabs and persists a source-grounded assistant revision', async ({
  page,
  context,
  request,
}) => {
  await page.goto('/studio/w/default/mail');
  const id = await createIssue(page);
  await page
    .getByRole('textbox', { name: 'Message heading', exact: true })
    .fill('Two editors at the press');
  await addBlock(page, 'Markdown text');
  await page
    .getByLabel('Markdown', { exact: true })
    .fill('First editor original');
  await addBlock(page, 'Quote');
  await page
    .getByLabel('Quote', { exact: true })
    .fill('Second editor original');
  await saveIssue(page);

  const editorUrl = page.url();
  const second = await context.newPage();
  await second.goto(editorUrl);
  await openBlock(second, 'Quote');
  await expect(second.getByLabel('Quote', { exact: true })).toHaveValue(
    'Second editor original',
  );
  await openBlock(page, 'Markdown text');
  await page
    .getByLabel('Markdown', { exact: true })
    .fill('Updated by the first editor');
  await saveIssue(page);
  const rejected = second.waitForResponse(
    (response) =>
      response.url().endsWith('/api/w/default/issues/' + id) &&
      response.status() === 409,
  );
  await second
    .getByLabel('Quote', { exact: true })
    .fill('Updated by the second editor');
  await saveIssue(second);
  expect((await rejected).request().method()).toBe('PATCH');
  await expect(
    second.getByText(/Merged changes from another editor/),
  ).toBeVisible();
  await openBlock(second, 'Markdown text');
  await expect(second.getByLabel('Markdown', { exact: true })).toHaveValue(
    'Updated by the first editor',
  );

  await page.reload();
  await openBlock(page, 'Quote');
  await expect(page.getByLabel('Quote', { exact: true })).toHaveValue(
    'Updated by the second editor',
  );
  await openBlock(page, 'Markdown text');
  await page
    .getByLabel('Markdown', { exact: true })
    .fill('Same block, first editor');
  await saveIssue(page);
  const overlap = second.waitForResponse(
    (response) =>
      response.url().endsWith('/api/w/default/issues/' + id) &&
      response.status() === 409,
  );
  await second
    .getByLabel('Markdown', { exact: true })
    .fill('Same block, second editor wins');
  await saveIssue(second);
  await overlap;
  await openBlock(page, 'Quote');
  await expect(page.getByLabel('Quote', { exact: true })).toHaveValue(
    'Updated by the second editor',
  );
  await page.reload();
  await openBlock(page, 'Markdown text');
  await expect(page.getByLabel('Markdown', { exact: true })).toHaveValue(
    'Same block, second editor wins',
  );

  const repository = 'print-studio/press-' + runId;
  await connectedSettings(page, repository);
  await page.reload();
  await openSection(page, 'Settings');
  await page.getByRole('link', { name: 'Integrations', exact: true }).click();
  await page.getByRole('button', { name: 'Manage GitHub' }).click();
  await expect(page.getByLabel('Repository', { exact: true })).toHaveValue(
    repository,
  );
  await page.getByLabel('Branch', { exact: true }).fill('folio');
  await page.getByRole('button', { name: 'Add repository' }).click();
  await expect(
    page.getByRole('heading', { name: repository, exact: true }),
  ).toBeVisible();
  await page.getByText('View recent commits', { exact: true }).click();
  await page.getByLabel('Filter commits').fill('paper samples');
  await expect(
    page.getByText('Revise the folio release notes and paper samples'),
  ).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(editorUrl);
  await page.getByRole('button', { name: 'Add context' }).click();
  await page.getByRole('menuitem', { name: 'Include recent commits' }).click();
  await page
    .getByLabel('Prompt', { exact: true })
    .fill('Draft an issue about activity in the configured repositories.');
  await page.getByRole('button', { name: 'Send message' }).click();
  const conversation = page.getByRole('log', { name: 'Conversation' });
  await conversation.getByText('Sources', { exact: true }).last().click();
  await expect(
    conversation.getByText(new RegExp(repository + '.*paper samples')),
  ).toBeVisible();
  const previousTitle = 'Two editors at the press';
  const revised = 'Working notes from press ' + runId;
  await expect(
    page.getByRole('heading', { name: revised, exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: previousTitle, exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await saveIssue(page);
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: 'Message heading', exact: true }),
  ).toHaveValue(revised);
  await expect(
    page.getByText(
      'Draft an issue about activity in the configured repositories.',
      { exact: true },
    ),
  ).toBeVisible();
  const issue = await readApi<Issue>(request, '/api/w/default/issues/' + id);
  expect(issue.content.blocks[0].text).toContain(repository);
});

test('edits the rendered canvas and converts styled blocks on a narrow screen', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/studio/w/default/mail');
  const id = await createIssue(page);
  const canvas = page.getByRole('region', { name: 'Message canvas' });
  await addBlock(page, 'Heading');
  await canvas.getByLabel('Heading text').fill('Section heading');
  await addBlock(page, 'Markdown text');
  await canvas.getByLabel('Markdown', { exact: true }).fill('Display lead');
  await canvas
    .getByRole('button', { name: 'Text preset for markdown text block 2' })
    .click();
  await page
    .getByRole('menuitemradio', { name: 'Display', exact: true })
    .click();
  await canvas
    .getByRole('button', { name: 'Details for markdown text block 2' })
    .click();
  const details = modal(page, 'Block details');
  await details.getByLabel('Padding', { exact: true }).fill('19');
  await details.getByLabel('Block background', { exact: true }).fill('#f7e1ce');
  await closeModal(details);
  await expect(
    canvas.getByRole('heading', { level: 2, name: 'Display lead' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Display lead' }),
  ).toHaveCount(1);

  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const design = page.getByRole('region', { name: 'Issue design controls' });
  await expect(
    page.getByRole('button', { name: 'Mobile', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await chooseOption(design, 'Heading font', 'Sans serif');
  await chooseOption(design, 'Body font', 'Monospace');
  await design
    .getByRole('spinbutton', { name: 'Title size', exact: true })
    .fill('36');
  await page.getByRole('button', { name: 'Canvas', exact: true }).click();
  await expect(
    canvas.getByRole('heading', { level: 2, name: 'Display lead' }),
  ).toHaveCSS('font-family', 'Arial, Helvetica, sans-serif');
  await expect(
    canvas.getByRole('heading', { level: 2, name: 'Display lead' }),
  ).toHaveCSS('font-size', '36px');
  await expect(canvas.locator('.canvas-email')).toHaveCSS(
    'font-family',
    '"Courier New", monospace',
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('mobile-authoring-canvas.png'),
    fullPage: true,
  });

  await canvas
    .getByRole('button', { name: 'Convert markdown text to HTML' })
    .click();
  const conversion = modal(page, 'Convert block to HTML');
  const preview = conversion.getByRole('region', { name: 'Live HTML preview' });
  await expect(
    preview.getByRole('heading', { name: 'Display lead' }),
  ).toBeVisible();
  const source = conversion.getByLabel('Editable HTML');
  await source.fill(
    (await source.inputValue()).replace('Display lead', 'Edited as HTML'),
  );
  await expect(
    preview.getByRole('heading', { name: 'Edited as HTML' }),
  ).toBeVisible();
  await conversion.getByRole('button', { name: 'Save HTML' }).click();
  const converted = canvas.getByRole('article', {
    name: 'Custom HTML block 2',
  });
  await expect(
    converted.getByRole('heading', { name: 'Edited as HTML' }),
  ).toBeVisible();
  await expect(converted.locator('[style*="padding:19px"]')).toHaveCount(1);
  await saveIssue(page);
  const saved = await readApi<Issue>(request, '/api/w/default/issues/' + id);
  expect(saved.content.blocks[1]).toEqual({
    id: saved.content.blocks[1].id,
    kind: 'html',
    text: expect.stringContaining('Edited as HTML'),
  });
  expect(saved.mobileTheme).toEqual({
    headingFont: 'sans',
    bodyFont: 'mono',
    titleSize: 36,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test('reorders an existing masthead, reopens it and previews the selected device on a narrow canvas', async ({
  page,
  request,
}) => {
  const created = await request.post('/api/w/default/issues', {
    data: { templateId: 'letterpress' },
  });
  expect(created.ok()).toBeTruthy();
  const issue: Issue = await created.json();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/studio/w/default/mail/' + issue.id);
  const title = page.getByRole('textbox', {
    name: 'Message heading',
    exact: true,
  });
  await expect(title).toHaveValue(issue.content.title);
  // Clearing an opening line must leave the caret in place for its replacement.
  for (const [name, value] of [
    ['Edition label', issue.content.eyebrow],
    ['Message heading', issue.content.title],
    ['Introduction', issue.content.deck],
  ]) {
    const input = page.getByRole('textbox', { name, exact: true });
    await input.fill('');
    await expect(input).toBeFocused();
    await page.keyboard.insertText(value);
    await expect(input).toHaveValue(value);
  }
  await title.focus();
  await page
    .getByRole('button', { name: 'Move message heading down', exact: true })
    .click();
  await saveIssue(page);
  const reordered = await readApi<Issue>(
    request,
    '/api/w/default/issues/' + issue.id,
  );
  expect(
    reordered.content.blocks.slice(0, 3).map((block) => block.text),
  ).toEqual([issue.content.eyebrow, issue.content.deck, issue.content.title]);
  expect(reordered.content.blocks.slice(3)).toEqual(issue.content.blocks);
  expect(reordered.subject).toBe(issue.subject);
  await page.reload();
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Search design controls' })
    .fill('radius');
  await expect(
    page.getByRole('spinbutton', { name: 'Card radius', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Search design controls' })
    .fill('Content padding');
  await page
    .getByRole('spinbutton', { name: 'Content padding', exact: true })
    .fill('12');
  await page.getByRole('button', { name: 'Basic', exact: true }).click();
  await page
    .getByRole('spinbutton', { name: 'Title size', exact: true })
    .fill('31');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const frame = (device: string) =>
    page.frameLocator('iframe[title="' + device + ' email preview"]');
  await expect(
    frame('Mobile').getByRole('heading', { name: issue.subject }),
  ).toHaveCSS('font-size', '31px');
  const mobileBody = frame('Mobile').locator('td.nl-body');
  for (const side of ['top', 'right', 'bottom', 'left']) {
    await expect(mobileBody).toHaveCSS('padding-' + side, '12px');
  }
  const footer = frame('Mobile')
    .getByRole('link', { name: 'Unsubscribe' })
    .locator('..');
  await expect(footer).toHaveCSS('padding-top', '0px');
  await expect(footer).toHaveCSS('padding-bottom', '12px');
  await page.getByRole('button', { name: 'Desktop', exact: true }).click();
  await expect(
    frame('Desktop').getByRole('heading', { name: issue.subject }),
  ).toHaveCSS('font-size', issue.theme.titleSize + 'px');
});

test('keeps one copy of each opening line when stale editors move and rewrite it', async ({
  page,
  context,
  request,
}) => {
  const created = await request.post('/api/w/default/issues', {
    data: { templateId: 'letterpress' },
  });
  expect(created.ok()).toBeTruthy();
  const issue: Issue = await created.json();
  const url = '/studio/w/default/mail/' + issue.id;
  const second = await context.newPage();
  const writer = await context.newPage();
  const heading = (tab: Page) =>
    tab.getByRole('textbox', { name: 'Message heading', exact: true });
  for (const tab of [page, second, writer]) {
    await tab.goto(url);
    await expect(heading(tab)).toHaveValue(issue.content.title);
  }
  for (const tab of [page, second]) {
    await heading(tab).focus();
    await tab
      .getByRole('button', { name: 'Move message heading down' })
      .click();
    await saveIssue(tab);
  }
  await expect(second.getByRole('article')).toHaveCount(
    issue.content.blocks.length + 3,
  );
  await heading(writer).fill('The updated print edition');
  await saveIssue(writer);
  await writer.reload();
  await expect(
    writer
      .getByRole('heading', { name: 'The updated print edition', level: 1 })
      .first(),
  ).toBeVisible();
  const saved = await readApi<Issue>(
    request,
    '/api/w/default/issues/' + issue.id,
  );
  expect(saved.content.title).toBe('');
  expect(saved.content.blocks.slice(0, 3).map((block) => block.text)).toEqual([
    issue.content.eyebrow,
    issue.content.deck,
    'The updated print edition',
  ]);
  expect(saved.content.blocks.slice(3)).toEqual(issue.content.blocks);
});
