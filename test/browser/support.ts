import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import {
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

export const origin = process.env.PILOT_URL ?? '';
const pilot = new URL(origin);
if (
  pilot.protocol !== 'http:' ||
  pilot.hostname !== '127.0.0.1' ||
  pilot.port === '8846'
) {
  throw new Error(
    'Browser tests require an isolated Worker on a separate loopback port.',
  );
}

export const runId = randomUUID().slice(0, 8);
export const navigation = (page: Page) =>
  page.getByRole('navigation', { name: 'Studio', exact: true });
export const modal = (page: Page, title: string) =>
  page.getByRole('dialog', { name: title, exact: true });
export const identifier = (page: Page) =>
  new URL(page.url()).pathname.split('/').at(-1)!;

export async function openSection(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  if (
    (await menu.isVisible()) &&
    (await menu.getAttribute('aria-expanded')) === 'false'
  )
    await menu.click();
  await navigation(page).getByRole('link', { name, exact: true }).click();
}

export async function createIssue(page: Page) {
  await page
    .getByRole('button', { name: 'New campaign', exact: true })
    .first()
    .click();
  await modal(page, 'New campaign')
    .getByRole('button', { name: 'Create campaign' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Untitled issue' }),
  ).toBeVisible();
  return identifier(page);
}

export async function addBlock(
  page: Page,
  kind: string,
  where = 'Append a block',
) {
  await page.getByRole('button', { name: where, exact: true }).click();
  await page
    .getByRole('menu', { name: where })
    .getByRole('menuitem', { name: kind, exact: true })
    .click();
}

export async function saveIssue(page: Page) {
  await page.keyboard.press('Control+s');
  await expect(
    page.getByRole('status').filter({ hasText: /^Saved$/ }),
  ).toBeVisible();
}

export function selectControl(scope: Page | Locator, label: string) {
  return scope.getByRole('button', { name: new RegExp(label + '$') });
}

export async function chooseOption(
  scope: Page | Locator,
  label: string,
  option: string,
) {
  await selectControl(scope, label).click();
  const page = 'page' in scope ? scope.page() : scope;
  await page.getByRole('option', { name: option, exact: true }).click();
}

export async function createAudience(page: Page, name: string) {
  await openSection(page, 'Audience');
  await page
    .getByRole('button', { name: 'New audience', exact: true })
    .first()
    .click();
  const dialog = modal(page, 'New audience');
  await dialog.getByLabel('Audience name').fill(name);
  await dialog.getByRole('button', { name: 'Create audience' }).click();
  await expect(selectControl(page, 'Selected audience')).toHaveText(name);
  return new URL(page.url()).searchParams.get('list')!;
}

export async function readApi<T>(
  request: APIRequestContext,
  path: string,
): Promise<T> {
  const response = await request.get(path);
  expect(response.ok(), path).toBeTruthy();
  return response.json();
}

export function rowsFor(scope: Page | Locator, value: string) {
  return scope
    .getByRole('row')
    .filter({ has: scope.getByRole('cell', { name: value, exact: true }) });
}

export async function fixtureAction(
  request: APIRequestContext,
  path: string,
  data = {},
) {
  const response = await request.post('/api/lab/' + path, { data });
  expect(response.ok(), await response.text()).toBeTruthy();
}

export async function mailbox(request: APIRequestContext, recipient: string) {
  const { mailbox } = await readApi<{
    mailbox: {
      recipient: string;
      subject: string;
      html: string;
      headers: Record<string, string>;
      deliveryId: string;
      providerId: string;
    }[];
  }>(request, '/api/lab');
  return mailbox.filter((message) => message.recipient === recipient);
}

export async function messageFor(
  request: APIRequestContext,
  email: string,
  subject: string,
) {
  const message = (await mailbox(request, email)).find(
    (message) => message.subject === subject,
  );
  expect(message, subject).toBeDefined();
  return message!;
}

export async function connectedSettings(page: Page, repo?: string) {
  await page.route('**/api/w/default/settings', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        assistantProvider: 'openai',
        assistantEnabled: true,
        githubSourceRepo: repo ?? null,
        githubEnabled: !!repo,
      },
    });
  });
}

export async function closeModal(dialog: Locator) {
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog).toBeHidden();
}

export async function widgetHost(snippet: string) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
    response.end(
      '<!doctype html><html lang="en"><title>Independent signup host</title><main><h1>Independent signup host</h1>' +
        snippet +
        '</main></html>',
    );
  });
  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Widget host failed to bind.');
  return {
    url: 'http://127.0.0.1:' + address.port,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
