import { expect, test } from '@playwright/test';
import { chooseOption, readApi, selectControl } from './support';
import type { Settings } from '../../shared/model';

test('saves publication and sending separately and prevents stale sender edits', async ({
  page,
  request,
}) => {
  const path = '/api/w/default/settings';
  const original = await readApi<Settings>(request, path);
  const patches: Record<string, unknown>[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === path && req.method() === 'PATCH')
      patches.push(req.postDataJSON());
  });
  try {
    await page.goto('/studio/w/default/settings');
    const publication = page.getByRole('form', {
      name: 'Publication settings',
    });
    const tabs = page.getByRole('navigation', { name: 'Settings sections' });
    const sendingTab = tabs.getByRole('link', { name: 'Sending', exact: true });
    const publicationTab = tabs.getByRole('link', {
      name: 'Publication',
      exact: true,
    });
    const footer = publication.getByLabel('Publication footer');
    const publicationSave = publication.getByRole('button', {
      name: 'Save changes',
    });
    await expect(publicationSave).toBeDisabled();
    await footer.fill('Cancelled change');
    await publication.getByRole('button', { name: 'Discard changes' }).click();
    await expect(footer).toHaveValue(original.footer);
    expect(patches).toHaveLength(0);
    await footer.fill('A local test footer');
    await sendingTab.click();
    await expect(sendingTab).toHaveAttribute('aria-current', 'page');
    await expect(publication).toBeHidden();
    const form = page.getByRole('form', { name: 'Sending settings' });
    const senders = form.getByRole('region', { name: 'Senders' });
    const save = form.getByRole('button', { name: 'Save changes' });
    await expect(save).toBeDisabled();
    await chooseOption(
      form,
      'Default broadcast audience',
      'First available audience',
    );
    await senders.getByRole('button', { name: 'Add sender' }).click();
    const added = senders.getByRole('group', {
      name: 'Alternate sender ' + ((original.senders?.length ?? 0) + 1),
    });
    await added.getByLabel('Name', { exact: true }).fill('Weekend');
    await added
      .getByLabel('Email', { exact: true })
      .fill('weekend@example.test');
    await publicationTab.click();
    await expect(footer).toHaveValue('A local test footer');
    await publicationSave.click();
    await expect(publication.getByText('Changes saved.')).toBeVisible();
    expect(patches).toEqual([{ footer: 'A local test footer' }]);
    await sendingTab.click();
    await expect(added.getByLabel('Name', { exact: true })).toHaveValue(
      'Weekend',
    );
    await save.click();
    await expect(form.getByText('Changes saved.')).toBeVisible();
    expect(patches).toHaveLength(2);
    expect(patches[1]).toEqual({
      defaultAudienceId: null,
      senders: [
        ...(original.senders ?? []),
        { name: 'Weekend', email: 'weekend@example.test' },
      ],
      expectedSenders: original.senders ?? [],
    });
    await page.reload();
    await expect(sendingTab).toHaveAttribute('aria-current', 'page');
    const trail = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(trail.locator('[aria-current=page]')).toHaveText('Sending');
    await expect(trail.getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/studio/w/default/settings',
    );
    await expect(selectControl(form, 'Default broadcast audience')).toHaveText(
      'First available audience',
    );
    await added.getByLabel('Name', { exact: true }).fill('Sundays');
    const saved = await readApi<Settings>(request, path);
    const concurrent = { name: 'Dispatch desk', email: 'desk@example.test' };
    await request.patch(path, {
      data: { senders: [...(saved.senders ?? []), concurrent] },
    });
    await save.click();
    await expect(form.getByRole('alert')).toContainText('sender list changed');
    await form.getByRole('button', { name: 'Discard changes' }).click();
    await expect(
      senders.getByRole('group').last().getByLabel('Name', { exact: true }),
    ).toHaveValue('Dispatch desk');
    await added
      .getByRole('button', { name: /Remove alternate sender/ })
      .click();
    await save.click();
    await expect(form.getByText('Changes saved.')).toBeVisible();
    const final = await readApi<Settings>(request, path);
    expect(final.senders).toContainEqual(concurrent);
    expect(
      final.senders?.some((sender) => sender.email === 'weekend@example.test'),
    ).toBe(false);
  } finally {
    await request.patch(path, {
      data: {
        footer: original.footer,
        defaultAudienceId: original.defaultAudienceId,
        senders: original.senders,
      },
    });
  }
});

