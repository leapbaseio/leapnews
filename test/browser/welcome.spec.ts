import { expect, test } from '@playwright/test';
import type { Member } from '../../shared/model';
import {
  chooseOption,
  addBlock,
  fixtureAction,
  createAudience,
  createIssue,
  identifier,
  modal,
  mailbox,
  messageFor,
  openSection,
  origin,
  readApi,
  rowsFor,
  saveIssue,
  runId,
  widgetHost,
} from './support';

test('waits for the default audience and shows a committed creation after its dialog closes', async ({
  page,
  request,
}) => {
  const audience = await (
    await request.post('/api/w/default/audiences', {
      data: { name: 'Preferred ' + runId },
    })
  ).json();
  const settings = Promise.withResolvers<void>();
  const created = Promise.withResolvers<string>();
  const finish = Promise.withResolvers<void>();
  await page.route('**/api/w/default/settings', async (route) => {
    const response = await route.fetch();
    await settings.promise;
    await route.fulfill({
      json: { ...(await response.json()), defaultAudienceId: audience.id },
    });
  });
  await page.route('**/api/w/default/flows', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    created.resolve((await response.json()).id);
    await finish.promise;
    await route.fulfill({ response });
  });
  try {
    await page.goto('/studio/w/default/automations');
    await page
      .getByRole('button', { name: 'New automation', exact: true })
      .first()
      .click();
    const dialog = modal(page, 'New automation');
    const submit = dialog.getByRole('button', { name: 'Create automation' });
    await expect(
      dialog.getByRole('button', { name: /Who enters/ }),
    ).toBeEnabled();
    await expect(submit).toBeDisabled();
    settings.resolve();
    await expect(
      dialog.getByText('When someone subscribes to ' + audience.name),
    ).toBeVisible();
    await submit.click();
    const id = await created.promise;
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await page
      .getByRole('button', { name: 'New automation', exact: true })
      .first()
      .click();
    finish.resolve();
    const row = page.locator('.automation-list-row[href$="/' + id + '"]');
    await expect(row).toHaveCount(1);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(row).toContainText(audience.name);
  } finally {
    settings.resolve();
    finish.resolve();
  }
});

