import { expect, test } from '@playwright/test';
import type { Issue } from '../../shared/model';
import {
  addBlock,
  advanceClock,
  closeModal,
  createIssue,
  modal,
  openLab,
  openMailbox,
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
  await page.getByLabel('Message heading').fill(rawTitle);
  await addBlock(page, 'Markdown text');
  await page
    .getByLabel('Markdown', { exact: true })
    .fill('The ink has dried. Hello, {{ first_name | reader }}.');
  await page.getByLabel('Preview text').fill(previewText);
  await page
    .getByRole('button', { name: 'Review & send', exact: true })
    .click();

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
  await delivery.getByRole('link', { name: 'Open delivery lab' }).click();
  const testMessage = await openMailbox(page, 'mira@example.test', miraTitle);
  await expect(
    testMessage.getByText('Provider receipt', { exact: true }),
  ).toBeVisible();
  await expect(
    testMessage
      .frameLocator('iframe')
      .getByText('The ink has dried. Hello, Mira.'),
  ).toBeVisible();
  await testMessage.getByRole('button', { name: 'View HTML source' }).click();
  const html = await testMessage.locator('pre.code-input').textContent();
  expect(html).toContain('See the new ink, Mira.');
  expect(html).toContain('<table');
  await closeModal(testMessage);
  await expect(
    page
      .getByLabel('Filter message type')
      .locator('option')
      .filter({ hasText: /^test$/ }),
  ).toHaveCount(1);

  await page.goto(issueUrl);
  await expect(page.getByLabel('Preview text')).toHaveValue(previewText);
  await page
    .getByRole('button', { name: 'Review & send', exact: true })
    .click();
  await delivery.getByRole('button', { name: 'Schedule', exact: true }).click();
  const when = delivery.getByLabel('Local send time');
  await expect(when).toHaveValue(/^2030-\d{2}-\d{2}T\d{2}:\d{2}$/);
  await delivery
    .getByRole('button', { name: 'Schedule issue', exact: true })
    .click();
  await expect(delivery.getByText(/^Scheduled for /)).toBeVisible();
  await closeModal(delivery);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Manage send' })).toBeVisible();
  const scheduled = await readApi<Issue>(request, '/api/issues/' + id);
  expect(scheduled.status).toBe('scheduled');
  expect(scheduled.scheduledAt).toBeTruthy();
  await openSection(page, 'Campaigns');
  await page
    .getByRole('navigation', { name: 'Filter issues' })
    .getByRole('link', { name: 'Scheduled', exact: true })
    .click();
  await expect(
    page.getByRole('link', { name: rawTitle, exact: true }),
  ).toBeVisible();

  await openLab(page);
  await page.getByRole('button', { name: 'Provider faults' }).click();
  await page
    .getByLabel('Recipient email', { exact: true })
    .fill('theo@example.test');
  await page.getByLabel('Fault mode').selectOption('reject-once');
  await page.getByRole('button', { name: 'Set provider fault' }).click();
  await expect(page.getByText('Provider fault configured.')).toBeVisible();
  await advanceClock(page, 'Run due work');
  await expect(
    page.getByRole('row').filter({ hasText: theoTitle }),
  ).toHaveCount(0);
  expect((await readApi<Issue>(request, '/api/issues/' + id)).status).toBe(
    'scheduled',
  );
  await page.getByRole('button', { name: 'Clock & jobs' }).click();
  await advanceClock(page, '+1 hour');

  await openSection(page, 'Campaigns');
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
  const reportPath = '/api/issues/' + id + '/report';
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
  await openLab(page);
  await advanceClock(page, 'Run due work');
  const broadcast = await openMailbox(page, 'theo@example.test', theoTitle);
  await expect(
    broadcast
      .frameLocator('iframe')
      .getByText('The ink has dried. Hello, Theo.'),
  ).toBeVisible();
  await expect(
    broadcast.getByRole('link', { name: 'Unsubscribe' }),
  ).toHaveAttribute('href', /\/unsubscribe\//);
  await broadcast
    .getByRole('button', { name: 'Record tracking event' })
    .click();
  await expect(page.getByLabel('Delivery ID')).not.toHaveValue('');
  await page.getByLabel('Event ID').fill('browser-delivered-' + runId);
  await page.getByLabel('Event type').selectOption('delivered');
  await page.getByRole('button', { name: 'Submit event' }).click();
  await expect(page.getByText(/Event processed/)).toBeVisible();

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
