import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { Issue } from '../../shared/model';
import {
  navigation,
  openSection,
  origin,
  readApi,
  runId,
  saveIssue,
} from './support';

const memberships = (context: BrowserContext, value: 'both' | 'north') =>
  context.addCookies([
    { name: 'leapnews_fixture_memberships', value, url: origin },
  ]);

const switcher = (page: Page, publication: string) =>
  page.getByRole('button', { name: publication + ', switch workspace' });

async function switchWorkspace(page: Page, from: string, to: string) {
  await switcher(page, from).click();
  await page.getByRole('link', { name: to, exact: true }).click();
}

test('legacy Studio links open an accessible workspace and single memberships show a label', async ({
  context,
  page,
}) => {
  await memberships(context, 'north');
  const seen: string[] = [];
  page.on('request', (request) => seen.push(new URL(request.url()).pathname));

  await page.goto('/studio/mail/issue-shelf?view=delivery');
  await expect(page).toHaveURL('/studio/w/north/mail');
  await expect(page.getByRole('heading', { name: 'Campaigns' })).toBeVisible();
  await expect(
    page.locator('.sidebar').getByText('North Journal'),
  ).toBeVisible();
  await expect(page.locator('.topbar')).not.toContainText('North Journal');
  await expect(switcher(page, 'North Journal')).toHaveCount(0);
  await expect(
    navigation(page).getByRole('link', { name: 'Settings' }),
  ).toHaveAttribute('href', '/studio/w/north/settings');
  expect(seen.some((path) => path.startsWith('/api/w/default/'))).toBe(false);
  expect(
    (await page.request.get('/api/w/default/issues/issue-shelf')).status(),
  ).toBe(403);
  expect(
    (await page.goto('/studio/w/default/mail/issue-shelf'))?.status(),
  ).toBe(403);
});

test('keeps the sidebar switcher usable with the rail collapsed and on mobile', async ({
  context,
  page,
}) => {
  await memberships(context, 'both');
  await page.goto('/studio/w/default/templates');
  const sidebar = page.locator('.sidebar');
  const option = sidebar.getByRole('link', {
    name: 'North Journal',
    exact: true,
  });
  const current = sidebar.getByRole('button', {
    name: 'The Fieldnotes, switch workspace',
  });
  await expect(current).toBeVisible();
  await expect(page.locator('.topbar')).not.toContainText('The Fieldnotes');
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await current.click();
  await expect(option).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(current).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await current.click();
  await expect(option).toBeInViewport();
  await option.click();
  await expect(page).toHaveURL('/studio/w/north/templates');
  await expect(
    sidebar.getByRole('button', { name: 'North Journal, switch workspace' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test('switches to another workspace from the account card', async ({
  context,
  page,
}) => {
  await memberships(context, 'both');
  await page.route('**/api/w/default/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        operator: { email: 'owner@example.test', role: 'owner' },
      },
    });
  });
  await page.goto('/studio/w/default/settings/profile');
  const workspaces = page.getByRole('region', { name: 'My workspaces' });
  await expect(
    workspaces
      .getByRole('listitem')
      .filter({ hasText: 'The Fieldnotes' })
      .getByText('Current'),
  ).toBeVisible();
  await workspaces
    .getByRole('link', { name: 'Switch to North Journal' })
    .click();
  await expect(page).toHaveURL('/studio/w/north/overview');
  await expect(switcher(page, 'North Journal')).toBeVisible();
});

test('switching workspaces isolates late campaign reads, exports, previews, and signup links', async ({
  context,
  page,
}) => {
  await memberships(context, 'both');
  const subject = 'North-only campaign ' + runId;
  const created = await page.request.post('/api/w/north/issues', {
    data: { subject },
  });
  expect(created.ok()).toBeTruthy();

  const hold = Promise.withResolvers<void>();
  await page.route('**/api/w/default/issues?view=summary', async (route) => {
    const response = await route.fetch();
    await hold.promise;
    await route.fulfill({ response });
  });
  const defaultRead = page.waitForRequest(
    '**/api/w/default/issues?view=summary',
  );
  await page.goto('/studio/w/default/mail');
  try {
    await defaultRead;
    const control = switcher(page, 'The Fieldnotes');
    await control.focus();
    await page.keyboard.press('Enter');
    await expect(control).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.getByRole('link', { name: 'The Fieldnotes', exact: true }),
    ).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Escape');
    await expect(control).toBeFocused();
    await switchWorkspace(page, 'The Fieldnotes', 'North Journal');
    await expect(page).toHaveURL('/studio/w/north/mail');
    await expect(page.getByRole('link', { name: subject })).toBeVisible();

    const delayedResponse = page.waitForResponse(
      '**/api/w/default/issues?view=summary',
    );
    hold.resolve();
    await delayedResponse;
    await expect(page.getByRole('link', { name: subject })).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'The printmaker’s table' }),
    ).toHaveCount(0);
  } finally {
    hold.resolve();
  }

  await openSection(page, 'Audience');
  const exportLink = page.getByRole('link', { name: 'Export CSV' });
  await expect(exportLink).toHaveAttribute(
    'href',
    '/api/w/north/audiences/fieldnotes-readers/export',
  );
  const download = page.waitForEvent('download');
  await exportLink.click();
  expect(new URL((await download).url()).pathname).toBe(
    '/api/w/north/audiences/fieldnotes-readers/export',
  );
  await page.getByRole('button', { name: 'Signup forms' }).click();
  await expect(page.getByLabel('Signup URL')).toHaveValue(
    origin + '/p/north/signup?audienceId=fieldnotes-readers',
  );
  await expect(page.getByLabel('Widget code')).toHaveValue(
    '<script async src="' +
      origin +
      '/p/north/widget.js" data-audience="fieldnotes-readers"></script>',
  );

  const preview = page.waitForResponse((response) =>
    /^\/api\/w\/north\/templates\/[^/]+\/preview$/.test(
      new URL(response.url()).pathname,
    ),
  );
  await openSection(page, 'Templates');
  expect((await preview).ok()).toBeTruthy();
  await expect(
    page.locator('iframe[title$=" preview"]').first(),
  ).toHaveAttribute('src', /^\/api\/w\/north\/templates\/[^/]+\/preview$/);
});

