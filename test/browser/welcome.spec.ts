import { expect, test } from '@playwright/test';
import type { Member } from '../../shared/model';
import {
  addBlock,
  advanceClock,
  closeModal,
  createAudience,
  createIssue,
  identifier,
  modal,
  openLab,
  openMailbox,
  openSection,
  origin,
  readApi,
  rowsFor,
  runId,
  widgetHost,
} from './support';

test('confirms from an embedded signup, runs welcome waits and honors a queued unsubscribe', async ({
  page,
  context,
  request,
}) => {
  const listName = 'Signup worktable ' + runId;
  const email = 'reader-' + runId + '@example.test';
  const welcome = 'Welcome to the reading table';
  const second = 'A closer look at ordinary things';
  const third = 'A note before the next letter';
  await page.goto('/studio');
  const audience = await createAudience(page, listName);
  const membersPath = '/api/audiences/' + audience + '/members';
  const audienceUrl = page.url();
  await page.getByRole('button', { name: 'Signup forms', exact: true }).click();
  const snippet = await page.getByLabel('Widget code').inputValue();
  expect(snippet).toContain(origin + '/widget.js');

  await openSection(page, 'Automations');
  await page
    .getByRole('button', { name: 'New flow', exact: true })
    .first()
    .click();
  const draft = modal(page, 'New automation');
  const flowName = 'Print table welcome ' + runId;
  await draft.getByLabel('Flow name').fill(flowName);
  await draft
    .getByLabel('Audience', { exact: true })
    .selectOption({ label: listName });
  await draft.getByRole('button', { name: 'Create draft flow' }).click();
  await expect(page.getByRole('heading', { name: flowName })).toBeVisible();
  const flowUrl = page.url();
  const flowId = identifier(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: flowName })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Wait 3 days' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Wait 4 days' }),
  ).toBeVisible();
  const sequence = page.getByRole('region', { name: 'Sequence', exact: true });
  await sequence
    .getByRole('button', { name: 'Insert step after confirmation trigger' })
    .click();
  const insert = modal(page, 'Insert a step');
  await insert.getByLabel('Step type').selectOption('delay');
  await insert.getByLabel('Wait length').fill('5');
  await insert
    .getByRole('button', { name: 'Insert step', exact: true })
    .click();
  const afterTrigger = sequence.getByRole('article').nth(1);
  await expect(
    afterTrigger.getByRole('heading', { name: 'Wait 5 minutes' }),
  ).toBeVisible();
  await afterTrigger.getByRole('button', { name: 'Edit wait' }).click();
  const editWait = modal(page, 'Edit wait');
  await editWait.getByLabel('Wait length').fill('10');
  await editWait.getByRole('button', { name: 'Save wait' }).click();
  await expect(
    afterTrigger.getByRole('heading', { name: 'Wait 10 minutes' }),
  ).toBeVisible();
  await afterTrigger.getByRole('button', { name: 'Remove step 1' }).click();
  await modal(page, 'Remove this step?')
    .getByRole('button', { name: 'Remove step', exact: true })
    .click();
  await expect(
    afterTrigger.getByRole('link', { name: welcome, exact: true }),
  ).toBeVisible();
  await page.getByRole('link', { name: welcome, exact: true }).click();
  await expect(page.getByLabel('Message heading')).toHaveValue(welcome);
  await page.getByRole('link', { name: 'Back to flow' }).click();
  await expect(page).toHaveURL(flowUrl);
  await page
    .getByRole('button', { name: 'Activate flow', exact: true })
    .click();
  await expect(page.getByText('Flow is live.')).toBeVisible();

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
  await openLab(page);
  const confirmation = await openMailbox(
    page,
    email,
    'Confirm your email for The Fieldnotes',
  );
  const confirmLink = confirmation.getByRole('link', {
    name: 'Confirm subscription',
    exact: true,
  });
  await expect(confirmLink).toHaveAttribute('href', /\/confirm\//);
  const arrival = context.waitForEvent('page');
  await confirmLink.click();
  const readerConfirmation = await arrival;
  const confirmUrl = await confirmLink.getAttribute('href');
  await expect(
    readerConfirmation.getByRole('heading', {
      name: 'Confirm your subscription',
    }),
  ).toBeVisible();
  const before = await readApi<Member[]>(request, membersPath);
  expect(before).toEqual([
    expect.objectContaining({ email, status: 'pending' }),
  ]);
  const activityPath = '/api/flows/' + flowId + '/activity';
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
  await closeModal(confirmation);

  await advanceClock(page, 'Run due work');
  const firstMail = await openMailbox(page, email, welcome);
  const unsubscribeUrl = await firstMail
    .getByRole('link', { name: 'Unsubscribe', exact: true })
    .getAttribute('href');
  expect(unsubscribeUrl).toContain('/unsubscribe/');
  await closeModal(firstMail);
  const inbox = rowsFor(page, email);
  await expect(inbox).toHaveCount(2);
  await expect(
    inbox.getByRole('button', { name: second, exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Clock & jobs' }).click();
  await advanceClock(page, '+3 days');
  await page.getByRole('button', { name: 'Mailbox', exact: true }).click();
  await expect(
    inbox.getByRole('button', { name: second, exact: true }),
  ).toBeVisible();
  await expect(
    inbox.getByRole('button', { name: third, exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Clock & jobs' }).click();
  await advanceClock(page, '+4 days');
  await page.getByRole('button', { name: 'Mailbox', exact: true }).click();
  await expect(
    inbox.getByRole('button', { name: third, exact: true }),
  ).toBeVisible();
  await expect(inbox).toHaveCount(4);
  await page.goto(flowUrl);
  await expect(
    rowsFor(page, email).filter({ hasText: /complete/i }),
  ).toHaveCount(1);
  await expect(
    page
      .locator('dl.stats div')
      .filter({ has: page.getByText('Completed', { exact: true }) })
      .locator('dd'),
  ).toHaveText('1');

  await openSection(page, 'Campaigns');
  const issue = await createIssue(page);
  const title = 'The edition queued before withdrawal';
  await page.getByLabel('Message heading').fill(title);
  await addBlock(page, 'Markdown text');
  await page
    .getByLabel('Markdown', { exact: true })
    .fill('Thank you for reading the print edition.');
  await page
    .getByRole('button', { name: 'Review & send', exact: true })
    .click();
  const delivery = modal(page, 'Review & send');
  await delivery.getByRole('button', { name: 'Send now', exact: true }).click();
  await delivery
    .getByLabel('Audience', { exact: true })
    .selectOption({ label: listName });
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

  await openLab(page);
  await advanceClock(page, 'Run due work');
  await page.getByRole('searchbox', { name: 'Search mailbox' }).fill(email);
  await expect(rowsFor(page, email)).toHaveCount(4);
  await expect(
    page.getByRole('button', { name: title, exact: true }),
  ).toHaveCount(0);
  await page.goto(resultsUrl);
  await expect(rowsFor(page, email)).toContainText('Skipped');
  const results = await readApi<{ counts: Record<string, number> }>(
    request,
    '/api/issues/' + issue + '/report',
  );
  expect(results.counts).toMatchObject({ total: 1, skipped: 1, accepted: 0 });
  await page.goto(audienceUrl);
  await expect(memberRow).toContainText('Unsubscribed');
});