test('confirms from an embedded signup, runs welcome waits and honors a queued unsubscribe', async ({
  page,
  context,
  request,
}) => {
  const listName = 'Signup worktable ' + runId;
  const email = 'reader-' + runId + '@example.test';
  const welcome = 'Welcome aboard';
  const second = 'Getting the most out of this';
  const third = 'One more thing';
  await page.goto('/studio');
  const audience = await createAudience(page, listName);
  const membersPath = '/api/w/default/audiences/' + audience + '/members';
  const audienceUrl = page.url();
  await page.getByRole('button', { name: 'Signup forms', exact: true }).click();
  const snippet = await page.getByLabel('Widget code').inputValue();
  expect(snippet).toContain(origin + '/widget.js');

  await openSection(page, 'Automations');
  await page
    .getByRole('button', { name: 'New automation', exact: true })
    .first()
    .click();
  const draft = modal(page, 'New automation');
  const flowName = 'Print table welcome ' + runId;
  await expect(draft.getByRole('textbox')).toHaveCount(0);
  await chooseOption(draft, 'Who enters', listName);
  await expect(
    draft.getByText('When someone subscribes to ' + listName),
  ).toBeVisible();
  await draft.getByRole('button', { name: 'Create automation' }).click();
  const actions = page.getByRole('button', { name: 'Actions', exact: true });
  await expect(
    page.getByRole('heading', { name: 'Welcome series', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Welcome series', exact: true }),
  ).toHaveCount(0);
  const scrollbar = () =>
    page.evaluate(() => ({
      overflow: getComputedStyle(document.documentElement).overflowY,
      width: window.innerWidth - document.documentElement.clientWidth,
    }));
  const beforeOpen = await scrollbar();
  await actions.click();
  const menu = page.getByRole('menu', { name: 'Actions' });
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Edit title',
    'Archive',
  ]);
  expect(await scrollbar()).toEqual(beforeOpen);
  await actions.click();
  await expect(menu).toBeHidden();
  await actions.click();
  await page.locator('.topbar').click({ position: { x: 205, y: 5 } });
  await expect(menu).toBeHidden();
  await actions.click();
  await page.keyboard.press('Escape');
  await expect(actions).toBeFocused();
  await actions.press('Enter');
  await menu.getByRole('menuitem', { name: 'Edit title' }).press('Enter');
  await expect(page.getByLabel('Automation name')).toBeFocused();
  const flowApi = '/api/w/default/flows/' + identifier(page);
  const snapshot = Promise.withResolvers<void>();
  const releaseRead = Promise.withResolvers<void>();
  let rejectRename = true;
  await page.route('**' + flowApi, async (route) => {
    if (route.request().method() === 'GET') {
      const response = await route.fetch();
      snapshot.resolve();
      await releaseRead.promise;
      await route.fulfill({ response });
    } else if (rejectRename) {
      rejectRename = false;
      await route.fulfill({
        status: 503,
        json: { error: 'Rename temporarily unavailable.' },
      });
    } else await route.continue();
  });
  await page.getByLabel('Automation name').fill(flowName);
  await page.getByLabel('Automation name').press('Enter');
  await expect(page.getByText('Rename temporarily unavailable.')).toBeVisible();
  await expect(page.getByLabel('Automation name')).toHaveValue(flowName);
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await snapshot.promise;
    await page.getByLabel('Automation name').press('Enter');
    await expect(page.getByRole('heading', { name: flowName })).toBeVisible();
  } finally {
    releaseRead.resolve();
  }
  await page.waitForLoadState('networkidle');
  await page.unroute('**' + flowApi);
  await expect(page.getByRole('heading', { name: flowName })).toBeVisible();
  const flowUrl = page.url();
  const flowId = identifier(page);
  const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(breadcrumb.locator('[aria-current=page]')).toHaveText(flowName);
  await page.reload();
  await expect(
    breadcrumb.getByRole('link', { name: 'Automations' }),
  ).toHaveAttribute('href', '/studio/w/default/automations');
  await expect(page.getByRole('heading', { name: flowName })).toBeVisible();
  const sequence = page.getByRole('region', { name: 'Sequence', exact: true });
  await expect(sequence.getByText('Day 7', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'View enrollment activity', exact: true }),
  ).toHaveCount(0);
  await expect(sequence.getByText(/0 waiting/)).toHaveCount(0);
  await sequence
    .getByRole('button', { name: 'Add a step here' })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'Wait', exact: true }).click();
  const afterTrigger = sequence.getByRole('article').nth(1);
  await afterTrigger
    .getByRole('button', { name: 'Wait 1 day', exact: true })
    .click();
  await afterTrigger.getByLabel('Time unit').selectOption('1');
  await afterTrigger
    .getByRole('spinbutton', { name: 'Wait length' })
    .fill('10');
  await afterTrigger.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    afterTrigger.getByRole('button', { name: 'Wait 10 minutes' }),
  ).toBeVisible();
  await afterTrigger.getByRole('button', { name: 'Step options' }).click();
  await page.getByRole('menuitem', { name: 'Remove', exact: true }).click();
  await modal(page, 'Remove this step?')
    .getByRole('button', { name: 'Remove step', exact: true })
    .click();
  await expect(afterTrigger.getByText(welcome)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Turn on', exact: true }),
  ).toBeDisabled();
  for (const subject of [welcome, second, third]) {
    await sequence
      .getByRole('article')
      .filter({ has: page.getByText(subject, { exact: true }) })
      .getByRole('link', { name: 'Edit email' })
      .click();
    await page
      .getByRole('textbox', { name: 'Message heading', exact: true })
      .fill(subject);
    await addBlock(page, 'Markdown text');
    await page
      .getByLabel('Markdown', { exact: true })
      .fill('A note about this week’s print edition.');
    await saveIssue(page);
    if (subject === welcome) await page.reload();
    await expect(breadcrumb.locator('[aria-current=page]')).toHaveText(subject);
    await expect(
      breadcrumb.getByRole('link', { name: 'Automations' }),
    ).toHaveAttribute('href', '/studio/w/default/automations');
    await breadcrumb.getByRole('link', { name: flowName, exact: true }).click();
    await expect(page).toHaveURL(flowUrl);
  }
  await page.getByRole('button', { name: 'Turn on', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();

  const hosted = await widgetHost(snippet);
  const reader = await context.newPage();
  try {
    await reader.goto(hosted.url);
    expect(new URL(reader.url()).origin).not.toBe(origin);
    const widget = reader.frameLocator('iframe[title="Newsletter signup"]');
    await expect(
      widget.getByRole('heading', { name: 'Join the mailing list' }),
    ).toBeVisible();
    await widget
      .getByRole('textbox', { name: 'Email address' })
      .fill(email.toUpperCase());
    await widget.getByRole('textbox', { name: 'First name' }).fill('Jules');
    await widget.getByRole('button', { name: 'Subscribe' }).click();
    await expect(
      widget.getByRole('heading', { name: 'Check your inbox' }),
    ).toBeVisible();
    await expect(
      widget.getByText(
        'Check your inbox for a confirmation link if a message is due.',
      ),
    ).toBeVisible();
  } finally {
    await reader.close();
    await hosted.close();
  }

  await page.goto(audienceUrl);
  const memberRow = page
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: email, exact: true }) });
  await expect(memberRow).toContainText('Pending');
  const confirmation = await messageFor(
    request,
    email,
    'Confirm your email for The Fieldnotes',
  );
  const confirmUrl = confirmation.html.match(
    /href="([^"]*\/confirm\/[^"]+)"/,
  )?.[1];
  expect(confirmUrl).toBeTruthy();
  const readerConfirmation = await context.newPage();
  await readerConfirmation.goto(confirmUrl!);
  await expect(
    readerConfirmation.getByRole('heading', {
      name: 'Confirm your subscription',
    }),
  ).toBeVisible();
  const before = await readApi<Member[]>(request, membersPath);
  expect(before).toEqual([
    expect.objectContaining({ email, status: 'pending' }),
  ]);
  const activityPath = '/api/w/default/flows/' + flowId + '/activity';
  expect(await readApi<unknown[]>(request, activityPath)).toEqual([]);
  await readerConfirmation
    .getByRole('button', { name: 'Confirm subscription', exact: true })
    .click();
  await expect(
    readerConfirmation.getByRole('heading', { name: 'Subscription confirmed' }),
  ).toBeVisible();
  const consumed = await readerConfirmation.goto(confirmUrl!);
  expect(consumed?.status()).toBe(410);
  await expect(
    readerConfirmation.getByRole('heading', { name: 'Link expired or used' }),
  ).toBeVisible();
  await readerConfirmation.close();
  await fixtureAction(request, 'tick');
  const first = await messageFor(request, email, welcome);
  const unsubscribeUrl =
    first.headers['List-Unsubscribe'].match(/^<([^>]+)>$/)?.[1];
  expect(unsubscribeUrl).toContain('/unsubscribe/');
  const subjects = async () =>
    (await mailbox(request, email)).map((message) => message.subject);
  expect(await subjects()).toHaveLength(2);
  expect(await subjects()).not.toContain(second);
  await fixtureAction(request, 'tick', { minutes: 3 * 24 * 60 });
  expect(await subjects()).toContain(second);
  expect(await subjects()).not.toContain(third);
  await fixtureAction(request, 'tick', { minutes: 4 * 24 * 60 });
  expect(await subjects()).toContain(third);
  expect(await subjects()).toHaveLength(4);
  await page.goto(flowUrl);
  await page.getByRole('button', { name: 'View enrollment activity' }).click();
  await expect(
    rowsFor(page, email).filter({ hasText: /complete/i }),
  ).toHaveCount(1);
  await expect(
    page
      .locator('dl.stats div')
      .filter({ has: page.getByText('Completed', { exact: true }) })
      .locator('dd'),
  ).toHaveText('1');
  await modal(page, 'Enrollment activity')
    .getByRole('button', { name: 'Close dialog' })
    .click();

  await openSection(page, 'Campaigns');
  const issue = await createIssue(page);
  const title = 'The edition queued before withdrawal';
  await page
    .getByRole('textbox', { name: 'Message heading', exact: true })
    .fill(title);
  await addBlock(page, 'Markdown text');
  await page
    .getByLabel('Markdown', { exact: true })
    .fill('Thank you for reading the print edition.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const delivery = modal(page, 'Review & send');
  await delivery.getByRole('button', { name: 'Send now', exact: true }).click();
  await chooseOption(delivery, 'Audience', listName);
  await delivery
    .getByRole('button', { name: 'Queue broadcast', exact: true })
    .click();
  await expect(delivery.getByText(/Broadcast queued/)).toBeVisible();
  const reportLink = delivery.getByRole('link', { name: 'Delivery results' });
  await expect(reportLink).toBeVisible();
  await reportLink.click();
  await expect(rowsFor(page, email)).toBeVisible();
  const resultsUrl = page.url();

  const withdrawal = await context.newPage();
  await withdrawal.goto(unsubscribeUrl!);
  await expect(
    withdrawal.getByRole('heading', { name: 'Unsubscribe', exact: true }),
  ).toBeVisible();
  const confirmed = await readApi<Member[]>(request, membersPath);
  expect(confirmed[0].status).toBe('subscribed');
  await withdrawal
    .getByRole('button', { name: 'Unsubscribe', exact: true })
    .click();
  await expect(
    withdrawal.getByRole('heading', { name: 'You’re unsubscribed' }),
  ).toBeVisible();
  await withdrawal.close();

  await fixtureAction(request, 'tick');
  expect(await subjects()).toHaveLength(4);
  expect(await subjects()).not.toContain(title);
  await page.goto(resultsUrl);
  await expect(rowsFor(page, email)).toContainText('Skipped');
  const results = await readApi<{ counts: Record<string, number> }>(
    request,
    '/api/w/default/issues/' + issue + '/report',
  );
  expect(results.counts).toMatchObject({ total: 1, skipped: 1, accepted: 0 });
  await page.goto(audienceUrl);
  await expect(memberRow).toContainText('Unsubscribed');
});

