import { expect, test } from '@playwright/test';
import type { Issue } from '../../shared/model';
import {
  addBlock,
  fixtureAction,
  closeModal,
  createIssue,
  modal,
  messageFor,
  openSection,
  readApi,
  rowsFor,
  runId,
} from './support';

type Mail = {
  kind: string;
  recipient: string;
  subject: string;
  providerId: string;
};
type DeliveryReport = {
  counts: Record<string, number>;
  recipients: {
    email: string;
    status: string;
    attempts: number;
    providerId: string;
  }[];
};

test('flushes a personalized test, schedules handoff and retries only a rejected recipient', async ({
  page,
  request,
}, testInfo) => {
  await page.goto('/studio');
  const id = await createIssue(page);
  const rawTitle = 'On the drying rack, {{ first_name | reader }}';
  const previewText = 'See the new ink, {{ first_name | reader }}.';
  const miraTitle = 'On the drying rack, Mira';
  const theoTitle = 'On the drying rack, Theo';
  const issueUrl = page.url();
  await page
    .getByRole('textbox', { name: 'Message heading', exact: true })
    .fill(rawTitle);
  await addBlock(page, 'Markdown text');
  await page
    .getByLabel('Markdown', { exact: true })
    .fill('The ink has dried. Hello, {{ first_name | reader }}.');
  await page.getByLabel('Preview text').fill(previewText);
  await page.getByRole('button', { name: 'Send', exact: true }).click();

  const delivery = modal(page, 'Review & send');
  await expect(
    delivery.getByRole('heading', { name: 'Preflight checks' }),
  ).toBeVisible();
  await delivery.getByLabel('Send test to').fill('mira@example.test');
  await delivery
    .getByRole('button', { name: 'Send test email', exact: true })
    .click();
  await expect(
    delivery.getByText('Test sent to mira@example.test.'),
  ).toBeVisible();
  const message = await messageFor(request, 'mira@example.test', miraTitle);
  expect(message.providerId).toBeTruthy();
  expect(message.html).toContain('The ink has dried. Hello, Mira.');
  expect(message.html).toContain('See the new ink, Mira.');
  expect(message.html).toContain('<table');

  await page.goto(issueUrl);
  await expect(page.getByLabel('Preview text')).toHaveValue(previewText);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await delivery.getByRole('button', { name: 'Schedule', exact: true }).click();
  const year = delivery.getByRole('spinbutton', { name: /year/i });
  await expect(year).toHaveAttribute('aria-valuenow', '2030');
  await delivery.getByRole('button', { name: 'Choose send date' }).click();
  const calendar = page.getByRole('dialog', { name: 'Choose send date' });
  await expect(calendar.getByRole('grid')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(calendar).toHaveCount(0);
  await delivery
    .getByRole('button', { name: 'Schedule issue', exact: true })
    .click();
  await expect(delivery.getByText(/^Scheduled for /)).toBeVisible();
  await closeModal(delivery);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Manage send' })).toBeVisible();
  const scheduled = await readApi<Issue>(
    request,
    '/api/w/default/issues/' + id,
  );
  expect(scheduled.status).toBe('scheduled');
  expect(scheduled.scheduledAt).toBeTruthy();
  await openSection(page, 'Campaigns');
  await page
    .getByRole('navigation', { name: 'Filter campaigns' })
    .getByRole('link', { name: 'Scheduled', exact: true })
    .click();
  await expect(
    page.getByRole('link', { name: rawTitle, exact: true }),
  ).toBeVisible();

  await fixtureAction(request, 'fault', {
    email: 'theo@example.test',
    mode: 'reject-once',
  });
  await fixtureAction(request, 'tick');
  expect(
    (await readApi<Issue>(request, '/api/w/default/issues/' + id)).status,
  ).toBe('scheduled');
  await fixtureAction(request, 'tick', { minutes: 60 });

  await page.goto('/studio/w/default/mail');
  await page
    .getByRole('searchbox', { name: 'Search campaigns' })
    .fill(rawTitle);
  const mailRow = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: rawTitle, exact: true }) });
  await mailRow.getByRole('link', { name: 'Results' }).click();
  const reportUrl = page.url();
  const theo = rowsFor(page, 'theo@example.test');
  const mira = rowsFor(page, 'mira@example.test');
  await expect(theo).toContainText('Failed');
  await expect(mira).toContainText('Accepted');
  await expect(rowsFor(page, 'rory@example.test')).toHaveCount(0);
  const reportPath = '/api/w/default/issues/' + id + '/report';
  const first = await readApi<DeliveryReport>(request, reportPath);
  expect(first.counts).toMatchObject({ failed: 1, accepted: 2, delivered: 0 });
  await expect(page.getByText('Partial send', { exact: true })).toBeVisible();
  const miraReceipt = first.recipients.find(
    (person) => person.email === 'mira@example.test',
  )?.providerId;
  expect(miraReceipt).toBeTruthy();
  const reportScreenshot = testInfo.outputPath('partial-delivery-report.png');
  await page.screenshot({ path: reportScreenshot });
  await testInfo.attach('partial delivery report', {
    path: reportScreenshot,
    contentType: 'image/png',
  });

  await page.getByRole('button', { name: 'Retry eligible failures' }).click();
  await expect(
    page.getByText('Eligible failed recipients were queued for retry.'),
  ).toBeVisible();
  await fixtureAction(request, 'tick');
  const broadcast = await messageFor(request, 'theo@example.test', theoTitle);
  expect(broadcast.html).toContain('The ink has dried. Hello, Theo.');
  expect(broadcast.headers['List-Unsubscribe']).toContain('/unsubscribe/');
  await fixtureAction(request, 'event', {
    deliveryId: broadcast.deliveryId,
    eventId: 'browser-delivered-' + runId,
    type: 'delivered',
  });

  await page.goto(reportUrl);
  await expect(theo).toContainText(/delivered/i);
  await page.getByRole('searchbox', { name: 'Search recipients' }).fill('theo');
  await expect(mira).toHaveCount(0);
  await expect(
    theo.getByRole('cell', { name: '2', exact: true }),
  ).toBeVisible();
  const complete = await readApi<DeliveryReport>(request, reportPath);
  expect(complete.counts).toMatchObject({
    failed: 0,
    accepted: 3,
    delivered: 1,
  });
  expect(
    complete.recipients.find((person) => person.email === 'mira@example.test'),
  ).toMatchObject({ providerId: miraReceipt, attempts: 1 });
  expect(
    complete.recipients.find((person) => person.email === 'theo@example.test')
      ?.attempts,
  ).toBe(2);
  const lab = await readApi<{ mailbox: Mail[] }>(request, '/api/lab');
  expect(
    lab.mailbox.filter(
      (message) =>
        message.kind === 'broadcast' && message.subject === miraTitle,
    ),
  ).toHaveLength(1);
});