test('a queued draft save stays with its publication when two tabs use the same campaign ID', async ({
  context,
  page,
}) => {
  await memberships(context, 'both');
  const defaultIssue = '/api/w/default/issues/issue-shelf';
  const northIssue = '/api/w/north/issues/issue-shelf';
  const defaultUrl = '/studio/w/default/mail/issue-shelf';
  const northUrl = '/studio/w/north/mail/issue-shelf';
  const original = await readApi<Issue>(page.request, defaultIssue);
  const north = await readApi<Issue>(page.request, northIssue);
  expect(north.content.title).toBeTruthy();
  expect(north.content.title).not.toBe(original.content.title);

  await page.goto(defaultUrl);
  const second = await context.newPage();
  await second.goto(northUrl);
  const northTrail = second.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(northTrail.locator('[aria-current=page]')).toHaveText(
    north.subject,
  );
  await expect(
    northTrail.getByRole('link', { name: 'Campaigns' }),
  ).toHaveAttribute('href', '/studio/w/north/mail');
  await expect(
    page.getByRole('textbox', { name: 'Message heading', exact: true }),
  ).toHaveValue(original.content.title);
  await expect(
    second.getByRole('textbox', { name: 'Message heading', exact: true }),
  ).toHaveValue(north.content.title);

  const hold = Promise.withResolvers<void>();
  await page.route('**' + defaultIssue, async (route) => {
    if (route.request().method() === 'PATCH') await hold.promise;
    await route.continue();
  });
  const save = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === defaultIssue &&
      response.request().method() === 'PATCH',
  );
  const edited = 'Default draft ' + runId;
  try {
    await page
      .getByRole('textbox', { name: 'Message heading', exact: true })
      .fill(edited);
    await switchWorkspace(page, 'The Fieldnotes', 'North Journal');
    await expect(page).toHaveURL('/studio/w/north/mail');
    await expect(second).toHaveURL(northUrl);
    await expect(
      second.getByRole('textbox', { name: 'Message heading', exact: true }),
    ).toHaveValue(north.content.title);
  } finally {
    hold.resolve();
  }
  expect((await save).ok()).toBeTruthy();
  expect((await readApi<Issue>(page.request, defaultIssue)).content.title).toBe(
    edited,
  );
  expect((await readApi<Issue>(page.request, northIssue)).content.title).toBe(
    north.content.title,
  );

  const northEdit = 'North draft ' + runId;
  await second
    .getByRole('textbox', { name: 'Message heading', exact: true })
    .fill(northEdit);
  await saveIssue(second);
  await page.goBack();
  await expect(page).toHaveURL(defaultUrl);
  await expect(
    page.getByRole('textbox', { name: 'Message heading', exact: true }),
  ).toHaveValue(edited);
  expect((await readApi<Issue>(page.request, northIssue)).content.title).toBe(
    northEdit,
  );
});