test('starts a blank automation and only requires explicit opt-in for email added while live', async ({
  page,
}) => {
  await page.goto('/studio/w/default/automations');
  await page
    .getByRole('button', { name: 'New automation', exact: true })
    .first()
    .click();
  const dialog = modal(page, 'New automation');
  await dialog.getByText('Build your own', { exact: true }).click();
  await expect(dialog.getByText('Wait 3 days')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Create automation' }).click();
  const turnOn = page.getByRole('button', { name: 'Turn on', exact: true });
  await expect(turnOn).toBeDisabled();
  async function insertEmail() {
    await page
      .getByRole('button', { name: 'Add a step here', exact: true })
      .last()
      .click();
    await page.getByRole('menuitem', { name: 'Email', exact: true }).click();
  }
  await insertEmail();
  await expect(page.getByText('Add a subject to this email.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set live' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Edit email' }).click();
  await page
    .getByRole('textbox', { name: 'Message heading', exact: true })
    .fill('Workshop notes');
  await addBlock(page, 'Markdown text');
  await page
    .getByLabel('Markdown', { exact: true })
    .fill('Three ideas for the next workshop.');
  const trail = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(trail.locator('[aria-current=page]')).toHaveText(
    'Workshop notes',
  );
  await trail
    .getByRole('link', { name: 'New automation', exact: true })
    .click();
  await turnOn.click();
  await expect(
    page.getByRole('button', { name: 'Pause', exact: true }),
  ).toBeVisible();
  await insertEmail();
  const setLive = page.getByRole('button', { name: 'Set live', exact: true });
  await expect(setLive).toBeDisabled();
  await expect(page.getByText('Add a subject to this email.')).toBeVisible();
  const edit = page.getByRole('link', { name: 'Edit email' }).last();
  const otherTab = await page.context().newPage();
  await otherTab.goto((await edit.getAttribute('href'))!);
  await otherTab
    .getByRole('textbox', { name: 'Message heading', exact: true })
    .fill('A new live step');
  await saveIssue(otherTab);
  await otherTab.close();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(setLive).toBeEnabled();
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Archive', exact: true }).click();
  await modal(page, 'Archive this automation?')
    .getByRole('button', { name: 'Archive', exact: true })
    .click();
  await expect(page.getByText('Archived', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Add a step here' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Restore to draft']);
  await page
    .getByRole('menuitem', { name: 'Restore to draft', exact: true })
    .click();
  await expect(turnOn).toBeEnabled();
});
