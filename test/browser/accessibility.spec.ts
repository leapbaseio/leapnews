import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { modal, navigation, openSection } from './support';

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
  await expect(page.getByRole('button', { name: 'Menu' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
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
  await expect(
    newIssue.getByLabel('Starting layout').locator('option'),
  ).toHaveCount(8);
  await audit(page, 'open New campaign dialog');
  await expect(
    newIssue.getByRole('button', { name: 'Close dialog' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(newIssue.getByLabel('Starting layout')).toBeFocused();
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

  const menu = page.getByRole('button', { name: 'Menu' });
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
