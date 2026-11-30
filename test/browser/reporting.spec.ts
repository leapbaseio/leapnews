import { expect, test } from '@playwright/test';
import type { Audience, Issue } from '../../shared/model';
import {
  chooseOption,
  selectControl,
  modal,
  openSection,
  readApi,
  runId,
} from './support';

test('distinguishes loading, failure and a genuinely empty campaign list', async ({
  page,
}) => {
  let releaseRequest!: () => void;
  const hold = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });
  let fail = true;
  await page.route('**/api/w/default/issues?view=summary', async (route) => {
    await hold;
    if (fail) {
      await route.fulfill({
        status: 503,
        json: { error: 'Campaigns could not be loaded.' },
      });
    } else {
      await route.fulfill({ json: [] });
    }
  });
  await page.goto('/studio/w/default/mail?status=sent');
  const empty = page.getByRole('heading', { name: 'No campaigns yet' });
  await expect(page.getByText('Loading campaigns…')).toBeVisible();
  await expect(empty).toHaveCount(0);
  releaseRequest();
  await expect(page.getByRole('alert')).toHaveText(
    'Campaigns could not be loaded.',
  );
  await expect(empty).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(empty).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'New campaign', exact: true }),
  ).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(
    0,
  );
});

test('keeps the delivery filters available while loading and offers retry on failure', async ({
  page,
}) => {
  const endpoint = '**/api/w/default/issues/issue-print-table/report';
  let failRequest!: () => void;
  const waiting = new Promise<void>((resolve) => {
    failRequest = resolve;
  });
  await page.route(
    endpoint,
    async (route) => {
      await waiting;
      await route.fulfill({
        status: 503,
        json: { error: 'Delivery results could not be loaded.' },
      });
    },
    { times: 1 },
  );
  await page.goto('/studio/w/default/mail/issue-print-table/report');
  const empty = page.getByRole('heading', { name: 'No recipients recorded' });
  const noMatches = page.getByRole('heading', {
    name: 'No matching recipients',
  });
  const recipients = page
    .locator('.stats div')
    .filter({ hasText: 'Recipients' })
    .locator('dd');
  await expect(page.getByText('Loading delivery results…')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search recipients' }).fill('abc');
  await expect(recipients).toHaveText('—');
  await expect(empty.or(noMatches)).toHaveCount(0);
  failRequest();
  await expect(page.getByRole('alert')).toHaveText(
    'Delivery results could not be loaded.',
  );
  await expect(empty.or(noMatches)).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(recipients).toHaveText(/^\d+$/);
  await expect(empty.or(noMatches)).toBeVisible();
});

test('reuses publication data during navigation and refreshes summaries after deleting a campaign', async ({
  page,
  request,
}) => {
  const title = 'Cache review ' + runId;
  expect(
    (
      await request.post('/api/w/default/issues', { data: { subject: title } })
    ).ok(),
  ).toBeTruthy();
  const reads = new Map([
    ['/api/w/default/settings', 0],
    ['/api/w/default/audiences', 0],
    ['/api/w/default/issues?view=summary', 0],
  ]);
  page.on('request', (request) => {
    const url = new URL(request.url());
    const path = url.pathname + url.search;
    if (request.method() === 'GET' && reads.has(path))
      reads.set(path, reads.get(path)! + 1);
  });
  await page.goto('/studio/w/default/overview');
  await expect(
    page.getByRole('link', { name: title, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: /Confirmed memberships \d+/ }),
  ).toBeVisible();
  await openSection(page, 'Campaigns');
  const row = page.getByRole('row').filter({ hasText: title });
  await expect(row).toBeVisible();
  const campaignSearch = page.getByRole('searchbox', {
    name: 'Search campaigns',
  });
  await campaignSearch.fill('absent-' + runId);
  await page
    .getByRole('navigation', { name: 'Filter campaigns' })
    .getByRole('link', { name: 'Sent', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'No matching campaigns' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\/studio\/w\/default\/mail$/);
  await expect(campaignSearch).toBeFocused();
  await expect(campaignSearch).toHaveValue('');
  await expect(row).toBeVisible();
  await openSection(page, 'Settings');
  await expect(
    page.getByRole('heading', { name: 'Settings', exact: true }),
  ).toBeVisible();
  await openSection(page, 'Campaigns');
  await expect(row).toBeVisible();
  expect([...reads.values()]).toEqual([1, 1, 1]);
  await row.getByRole('button', { name: 'Delete ' + title }).click();
  await modal(page, 'Delete this draft?')
    .getByRole('button', { name: 'Delete draft', exact: true })
    .click();
  await expect(row).toHaveCount(0);
  expect(reads.get('/api/w/default/issues?view=summary')).toBe(2);
  await openSection(page, 'Overview');
  await expect(
    page.getByRole('link', { name: title, exact: true }),
  ).toHaveCount(0);
});

test('explains a missed send, shows bounce details and cancels a removed schedule', async ({
  page,
  request,
}) => {
  const accepted = async (path: string, data: object) => {
    const response = await request.post(path, { data });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response;
  };
  const list: Audience = await (
    await accepted('/api/w/default/audiences', {
      name: 'Readers for delivery review ' + runId,
    })
  ).json();
  const title = 'Delivery review ' + runId;
  const issue: Issue = await (
    await accepted('/api/w/default/issues', {
      subject: title,
      audienceId: list.id,
    })
  ).json();
  const route = '/api/w/default/issues/' + issue.id;
  await page.goto('/studio/w/default/mail/' + issue.id + '/report');
  const recipientSearch = page.getByRole('searchbox', {
    name: 'Search recipients',
  });
  await recipientSearch.fill('absent-' + runId);
  await expect(
    page.getByRole('heading', { name: 'No recipients recorded' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(
    0,
  );
  const edited = await request.patch(route, {
    data: {
      revision: issue.revision,
      subject: title,
      content: {
        title,
        eyebrow: '',
        deck: '',
        blocks: [{ id: 'review', kind: 'text', text: 'A synthetic edition.' }],
      },
    },
  });
  expect(edited.ok()).toBeTruthy();
  const future = async () => {
    const { now } = await readApi<{ now: string }>(
      request,
      '/api/w/default/clock',
    );
    return new Date(Date.parse(now) + 60_000).toISOString();
  };
  await accepted(route + '/schedule', { at: await future() });
  await accepted('/api/lab/tick', { minutes: 2 });
  await page.goto('/studio/w/default/overview');
  await page.getByRole('link', { name: title, exact: true }).click();
  await expect(
    page.getByText('This audience has no eligible readers.', { exact: true }),
  ).toBeVisible();
  const trail = page.getByRole('navigation', { name: 'Breadcrumb' });
  await trail.getByRole('link', { name: 'Campaigns', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: title })).toContainText(
    'This audience has no eligible readers.',
  );

  const reader = 'report-' + runId + '@example.test';
  await accepted('/api/w/default/audiences/' + list.id + '/import', {
    csv: 'email\n' + reader,
    mapping: { email: 'email' },
    status: 'subscribed',
    evidence: 'Requested the synthetic reporting fixture.',
  });
  await accepted(route + '/send', {});
  await accepted('/api/lab/tick', {});
  const report = await readApi<{ recipients: { id: string }[] }>(
    request,
    route + '/report',
  );
  await accepted('/api/lab/event', {
    eventId: 'soft-' + runId,
    deliveryId: report.recipients[0].id,
    type: 'soft-bounce',
  });
  await page.goto('/studio/w/default/mail/' + issue.id + '/report');
  await expect(page.getByRole('row').filter({ hasText: reader })).toContainText(
    'Soft bounce',
  );
  const outcome = selectControl(page, 'Filter recipient status');
  await chooseOption(page, 'Filter recipient status', 'accepted');
  await recipientSearch.fill('absent-' + runId);
  await expect(
    page.getByRole('heading', { name: 'No matching recipients' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(outcome).toHaveText('All outcomes');
  await expect(recipientSearch).toHaveValue('');
  await expect(recipientSearch).toBeFocused();
  await expect(page.getByRole('row').filter({ hasText: reader })).toBeVisible();
  await expect(trail.locator('[aria-current=page]')).toHaveText(
    'Delivery results',
  );
  await trail.getByRole('link', { name: title, exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Save as template' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Send', exact: true }),
  ).toHaveCount(0);
  await page
    .getByLabel('Preview text')
    .fill('Updated for a test after the campaign');
  await page.getByRole('button', { name: 'Send test', exact: true }).click();
  const retest = modal(page, 'Send a test email');
  await expect(retest.getByRole('button', { name: 'Send now' })).toHaveCount(0);
  await retest.getByLabel('Send test to').fill('after-send@example.test');
  await retest.getByRole('button', { name: 'Send test email' }).click();
  await expect(
    retest.getByText('Test sent to after-send@example.test.'),
  ).toBeVisible();
  const inbox = await readApi<{
    mailbox: { recipient: string; kind: string; html: string }[];
  }>(request, '/api/lab');
  expect(
    inbox.mailbox.find(
      (mail) =>
        mail.recipient === 'after-send@example.test' && mail.kind === 'test',
    )?.html,
  ).toContain('Updated for a test after the campaign');
  await retest.getByRole('button', { name: 'Done' }).click();

  const duplicate: Issue = await (
    await accepted(route + '/duplicate', {})
  ).json();
  const copyRoute = '/api/w/default/issues/' + duplicate.id;
  await accepted(copyRoute + '/schedule', { at: await future() });
  await page.goto('/studio/w/default/mail?status=scheduled');
  await page.getByRole('button', { name: 'Delete ' + title }).click();
  await modal(page, 'Delete this campaign?')
    .getByRole('button', { name: 'Delete campaign', exact: true })
    .click();
  await expect(page.getByRole('row').filter({ hasText: title })).toHaveCount(0);
  await accepted('/api/lab/tick', { minutes: 2 });
  expect((await request.get(copyRoute)).status()).toBe(404);
  const lab = await readApi<{
    jobs: { ref: string; kind: string; status: string }[];
  }>(request, '/api/lab');
  expect(
    lab.jobs.find((j) => j.ref === duplicate.id && j.kind === 'schedule')
      ?.status,
  ).toBe('cancelled');
});