test('keeps URL and uploaded logos in the same publication card', async ({
  page,
  request,
}) => {
  const path = '/api/w/default/settings';
  const original = await readApi<Settings>(request, path);
  const url = 'https://example.test/publication-logo.png';
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lfoAAAAASUVORK5CYII=',
    'base64',
  );
  await page.route(url, (route) =>
    route.fulfill({ contentType: 'image/png', body: png }),
  );
  try {
    await request.patch(path, { data: { logo: url } });
    await page.goto('/studio/w/default/settings');
    const form = page.getByRole('form', { name: 'Publication settings' });
    const card = form.getByRole('region', { name: 'Publication details' });
    const save = card.getByRole('button', { name: 'Save changes' });
    const remoteLogo = card.getByLabel('Logo URL', { exact: true });
    await expect(page.getByRole('region', { name: 'Senders' })).toBeHidden();
    await expect(form.locator('.settings-section')).toHaveCount(1);
    await expect(remoteLogo).toHaveValue(url);

    await remoteLogo.fill('mailto:logo@example.test');
    await expect(
      card.getByRole('img', { name: 'Publication logo preview' }),
    ).toHaveCount(0);
    await save.click();
    await expect(card.getByRole('alert')).toHaveText(
      'Enter a valid image URL.',
    );
    const replacement = '/brand/monogram.svg';
    await remoteLogo.fill(replacement);
    await save.click();
    await expect(card.getByText('Changes saved.')).toBeVisible();
    await page.reload();
    await expect(remoteLogo).toHaveValue(replacement);

    const upload = card.getByRole('button', { name: 'Upload image' });
    await upload.click();
    await expect(save).toBeDisabled();
    const imageFile = card.getByLabel('Upload logo', { exact: true });
    await imageFile.setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await expect(save).toBeEnabled();
    await card.getByRole('button', { name: 'Image URL' }).click();
    await expect(remoteLogo).toHaveValue(replacement);
    await expect(save).toBeDisabled();
    await upload.click();
    await imageFile.setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await save.click();
    await expect(card.getByText('Changes saved.')).toBeVisible();
    const uploaded = (await readApi<Settings>(request, path)).logo!;
    expect(uploaded).toMatch(/^\/media\/[a-f0-9-]+\.png$/);
    const asset = await request.get(uploaded);
    expect(await asset.body()).toEqual(png);
    await page.reload();
    await expect(upload).toHaveAttribute('aria-pressed', 'true');
    await expect(
      card.getByRole('img', { name: 'Publication logo preview' }),
    ).toHaveAttribute('src', uploaded);
    await card.getByRole('button', { name: 'Remove logo' }).click();
    await save.click();
    await expect(card.getByText('Changes saved.')).toBeVisible();
    expect((await readApi<Settings>(request, path)).logo).toBe('');
  } finally {
    await request.patch(path, { data: { logo: original.logo ?? '' } });
  }
});

