import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { selectControl, modal, navigation, openSection } from './support';

async function audit(page: Page, label: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(axe.source);
  const results = await page.evaluate(async () => {
    const result = await (
      window as typeof window & { axe: typeof axe }
    ).axe.run({
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    return result.violations.map((item) => ({
      rule: item.id,
      severity: item.impact,
      elements: item.nodes.map((node) => ({
        target: node.target,
        summary: node.failureSummary,
      })),
    }));
  });
  expect(results, label).toEqual([]);
}

async function noPageOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
}

async function expectAlignedHeader(page: Page) {
  const [brand, sidebar, toggle] = await Promise.all(
    ['.sidebar .studio-wordmark', '.sidebar', '.sidebar-toggle'].map(
      (selector) => page.locator(selector).boundingBox(),
    ),
  );
  if (!brand || !sidebar || !toggle) throw new Error('Studio header is hidden');
  expect(
    Math.abs(brand.y + brand.height / 2 - (toggle.y + toggle.height / 2)),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(brand.x + brand.width / 2 - (sidebar.x + sidebar.width / 2)),
  ).toBeLessThanOrEqual(1);
}

test('keeps sidebar and appearance preferences and edits the signed-in profile', async ({
  page,
}, testInfo) => {
  const operator = { email: 'editor@example.test', role: 'editor', name: '' };
  await page.route('**/api/studio/workspaces', async (route) => {
    const response = await route.fetch();
    const memberships = await response.json();
    await route.fulfill({
      response,
      json: memberships.map((membership: { id: string }) => ({
        ...membership,
        role: operator.role,
      })),
    });
  });
  await page.route('**/api/w/default/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), operator },
    });
  });
  await page.route('**/api/studio/profile', async (route) => {
    expect(route.request().method()).toBe('PATCH');
    operator.name = route.request().postDataJSON().name;
    await route.fulfill({ json: operator });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/studio/w/default/overview');
  await page.getByRole('button', { name: /account menu/i }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await expectAlignedHeader(page);
  await expect(page.locator('.topbar')).not.toContainText(/local simulation/i);
  const brandCenters = await page
    .locator('.sidebar .studio-wordmark')
    .evaluate((brand) => {
      const measure = document.createElement('canvas').getContext('2d')!;
      const centerOfLettering = (part: Element) => {
        const style = getComputedStyle(part);
        measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const metrics = measure.measureText(part.textContent!);
        const text = document.createRange();
        text.selectNodeContents(part);
        const baseline =
          text.getBoundingClientRect().top + metrics.fontBoundingBoxAscent;
        return (
          baseline +
          (metrics.actualBoundingBoxDescent - metrics.actualBoundingBoxAscent) /
            2
        );
      };
      const divider = brand
        .querySelector('.studio-wordmark-divider')!
        .getBoundingClientRect();
      const mark = brand.querySelector('img')!.getBoundingClientRect();
      return [
        mark.top + mark.height / 2,
        centerOfLettering(brand.querySelector('.studio-wordmark-name')!),
        divider.top + divider.height / 2,
        centerOfLettering(brand.querySelector('.studio-wordmark-product')!),
      ];
    });
  expect(Math.max(...brandCenters) - Math.min(...brandCenters)).toBeLessThan(
    1.5,
  );
  const header = await page.locator('.topbar').boundingBox();
  await page.screenshot({
    path: testInfo.outputPath('studio-header.png'),
    clip: { x: 0, y: 0, width: 1280, height: Math.ceil(header!.height) },
  });
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
  await collapse.click();
  await expect(page.locator('.sidebar')).toHaveCSS('width', '62px');
  await expectAlignedHeader(page);
  await navigation(page).getByRole('link', { name: 'Templates' }).click();
  await expect(
    page.getByRole('heading', { name: 'Templates', exact: true }),
  ).toBeVisible();

  const account = page.getByRole('button', { name: /account menu/i });
  await account.click();
  const appearance = page.getByRole('group', { name: 'Appearance' });
  await expect(appearance.getByRole('button', { name: 'Dark' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.locator('.account-menu').getByRole('button')).toHaveCount(
    3,
  );
  const menuProfile = page
    .locator('.account-menu')
    .getByRole('link', { name: 'Profile', exact: true });
  await expect(menuProfile).toHaveAttribute(
    'href',
    '/studio/w/default/settings/profile',
  );
  await expect(page.locator('.account-menu')).not.toContainText('@');
  await audit(page, 'dark account dropdown');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(
    page.getByRole('button', { name: 'Light', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(account).toBeFocused();
  await expect(account).toHaveAttribute('aria-expanded', 'false');
  await audit(page, 'light Templates with the sidebar collapsed');

  await page.evaluate(() => window.scrollTo(0, 240));
  const scrollPosition = await page.evaluate(() => window.scrollY);
  expect(scrollPosition).toBeGreaterThan(150);
  for (const choice of ['Dark', 'Light']) {
    await account.click();
    await appearance.getByRole('button', { name: choice }).click();
    await page.keyboard.press('Escape');
    await expect(account).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollPosition);
  }
  await page.evaluate(() => window.scrollTo(0, 0));

  await account.click();
  await expect(appearance.getByRole('button', { name: 'Light' })).toBeFocused();
  await page.locator('.account-menu').screenshot({
    path: testInfo.outputPath('light-account-menu.png'),
  });
  await page.getByRole('heading', { name: 'Templates', exact: true }).click();
  await expect(account).toHaveAttribute('aria-expanded', 'false');
  await account.click();
  await menuProfile.press('Enter');
  const profileLink = page.getByRole('link', { name: 'Account', exact: true });
  await expect(page).toHaveURL(/\/studio\/w\/default\/settings\/profile$/);
  await expect(account).toHaveAttribute('aria-expanded', 'false');
  await expect(profileLink).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const profileCard = page.getByRole('region', { name: 'Your profile' });
  const profile = profileCard.getByRole('form', { name: 'Account settings' });
  const signIn = profileCard.locator('dl').filter({ hasText: 'Sign-in email' });
  await expect(
    signIn.getByText('Sign-in email', { exact: true }),
  ).toBeVisible();
  await expect(signIn.getByText(operator.email, { exact: true })).toBeVisible();
  await expect(signIn.locator('input')).toHaveCount(0);
  const myWorkspaces = profileCard.getByRole('region', {
    name: 'My workspaces',
  });
  await expect(myWorkspaces.getByText('Current')).toBeVisible();
  await expect(myWorkspaces.getByRole('link')).toHaveCount(0);
  const submit = profile.getByRole('button', { name: 'Save changes' });
  await expect(submit).toBeDisabled();
  expect(
    await profile.evaluate((form) =>
      form.lastElementChild?.lastElementChild?.classList.contains(
        'settings-footer',
      ),
    ),
  ).toBe(true);
  const profileAppearance = profile.getByRole('group', { name: 'Appearance' });
  await profileAppearance.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await account.click();
  await expect(
    page.locator('.account-menu').getByRole('button', { name: 'Dark' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await profileAppearance.getByRole('button', { name: 'Light' }).click();
  await expect(submit).toBeDisabled();
  await profile
    .getByRole('textbox', { name: 'Display name' })
    .fill('Preview Editor');
  const passkeys = profileCard.getByRole('region', { name: 'Passkeys' });
  const addBackup = passkeys.getByRole('button', {
    name: 'Add backup passkey',
  });
  await addBackup.click();
  const dialog = page.getByRole('dialog', { name: 'Add backup passkey' });
  await expect(
    dialog.getByRole('textbox', { name: 'Passkey name' }),
  ).toBeFocused();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(addBackup).toBeFocused();
  await expect(
    profile.getByRole('textbox', { name: 'Display name' }),
  ).toHaveValue('Preview Editor');
  await submit.click();
  await expect(profile.getByText('Changes saved.')).toBeVisible();
  await expect(submit).toBeDisabled();
  await expect(account).toContainText('Preview Editor');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(
    profile.getByRole('textbox', { name: 'Display name' }),
  ).toHaveValue('Preview Editor');
  await expect(account).toContainText('Preview Editor');
  await audit(page, 'light profile settings');
  await page.goBack();
  await expect(
    page.getByRole('heading', { name: 'Templates', exact: true }),
  ).toBeVisible();
  await page.goForward();
  await expect(profile).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await noPageOverflow(page);
  await account.click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
  const expand = page.getByRole('button', { name: 'Expand sidebar' });
  await expand.click();
  await expect(page.locator('.sidebar')).toHaveCSS('width', '198px');
  await account.click();
  const card = await profile.boundingBox();
  await page.screenshot({
    path: testInfo.outputPath('settings-profile.png'),
    clip: {
      x: 0,
      y: 0,
      width: 1280,
      height: Math.ceil(card!.y + card!.height + 20),
    },
  });
});

test('uses the profile photo action to preview, save, and remove an image', async ({
  page,
}) => {
  const operator: { email: string; role: string; photo?: string } = {
    email: 'owner@example.test',
    role: 'owner',
  };
  const savedPhoto = '/api/studio/photo?v=sample';
  await page.route('**/api/w/default/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), operator },
    });
  });
  await page.route('**/api/studio/profile', (route) => {
    const fields = route.request().postData() ?? '';
    expect(route.request().headers()['content-type']).toContain(
      'multipart/form-data',
    );
    if (fields.includes('name="removePhoto"')) {
      delete operator.photo;
    } else {
      expect(fields).toContain('name="photo"; filename="print-table.jpg"');
      operator.photo = savedPhoto;
    }
    return route.fulfill({ json: operator });
  });
  await page.route('**/api/studio/photo?*', (route) =>
    route.fulfill({
      path: 'public/images/print-table.jpg',
      contentType: 'image/jpeg',
    }),
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/studio/w/default/settings/profile');
  const profile = page.getByRole('form', { name: 'Account settings' });
  const photo = profile.getByRole('group', { name: 'Profile photo' });
  const choosePhoto = photo.getByRole('button', { name: 'Upload photo' });
  const preview = photo.locator('.account-avatar img');
  const save = profile.getByRole('button', { name: 'Save changes' });
  await expect(choosePhoto).toBeVisible();
  await expect(photo.locator('input[type=file]')).toBeHidden();
  for (const discard of [true, false]) {
    const chooser = page.waitForEvent('filechooser');
    await choosePhoto.press('Enter');
    await (await chooser).setFiles('public/images/print-table.jpg');
    await expect(preview).toHaveAttribute('src', /^blob:/);
    await expect
      .poll(() =>
        preview.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(0);
    await expect(photo.getByText('print-table.jpg')).toBeVisible();
    if (discard)
      await profile.getByRole('button', { name: 'Discard changes' }).click();
  }
  await noPageOverflow(page);
  await save.click();
  await expect(preview).toHaveAttribute('src', savedPhoto);
  await expect(page.locator('.account-trigger img')).toHaveAttribute(
    'src',
    savedPhoto,
  );
  await page.reload();
  await expect(
    photo.getByRole('button', { name: 'Change photo' }),
  ).toBeVisible();
  await photo.getByRole('button', { name: 'Remove photo' }).click();
  await save.click();
  await expect(save).toBeDisabled();
  await expect(choosePhoto).toBeVisible();
  await expect(preview).toHaveCount(0);
});

test('keeps the page title and content aligned between short and scrolling views', async ({
  page,
}) => {
  await page.goto('/studio/w/default/overview');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1920, 1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const positions = [];
    for (const [view, ready] of [
      ['Overview', 'Recent campaigns'],
      ['Templates', 'Letterpress'],
      ['Settings', 'Publication details'],
    ]) {
      await openSection(page, view);
      await expect(
        page.getByRole('heading', { name: ready, exact: true }),
      ).toBeVisible();
      await expect(page.locator('html')).toHaveCSS('scrollbar-gutter', 'auto');
      const rightGap = await page
        .locator('.topbar')
        .evaluate(
          (header) =>
            document.documentElement.clientWidth -
            header.getBoundingClientRect().right,
        );
      expect(Math.abs(rightGap)).toBeLessThan(1);
      const heading = page.getByRole('heading', { name: view, level: 1 });
      positions.push(
        await heading.evaluate((title) => {
          const { x, y } = title.getBoundingClientRect();
          const content = title.closest('.page-heading')!.nextElementSibling!;
          const { top, right } = content.getBoundingClientRect();
          const accountRight = document
            .querySelector('.topbar-actions')!
            .getBoundingClientRect().right;
          return { x, y, top, right, accountRight };
        }),
      );
    }
    expect(positions[1], `Templates at ${width}px`).toEqual(positions[0]);
    expect(positions[2], `Settings at ${width}px`).toEqual(positions[0]);
  }
});

for (const theme of ['dark', 'light'] as const) {
  test(`uses themed menus and keyboard switches in ${theme} mode`, async ({
    page,
  }) => {
    await page.addInitScript(
      (value) => localStorage.setItem('leapnews.theme', value),
      theme,
    );
    await page.goto('/studio/w/default/settings/sending');
    const audience = selectControl(page, 'Default broadcast audience');
    await audience.press('Enter');
    const list = page.getByRole('listbox');
    await expect(list.getByRole('option', { selected: true })).toBeVisible();
    await expect(page.locator('.choice-menu')).toHaveCSS(
      'background-color',
      theme === 'dark' ? 'rgb(32, 32, 32)' : 'rgb(255, 255, 255)',
    );
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(audience).toHaveText('First available audience');
    await expect(audience).toBeFocused();
    await page.getByRole('link', { name: 'Integrations' }).click();
    await page.getByRole('button', { name: 'Manage Resend' }).click();
    const tracking = page.getByRole('switch', {
      name: 'Track opens and clicks',
    });
    await expect(tracking).toHaveCSS('appearance', 'none');
    const wasChecked = await tracking.isChecked();
    await tracking.press('Space');
    await expect(tracking).toBeChecked({ checked: !wasChecked });
  });

  test(`keeps ${theme} glass navigation visible when scrolling and respects display preferences`, async ({
    page,
  }) => {
    await page.addInitScript(
      (value) => localStorage.setItem('leapnews.theme', value),
      theme,
    );
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/studio/w/default/templates');
    await expect(
      page.getByRole('heading', { name: 'Letterpress' }),
    ).toBeVisible();
    await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
    const sidebar = page.locator('.sidebar');
    const header = page.locator('.topbar');
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 720 });
      await expect(sidebar).toHaveCSS(
        'backdrop-filter',
        'grayscale(1) blur(16px)',
      );
      await expect(header).toHaveCSS(
        'backdrop-filter',
        'grayscale(1) blur(16px)',
      );
      await page.evaluate(() => window.scrollTo(0, 260));
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(150);
      await expect.poll(async () => (await header.boundingBox())?.y).toBe(0);
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    const session = await page.context().newCDPSession(page);
    for (const feature of [
      { name: 'prefers-reduced-transparency', value: 'reduce' },
      { name: 'forced-colors', value: 'active' },
    ]) {
      await session.send('Emulation.setEmulatedMedia', { features: [feature] });
      await expect(header).toHaveCSS('backdrop-filter', 'none');
      await expect(sidebar).toHaveCSS('backdrop-filter', 'none');
    }
    await session.detach();
  });
}

test('keeps studio navigation and native dialogs accessible by keyboard at 390 pixels', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/studio');
  const heading = page.getByRole('heading', { name: 'Campaigns', exact: true });
  await expect(heading).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'The printmaker’s table', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Menu', exact: true }),
  ).toHaveAttribute('aria-expanded', 'false');
  await noPageOverflow(page);

  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('Tab');
  const opener = page.getByRole('button', { name: 'New campaign' });
  await expect(opener).toBeFocused();
  await page.keyboard.press('Enter');
  const newIssue = modal(page, 'New campaign');
  await expect(newIssue).toBeVisible();
  await audit(page, 'open New campaign dialog');
  await expect(
    newIssue.getByRole('button', { name: 'Close dialog' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  const layout = selectControl(newIssue, 'Starting layout');
  await expect(layout).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(newIssue.getByRole('option')).toHaveCount(8);
  await page.keyboard.press('End');
  await page.keyboard.press('Escape');
  await expect(layout).toBeFocused();
  await expect(layout).toHaveText('Blank issue');
  await page.keyboard.press('Tab');
  await expect(newIssue.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    newIssue.getByRole('button', { name: 'Create campaign' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  expect(
    await newIssue.evaluate(
      (element) =>
        element.contains(document.activeElement) ||
        document.activeElement === document.body,
    ),
  ).toBe(true);
  if (
    !(await newIssue.evaluate((element) =>
      element.contains(document.activeElement),
    ))
  )
    await page.keyboard.press('Tab');
  await expect(
    newIssue.getByRole('button', { name: 'Close dialog' }),
  ).toBeFocused();
  const dialogScreenshot = testInfo.outputPath('mobile-dialog.png');
  await page.screenshot({ path: dialogScreenshot });
  await testInfo.attach('mobile dialog', {
    path: dialogScreenshot,
    contentType: 'image/png',
  });
  await page.keyboard.press('Escape');
  await expect(newIssue).toBeHidden();
  await expect(opener).toBeFocused();
  await audit(page, 'home after closing the dialog');
  const homeScreenshot = testInfo.outputPath('mobile-campaigns.png');
  await page.screenshot({ path: homeScreenshot, fullPage: true });
  await testInfo.attach('mobile campaigns', {
    path: homeScreenshot,
    contentType: 'image/png',
  });

  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(navigation(page).getByRole('link')).toHaveText([
    'Overview',
    'Campaigns',
    'Templates',
    'Audience',
    'Automations',
    'Settings',
  ]);
  await openSection(page, 'Audience');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(
    page.getByRole('button', { name: 'mira@example.test', exact: true }),
  ).toBeVisible();
  await noPageOverflow(page);
  await audit(page, 'audience member list');
  const add = page.getByRole('button', { name: 'Add member', exact: true });
  await add.focus();
  await page.keyboard.press('Enter');
  const addMember = modal(page, 'Add a pending member');
  await expect(addMember.getByLabel('Email', { exact: true })).toBeEditable();
  await audit(page, 'add member form');
  await page.keyboard.press('Escape');
  await expect(addMember).toBeHidden();
  await expect(add).toBeFocused();

  await page.goto('/signup');
  await expect(
    page.getByRole('heading', { name: 'Join the mailing list' }),
  ).toBeVisible();
  await noPageOverflow(page);
  await audit(page, 'public signup form');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('textbox', { name: 'Email address' }),
  ).toBeFocused();
});
