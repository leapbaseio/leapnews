import { expect, test } from '@playwright/test';
import { readApi } from './support';
import type { Settings } from '../../shared/model';

test('edits settings in place and preserves another editor’s sender changes', async ({
  page,
  request,
}) => {
  const original = await readApi<Settings>(request, '/api/w/default/settings');
  const patches: Record<string, unknown>[] = [];
  page.on('request', (req) => {
    if (
      new URL(req.url()).pathname === '/api/w/default/settings' &&
      req.method() === 'PATCH'
    )
      patches.push(req.postDataJSON());
  });
  await page.route('**/api/w/default/settings/senders', (route) =>
    route.fulfill({ json: { domains: [] } }),
  );
  try {
    await page.goto('/studio/w/default/settings');
    await expect(page.getByRole('textbox')).toHaveCount(0);
    const details = page.getByRole('region', { name: 'Publication details' });
    await details
      .getByRole('button', { name: 'Edit publication details' })
      .click();
    await details.getByLabel('Publication footer').fill('Cancelled change');
    await details.getByRole('button', { name: 'Cancel' }).click();
    await expect(
      details.getByRole('button', { name: 'Edit publication details' }),
    ).toBeFocused();
    await expect(details.getByText('Cancelled change')).toHaveCount(0);
    expect(patches).toHaveLength(0);
    await details
      .getByRole('button', { name: 'Edit publication details' })
      .click();
    await details.getByLabel('Publication footer').fill('A local test footer');
    await details.getByRole('button', { name: 'Save changes' }).click();
    await expect(details.getByText('A local test footer')).toBeVisible();
    expect(patches[0]).toEqual({ footer: 'A local test footer' });
    const defaults = page.getByRole('region', { name: 'Sending defaults' });
    await defaults.getByRole('button', { name: 'Add sender' }).click();
    const form = defaults.getByRole('form', { name: 'Add sender' });
    await form.getByLabel('Sender name').fill('Weekend');
    await form
      .getByLabel('Sender email', { exact: true })
      .fill('weekend@example.test');
    await expect(form.getByText('Domain unverified')).toBeVisible();
    await form.getByRole('button', { name: 'Save changes' }).click();
    const edit = defaults.getByRole('button', {
      name: 'Edit weekend@example.test',
    });
    await edit.click();
    await defaults.getByLabel('Sender name').fill('Sundays');
    const saved = await readApi<Settings>(request, '/api/w/default/settings');
    const concurrent = { name: 'Dispatch desk', email: 'desk@example.test' };
    await request.patch('/api/w/default/settings', {
      data: { senders: [...(saved.senders ?? []), concurrent] },
    });
    await defaults.getByRole('button', { name: 'Save changes' }).click();
    await expect(defaults.getByRole('alert')).toContainText(
      'sender list changed',
    );
    await defaults.getByRole('button', { name: 'Cancel' }).click();
    await expect(defaults.getByText('Dispatch desk')).toBeVisible();
    await edit.click();
    await defaults.getByLabel('Sender name').fill('Sundays');
    await defaults.getByRole('button', { name: 'Save changes' }).click();
    await expect(defaults.getByText('Sundays')).toBeVisible();
    await defaults
      .getByRole('button', { name: 'Remove weekend@example.test' })
      .click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Remove sender' })
      .click();
    await expect(edit).toHaveCount(0);
    await expect(defaults.getByText('Dispatch desk')).toBeVisible();
  } finally {
    await request.patch('/api/w/default/settings', {
      data: { footer: original.footer, senders: original.senders },
    });
  }
});

test('keeps provider diagnostics and switch failures beside the affected control', async ({
  page,
}) => {
  let failDomains = true,
    failSwitch = true;
  await page.route('**/api/w/default/tracking', (route) =>
    route.fulfill({
      json: { source: null, endpoint: '/test/webhook', events: [] },
    }),
  );
  await page.route('**/api/w/default/settings/senders', (route) =>
    failDomains
      ? route.fulfill({
          status: 502,
          json: { error: 'Resend could not list sending domains (HTTP 401).' },
        })
      : route.fulfill({ json: { domains: ['example.test'] } }),
  );
  await page.route('**/api/w/default/settings', async (route) => {
    if (route.request().method() === 'PATCH' && failSwitch)
      return route.fulfill({
        status: 503,
        json: { error: 'Try again shortly.' },
      });
    return route.continue();
  });
  await page.goto('/studio/w/default/settings/integrations');
  await expect(page.getByText('Sender domains unavailable')).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Manage Resend' }).click();
  await expect(page.getByRole('alert')).toContainText('401');
  failDomains = false;
  await page.getByRole('button', { name: 'Retry sender domains' }).click();
  await expect(page.getByText('Domains verified')).toBeVisible();
  const tracking = page.getByRole('switch', {
    name: 'Record engagement from Resend',
  });
  const original = await tracking.isChecked();
  await tracking.click();
  await expect(page.getByRole('alert')).toHaveText('Try again shortly.');
  await expect(tracking).toBeChecked({ checked: original });
  failSwitch = false;
  await tracking.click();
  await expect(tracking).toBeEnabled();
  await page.reload();
  await page.getByRole('button', { name: 'Manage Resend' }).click();
  await expect(tracking).toBeChecked({ checked: !original });
  await tracking.click();
  await expect(tracking).toBeEnabled();
});

test('lists members first and keeps invitations and expired invites separate on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let members = [
    { email: 'owner@example.test', role: 'owner', status: 'active' },
    { email: 'old@example.test', role: 'editor', status: 'expired' },
  ];
  await page.route('**/api/w/default/settings', async (route) => {
    const resp = await route.fetch();
    await route.fulfill({
      response: resp,
      json: { ...(await resp.json()), operator: members[0] },
    });
  });
  await page.route('**/api/w/default/studio/team', (route) => {
    if (route.request().method() === 'POST') {
      members = [
        ...members,
        {
          email: route.request().postDataJSON().email,
          role: 'editor',
          status: 'invited',
        },
      ];
      return route.fulfill({ status: 201, json: { ok: true } });
    }
    return route.fulfill({ json: members });
  });
  await page.goto('/studio/w/default/settings/team');
  await expect(
    page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link'),
  ).toHaveText(['Publication', 'Integrations', 'Team', 'Profile']);
  const team = page.getByRole('region', { name: 'Members', exact: true });
  await expect(team.getByText('owner@example.test')).toBeVisible();
  await expect(team.getByRole('textbox')).toHaveCount(0);
  const invitations = page.getByRole('region', {
    name: 'Invitations',
    exact: true,
  });
  await expect(invitations.getByText('Expired')).toBeVisible();
  await team.getByRole('button', { name: 'Invite teammate' }).click();
  await team.getByLabel('Teammate email').fill('guest@example.test');
  await team.getByRole('button', { name: 'Send invitation' }).click();
  await expect(invitations.getByText('guest@example.test')).toBeVisible();
  await expect(team.getByRole('textbox')).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
