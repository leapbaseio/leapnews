import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Member } from '../../shared/model';
import {
  closeModal,
  createAudience,
  modal,
  openSection,
  origin,
  readApi,
  runId,
  widgetHost,
} from './support';

test('maps two CSV files, retains consent evidence, exports and imports a CRM contact', async ({
  page,
  request,
}) => {
  await page.goto('/studio');
  const id = await createAudience(page, 'Import worktable ' + runId);
  const addr = 'kai-' + runId + '@example.test';
  const needsProof = 'pending-' + runId + '@example.test';
  const withdrawn = 'withdrawn-' + runId + '@example.test';
  const evidence = 'Reader signed "yes";\ncard scanned in April.';
  const membersPath = '/api/audiences/' + id + '/members';
  await expect(
    page.getByRole('heading', { name: 'No members in this audience' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Import CSV', exact: true }).click();
  const csv = modal(page, 'Import CSV files');
  await csv.getByLabel('CSV files', { exact: true }).setInputFiles([
    {
      name: 'paper-cards.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        '\uFEFFMailbox;Given;Setting;Notes\r\n' +
          addr +
          ';"+Kai";yes;"Reader signed ""yes"";\ncard scanned in April."\r\n' +
          needsProof +
          ';Casey;yes;\r\n' +
          'wrong-address;Invalid;yes;\r\n',
      ),
    },
    {
      name: 'past-withdrawals.tsv',
      mimeType: 'text/tab-separated-values',
      buffer: Buffer.from(
        'email\tfirst_name\tstatus\n' + withdrawn + '\tJordan\tunsubscribed\n',
      ),
    },
  ]);
  const file = csv.getByLabel('File to review');
  await expect(file.locator('option')).toHaveCount(2);
  await expect(
    csv.getByRole('button', { name: 'Import this file' }),
  ).toBeDisabled();
  await csv.getByLabel('Email column', { exact: true }).selectOption('Mailbox');
  await csv
    .getByLabel('First name column', { exact: true })
    .selectOption('Given');
  await csv
    .getByLabel('Status column', { exact: true })
    .selectOption('Setting');
  await csv
    .getByLabel('Consent evidence column', { exact: true })
    .selectOption('Notes');
  await csv.getByText('Map status values').click();
  await csv.getByLabel('When status is “yes”').selectOption('subscribed');
  await csv.getByRole('button', { name: 'Preview mapped rows' }).click();
  await expect(csv.getByText('Preview updated.')).toBeVisible();
  await csv.getByText('Preview row notes (2)', { exact: true }).click();
  await expect(csv.getByText(/Missing or invalid email address/)).toBeVisible();
  await expect(
    csv.getByText(/Imported as pending because consent evidence/),
  ).toBeVisible();
  await csv.getByRole('button', { name: 'Import remaining files' }).click();
  await expect(
    csv.getByText('Import complete. Review the results for each file.'),
  ).toBeVisible();
  await expect(
    csv.getByRole('heading', { name: 'Import outcome' }),
  ).toBeVisible();
  await expect(file.locator('option:checked')).toHaveText(
    'paper-cards.csv · 3/3 imported',
  );
  await file.selectOption({ label: 'past-withdrawals.tsv · 1/1 imported' });
  await expect(
    csv.getByRole('heading', { name: 'Import outcome' }),
  ).toBeVisible();
  await csv.getByRole('button', { name: 'Done', exact: true }).click();

  const row = (email: string) =>
    page
      .getByRole('row')
      .filter({ has: page.getByRole('button', { name: email, exact: true }) });
  await expect(row(addr)).toContainText('Confirmed');
  await expect(row(needsProof)).toContainText('Pending');
  await expect(row(withdrawn)).toContainText('Unsubscribed');
  await row(addr).getByRole('button', { name: addr, exact: true }).click();
  const member = modal(page, addr);
  await expect(
    member.getByText('Reader signed "yes"; card scanned in April.'),
  ).toBeVisible();
  await closeModal(member);

  const downloaded = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export CSV' }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const exported = await readFile((await download.path())!, 'utf8');
  expect(exported).toContain('consent_evidence');
  expect(exported).toContain('withdrawn_at');
  expect(exported).toContain('Reader signed ""yes"";\ncard scanned in April.');
  expect(exported).toContain("'+Kai");
  expect(exported).toContain(withdrawn);
  expect(exported).not.toContain('mira@example.test');

  const current = page.url();
  await openSection(page, 'Settings');
  await page.getByRole('button', { name: 'Integrations', exact: true }).click();
  await page.getByLabel('Connect the synthetic CRM directory').check();
  await page.getByRole('button', { name: 'Save integrations' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(current);
  await page.getByRole('button', { name: 'Import from CRM' }).click();
  const crm = modal(page, 'Import from the simulated CRM');
  await crm
    .getByRole('searchbox', { name: 'Search CRM contacts' })
    .fill('arden@example.test');
  await crm.getByRole('checkbox', { name: /arden@example.test/ }).check();
  await expect(
    crm.getByRole('button', { name: 'Import selected contacts' }),
  ).toBeDisabled();
  await crm
    .getByRole('searchbox', { name: 'Search CRM contacts' })
    .fill('withdrawn@example.test');
  await crm.getByRole('checkbox', { name: /withdrawn@example.test/ }).check();
  await crm
    .getByLabel('Consent evidence', { exact: true })
    .fill('Digitized an opt-in card from the print show.');
  await crm.getByRole('button', { name: 'Import selected contacts' }).click();
  await expect(crm.getByText('CRM import finished.')).toBeVisible();
  await expect(
    crm.getByText(/The CRM marks this contact withdrawn or ineligible/),
  ).toBeVisible();
  await closeModal(crm);
  await expect(row('arden@example.test')).toContainText('Confirmed');
  await expect(row('arden@example.test')).toContainText('crm');

  const stored = await readApi<Member[]>(request, membersPath);
  expect(stored.find((record) => record.email === addr)).toMatchObject({
    status: 'subscribed',
    evidence,
  });
  expect(stored.find((record) => record.email === withdrawn)?.status).toBe(
    'unsubscribed',
  );
  expect(
    stored.find((record) => record.email === 'arden@example.test')?.evidence,
  ).toBe('Digitized an opt-in card from the print show.');
});

test('browses and filters members past the first 200 results', async ({
  page,
  request,
}) => {
  await page.goto('/studio');
  const id = await createAudience(page, 'Paged audience ' + runId);
  const rows = Array.from(
    { length: 205 },
    (_, index) =>
      `member-${String(index + 1).padStart(3, '0')}@example.test,${index >= 200 ? 'unsubscribed' : 'pending'}`,
  );
  const seeded = await request.post('/api/audiences/' + id + '/import', {
    data: { csv: 'email,status\n' + rows.join('\n') },
  });
  expect(seeded.ok()).toBeTruthy();
  await page.reload();

  const next = page.getByRole('button', { name: 'Next', exact: true });
  await expect(page.getByText('Page 1 of 11', { exact: true })).toBeVisible();
  for (let current = 2; current <= 11; current++) {
    await next.click();
    await expect(
      page.getByText('Page ' + current + ' of 11', { exact: true }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole('button', { name: 'member-205@example.test', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'member-001@example.test', exact: true }),
  ).toHaveCount(0);
  await expect(next).toBeDisabled();
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'member-181@example.test', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Filter member status' })
    .selectOption('unsubscribed');
  await expect(
    page.getByRole('button', { name: 'member-201@example.test', exact: true }),
  ).toBeVisible();
  await expect(next).toHaveCount(0);
});

test('mounts the signup widget in a legacy host and keeps that audience when the embedded form retries', async ({
  page,
  request,
}) => {
  await page.goto('/studio');
  const id = await createAudience(page, 'Legacy widget ' + runId);
  const host = await widgetHost(
    `<script src="${origin}/widget.js"></script><section data-newsletter-subscribe data-audience-id="${id}"></section>`,
  );
  try {
    await page.goto(host.url);
    await expect(
      page.locator('[data-newsletter-subscribe] iframe'),
    ).toHaveCount(1);
    const frame = page.frameLocator('[data-newsletter-subscribe] iframe');
    const form = frame.locator('form');
    await expect(form.locator('input[name="audienceId"]')).toHaveValue(id);
    await form.evaluate((element) => {
      const form = element as HTMLFormElement;
      (form.elements.namedItem('email') as HTMLInputElement).value = 'invalid';
      form.submit();
    });
    await expect(
      frame.getByRole('heading', { name: 'Check your signup' }),
    ).toBeVisible();
    await frame.getByRole('link', { name: 'Try again' }).click();
    await expect(frame.locator('input[name="audienceId"]')).toHaveValue(id);
    const email = 'legacy-widget-' + runId + '@example.test';
    await frame.getByLabel('Email address').fill(email);
    await frame.getByLabel('First name').fill('Ida');
    await frame.getByRole('button', { name: 'Subscribe' }).click();
    await expect(
      frame.getByRole('heading', { name: 'Check your inbox' }),
    ).toBeVisible();
    expect(
      await readApi<Member[]>(request, '/api/audiences/' + id + '/members'),
    ).toEqual([
      expect.objectContaining({ email, firstName: 'Ida', status: 'pending' }),
    ]);
  } finally {
    await host.close();
  }
});

test('previews and imports a CSV larger than 5,000 rows and two million characters', async ({
  page,
  request,
}) => {
  await page.goto('/studio');
  const id = await createAudience(page, 'Large CSV ' + runId);
  await page.getByRole('button', { name: 'Import CSV', exact: true }).click();
  const dialog = modal(page, 'Import CSV files');
  const rows = Array.from(
    { length: 5001 },
    (_, index) => `csv-large-${index}@example.test,pending,${'x'.repeat(400)}`,
  );
  await dialog.getByLabel('CSV files', { exact: true }).setInputFiles({
    name: 'large-audience.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('email,status,padding\n' + rows.join('\n')),
  });
  await expect(dialog.getByLabel('Email column', { exact: true })).toHaveValue(
    'email',
  );
  await dialog.getByRole('button', { name: 'Preview mapped rows' }).click();
  await expect(dialog.getByText('Preview updated.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Import this file' }).click();
  await expect(
    dialog.getByText('Import complete. Review the results for each file.'),
  ).toBeVisible({ timeout: 30_000 });
  const last = await readApi<Member[]>(
    request,
    '/api/audiences/' + id + '/members?q=csv-large-5000',
  );
  expect(last.map((member) => member.email)).toEqual([
    'csv-large-5000@example.test',
  ]);
});
