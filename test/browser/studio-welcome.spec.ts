import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test('shows the studio welcome once and remembers the sidebar dismissal separately', async ({
  page,
}) => {
  await page.goto('/studio/w/default/overview');
  const welcome = page.getByRole('dialog', { name: 'Welcome to LeapNews' });
  await expect(welcome).toBeVisible();
  await expect(
    welcome.getByRole('link', { name: 'Visit Leapbase' }),
  ).toHaveAttribute('href', 'https://leapbase.io/');
  await welcome.getByRole('button', { name: 'Continue to studio' }).click();
  await expect(welcome).toHaveCount(0);
  await expect(page.getByRole('main')).toBeFocused();

  const promo = page.getByRole('complementary', { name: 'Built by Leapbase' });
  await expect(promo).toBeInViewport();
  await expect(
    promo.getByRole('link', { name: 'Visit Leapbase' }),
  ).toHaveAttribute('href', 'https://leapbase.io/');
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(promo).toBeHidden();
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(promo).toBeVisible();
  await page.reload();
  await expect(promo).toBeVisible();
  await expect(welcome).toHaveCount(0);
  await promo.getByRole('button', { name: 'Dismiss Leapbase card' }).click();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Overview', exact: true }),
  ).toBeVisible();
  await expect(promo).toHaveCount(0);
});

test('shows the welcome across studio routes until keyboard dismissal', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 570 });
  const welcome = page.getByRole('dialog', { name: 'Welcome to LeapNews' });
  for (const path of [
    'settings',
    'audience',
    'templates',
    'automations',
    'mail',
    'mail/issue-shelf/report',
    'mail/issue-shelf',
  ]) {
    await page.goto('/studio/w/default/' + path);
    await expect(welcome, path).toBeVisible();
  }
  await expect(
    welcome.getByRole('button', { name: 'Close dialog' }),
  ).toBeInViewport();
  await expect(
    welcome.getByRole('button', { name: 'Continue to studio' }),
  ).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(welcome).toHaveCount(0);
  await expect(page.getByRole('main')).toBeFocused();

  await page.goto('/studio/w/default/settings');
  await expect(
    page.getByRole('heading', { name: 'Settings', exact: true }),
  ).toBeVisible();
  await expect(welcome).toHaveCount(0);
});
