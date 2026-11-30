// Run against two local instances seeded with the same Demo · Welcome series.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const [referenceUrl, studioUrl] = process.argv.slice(2);
if (!referenceUrl || !studioUrl) {
  throw new Error('Pass the OpenNewsletter and LeapNews automation list URLs.');
}
const sample = 'Demo · Welcome series';

async function observe(page, url) {
  await page.goto(url);
  const row = page.getByText(sample, { exact: true });
  await row.waitFor();
  const welcome = page.getByRole('button', {
    name: /Continue to (OpenNewsletter|studio)/,
  });
  if (await welcome.isVisible()) await welcome.click();
  const rows = page
    .getByRole('list')
    .filter({ has: row })
    .getByRole('listitem');
  const summaries = (await rows.allInnerTexts())
    .map((text) => text.replace(/\s+/g, ' ').trim())
    .sort();
  await expect(page.getByText('Enrolled', { exact: true })).toHaveCount(0);
  await page
    .getByRole('button', { name: 'New automation', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  const choice = (name) => dialog.getByRole('radio', { name });
  await expect(choice(/Welcome series/)).toBeChecked();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await expect(dialog.getByText('Who enters', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Wait 4 days', { exact: true })).toBeVisible();
  await dialog.getByText('Build your own', { exact: true }).click();
  await expect(choice(/Build your own/)).toBeChecked();
  await expect(dialog.getByText('Wait 4 days', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await row.click();

  const sequence = [
    'Welcome to the newsletter',
    'Day 0, when they subscribe',
    'Wait 3 days',
    'Start with these reader favorites',
    'Day 3',
    'Wait 4 days',
    'What would you like to read next?',
    'Day 7',
    'End',
  ];
  let previous = -1;
  for (const label of sequence) {
    const element = page.getByText(label, { exact: true });
    await expect(element).toBeVisible();
    const bounds = await element.boundingBox();
    assert(
      bounds && bounds.y > previous,
      label + ' is out of sequence at ' + url,
    );
    previous = bounds.y;
  }
  await expect(page.getByText(/0 waiting.*0 sent/)).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  for (const label of [
    'Flow settings',
    'Enrollment activity',
    'Refresh flow',
    'Archive',
  ]) {
    await expect(page.getByText(label, { exact: true })).toHaveCount(0);
  }
  const editorLinks = page.getByRole('link', {
    name: 'Edit email',
    exact: true,
  });
  const editorButtons = page.getByRole('button', {
    name: 'Edit email',
    exact: true,
  });
  const actions = {
    summaries,
    editEmail: await editorLinks.or(editorButtons).count(),
    turnOnEnabled: await page
      .getByRole('button', { name: 'Turn on', exact: true })
      .isEnabled(),
    insert: await page
      .getByRole('button', { name: 'Add a step here', exact: true })
      .count(),
    stepOptions: await page
      .getByRole('button', { name: 'Step options', exact: true })
      .count(),
  };
  await page
    .getByRole('button', { name: 'Add a step here', exact: true })
    .first()
    .click();
  await expect(
    page.getByRole('menuitem', { name: 'Email', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: 'Wait', exact: true }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  return actions;
}

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH
    ? { executablePath: process.env.CHROMIUM_PATH }
    : {},
);
try {
  for (const viewport of [
    { width: 1440, height: 960 },
    { width: 390, height: 844 },
  ]) {
    const referencePage = await browser.newPage({ viewport });
    const studioPage = await browser.newPage({ viewport });
    const [reference, studio] = await Promise.all([
      observe(referencePage, referenceUrl),
      observe(studioPage, studioUrl),
    ]);
    assert.deepEqual(
      studio,
      reference,
      'Automation controls differ at ' + viewport.width + 'px',
    );
    console.log(
      'Matched list navigation, creation choices, sequence order and editor controls at ' +
        viewport.width +
        'px.',
    );
    await Promise.all([referencePage.close(), studioPage.close()]);
  }
} finally {
  await browser.close();
}
