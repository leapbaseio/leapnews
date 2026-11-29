import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Member } from '../../shared/model';
import { closeModal, createAudience, modal, openSection, readApi, runId } from './support';

test('maps two CSV files, retains consent evidence, exports and imports a CRM contact', async ({ page, request }) => {
  await page.goto('/studio');
  const id = await createAudience(page, 'Import worktable ' + runId);
  const addr = 'kai-' + runId + '@example.test';
  const needsProof = 'pending-' + runId + '@example.test';
  const withdrawn = 'withdrawn-' + runId + '@example.test';
  const evidence = 'Reader signed "yes";\ncard scanned in April.';
  const membersPath = '/api/audiences/' + id + '/members';
  await expect(page.getByRole('heading', { name: 'No members in this audience' })).toBeVisible();
  await page.getByRole('button', { name: 'Import CSV', exact: true }).click();
  const csv = modal(page, 'Import CSV files');
  await csv.getByLabel('CSV files', { exact: true }).setInputFiles([
    {
      name: 'paper-cards.csv', mimeType: 'text/csv',
      buffer: Buffer.from('\uFEFFMailbox;Given;Setting;Notes\r\n' +
        addr + ';"+Kai";yes;"Reader signed ""yes"";\ncard scanned in April."\r\n' +
        needsProof + ';Casey;yes;\r\n' +
        'wrong-address;Invalid;yes;\r\n'),
    },
    {
      name: 'past-withdrawals.tsv', mimeType: 'text/tab-separated-values',
      buffer: Buffer.from('email\tfirst_name\tstatus\n' + withdrawn + '\tJordan\tunsubscribed\n'),
    },
  ]);
  const file = csv.getByLabel('File to review');
  await expect(file.locator('option')).toHaveCount(2);
  await expect(csv.getByRole('button', { name: 'Import this file' })).toBeDisabled();
  await csv.getByLabel('Email column', { exact: true }).selectOption('Mailbox');
  await csv.getByLabel('First name column', { exact: true }).selectOption('Given');
  await csv.getByLabel('Status column', { exact: true }).selectOption('Setting');
  await csv.getByLabel('Consent evidence column', { exact: true }).selectOption('Notes');
  await csv.getByText('Map status values').click();
  await csv.getByLabel('When status is “yes”').selectOption('subscribed');
  await csv.getByRole('button', { name: 'Preview mapped rows' }).click();
  await expect(csv.getByText('Preview updated.')).toBeVisible();
  await csv.getByText('Preview row notes (2)', { exact: true }).click();
  await expect(csv.getByText(/Missing or invalid email address/)).toBeVisible();
  await expect(csv.getByText(/Imported as pending because consent evidence/)).toBeVisible();
  await csv.getByRole('button', { name: 'Import remaining files' }).click();
  await expect(csv.getByText('Import complete. Review the results for each file.')).toBeVisible();
  await expect(csv.getByRole('heading', { name: 'Import outcome' })).toBeVisible();
  await expect(file.locator('option:checked')).toHaveText('paper-cards.csv · 3/3 imported');
  await file.selectOption({ label: 'past-withdrawals.tsv · 1/1 imported' });
  await expect(csv.getByRole('heading', { name: 'Import outcome' })).toBeVisible();
  await csv.getByRole('button', { name: 'Done', exact: true }).click();

  const row = (email: string) => page.getByRole('row').filter({ has: page.getByRole('button', { name: email, exact: true }) });
  await expect(row(addr)).toContainText('Confirmed');
  await expect(row(needsProof)).toContainText('Pending');
  await expect(row(withdrawn)).toContainText('Unsubscribed');
  await row(addr).getByRole('button', { name: addr, exact: true }).click();
  const member = modal(page, addr);
  await expect(member.getByText('Reader signed "yes"; card scanned in April.')).toBeVisible();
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
  await crm.getByRole('searchbox', { name: 'Search CRM contacts' }).fill('arden@example.test');
  await crm.getByRole('checkbox', { name: /arden@example.test/ }).check();
  await expect(crm.getByRole('button', { name: 'Import selected contacts' })).toBeDisabled();
  await crm.getByLabel('Consent evidence', { exact: true }).fill('Digitized an opt-in card from the print show.');
  await crm.getByRole('button', { name: 'Import selected contacts' }).click();
  await expect(crm.getByText('CRM import finished.')).toBeVisible();
  await closeModal(crm);
  await expect(row('arden@example.test')).toContainText('Confirmed');
  await expect(row('arden@example.test')).toContainText('crm');

  const stored = await readApi<Member[]>(request, membersPath);
  expect(stored.find(record => record.email === addr)).toMatchObject({ status: 'subscribed', evidence });
  expect(stored.find(record => record.email === withdrawn)?.status).toBe('unsubscribed');
  expect(stored.find(record => record.email === 'arden@example.test')?.evidence).toBe('Digitized an opt-in card from the print show.');
});