test('opens provider setup directly and cancels it in one step', async ({
  page,
}) => {
  await page.route('**/api/w/default/settings/connections', (route) =>
    route.fulfill({
      json: {
        available: true,
        openai: { source: null, model: 'example-model' },
        resend: { source: null, test: null },
      },
    }),
  );
  await page.route('**/api/w/default/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        transport: 'disconnected',
        assistantProvider: null,
        githubSourceRepo: null,
      },
    });
  });
  await page.goto('/studio/w/default/settings/integrations');
  const connections = page.getByRole('region', { name: 'Connections' });
  await expect(
    connections.getByRole('heading', { name: 'GitHub' }),
  ).toBeVisible();
  await expect(connections.getByText('No repository assigned')).toBeVisible();
  await expect(
    connections.getByRole('button', { name: 'Manage GitHub' }),
  ).toHaveCount(0);
  for (const { provider, keyLabel, otherField } of [
    { provider: 'OpenAI', keyLabel: 'OpenAI project key', otherField: 'Model' },
    {
      provider: 'Resend',
      keyLabel: 'Resend API key',
      otherField: 'Sender email',
    },
  ]) {
    const connect = connections.getByRole('button', {
      name: 'Connect ' + provider,
    });
    const cancel = connections.getByRole('button', {
      name: 'Cancel ' + provider,
    });
    const key = connections.getByLabel(keyLabel);
    await connect.click();
    await expect(key).toBeFocused();
    await expect(connections.getByLabel(otherField)).toBeVisible();
    await expect(
      connections.getByRole('button', { name: /^Cancel/ }),
    ).toHaveCount(1);
    await expect(
      connections.getByRole('button', { name: 'Close ' + provider }),
    ).toHaveCount(0);
    await key.fill('unsaved-test-value');
    await cancel.click();
    await expect(key).toHaveCount(0);
    await expect(connect).toBeFocused();
    await connect.click();
    await expect(key).toHaveValue('');
    await cancel.click();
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
    name: 'Track opens and clicks',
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
  await page.route('**/api/w/default/studio/team/role-history', (route) =>
    route.fulfill({ status: 404, json: { error: 'Unknown API route.' } }),
  );
  await page.goto('/studio/w/default/settings/team');
  await expect(
    page
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link'),
  ).toHaveText(['Publication', 'Sending', 'Integrations', 'Team', 'Account']);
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
  await expect(
    team.getByRole('link', { name: 'View role history' }),
  ).toHaveCount(0);
  await expect(page.getByText('Unknown API route.')).toHaveCount(0);
});

test('promotes an active teammate from Team and shows the role history', async ({
  page,
}) => {
  const ownerEmail = 'owner@example.test';
  const editorEmail = 'alex@example.test';
  const members = [
    { email: ownerEmail, role: 'owner', status: 'active' },
    { email: editorEmail, role: 'editor', status: 'active' },
  ];
  await page.route('**/api/w/default/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), operator: members[0] },
    });
  });
  await page.route('**/api/w/default/studio/team', (route) =>
    route.fulfill({ json: members }),
  );
  await page.route('**/api/w/default/studio/team/*', (route) => {
    if (route.request().method() === 'PATCH') {
      expect(decodeURIComponent(new URL(route.request().url()).pathname)).toBe(
        '/api/w/default/studio/team/' + editorEmail,
      );
      expect(route.request().postDataJSON()).toEqual({ role: 'owner' });
      members[1].role = 'owner';
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({
      json:
        members[1].role === 'owner'
          ? [
              {
                id: 'example-change',
                actorEmail: ownerEmail,
                memberEmail: editorEmail,
                previousRole: 'editor',
                nextRole: 'owner',
                changedAt: '2026-11-30T12:00:00.000Z',
              },
            ]
          : [],
    });
  });
  await page.goto('/studio/w/default/settings/team');
  const section = page.getByRole('region', { name: 'Members' });
  const owner = section.getByRole('listitem').filter({ hasText: ownerEmail });
  const editor = section.getByRole('listitem').filter({ hasText: editorEmail });
  await expect(owner.getByText('Owner', { exact: true })).toBeVisible();
  await expect(owner.getByRole('button')).toHaveCount(0);
  const historyLink = section.getByRole('link', { name: 'View role history' });
  await expect(historyLink).toHaveCount(0);
  await editor.getByRole('button', { name: 'Make owner' }).click();
  const promotion = page.getByRole('dialog', {
    name: 'Make this teammate an owner?',
  });
  await expect(
    promotion.getByText(/manage teammates and provider connections/),
  ).toBeVisible();
  await promotion.getByRole('button', { name: 'Make owner' }).click();
  await expect(editor.getByText('Owner', { exact: true })).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Step down' })).toBeVisible();
  await historyLink.click();
  const history = page.getByRole('dialog', { name: 'Role history' });
  await expect(
    history.getByText(/changed alex@example.test from Editor to Owner/),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(history).toHaveCount(0);
  await expect(historyLink).toBeFocused();
  await page.reload();
  await expect(historyLink).toBeVisible();
});
