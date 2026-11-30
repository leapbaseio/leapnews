import { mergeableContent } from './masthead';
import { useMemo } from 'react';
import { subjectFrom } from '../shared/email-design';
import type {
  Block,
  Issue,
  Member,
  StudioOperator,
  Theme,
} from '../shared/model';
import {
  closeStudioReads,
  invalidateStudioRead,
  setStudioRead,
  updateStudioProfile,
  type StudioSettings,
} from './studio-cache';
import { useWorkspace, workspaceApiPath, workspaceRoute } from './workspace';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const workspaceAccessEvent = 'studio-workspace-access';

async function apiResponse(
  path: string,
  init?: RequestInit,
  workspace?: string,
) {
  const response = await fetch(path, init);
  if (response.ok) return response;
  if (!workspace || workspaceRoute(location.pathname)?.id === workspace) {
    if (response.status === 401) {
      closeStudioReads();
      if (location.pathname === '/' || location.pathname.startsWith('/studio'))
        location.replace('/sign-in');
    }
    if (response.status === 403 && workspace)
      window.dispatchEvent(new Event(workspaceAccessEvent));
  }
  const data = (await response.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;
  throw new ApiError(
    typeof data.error === 'string'
      ? data.error
      : 'The studio could not complete that request.',
    response.status,
    data,
  );
}

async function responseData<T>(response: Response): Promise<T> {
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
}

function jsonRequest(method: string, body?: unknown): RequestInit {
  return {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
  };
}

export async function globalApi<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const data = await responseData<T>(await apiResponse(path, init));
  if (path === '/api/studio/sign-out') closeStudioReads();
  if (path === '/api/studio/profile' && init?.method === 'PATCH')
    updateStudioProfile(data as StudioOperator);
  return data;
}

export function globalRequest<T>(path: string, method: string, body?: unknown) {
  return globalApi<T>(path, jsonRequest(method, body));
}

function workspaceApi(workspace: string) {
  const apiUrl = (path: string) => workspaceApiPath(workspace, path);

  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    const data = await responseData<T>(
      await apiResponse(apiUrl(path), init, workspace),
    );
    if (init?.method && init.method !== 'GET' && init.method !== 'HEAD') {
      if (path === '/api/settings')
        setStudioRead(workspace, 'settings', data as StudioSettings);
      if (
        path === '/api/issues' ||
        path.startsWith('/api/issues/') ||
        path.endsWith('/inactivity')
      ) {
        invalidateStudioRead(workspace, 'campaigns');
      }
      if (path === '/api/audiences' || path.startsWith('/api/audiences/')) {
        invalidateStudioRead(workspace, 'audiences');
      }
    }
    return data;
  }

  async function apiPage<T>(path: string) {
    const response = await apiResponse(apiUrl(path), undefined, workspace);
    const items = (await response.json()) as T[];
    return {
      items,
      total: Number(response.headers.get('X-Total-Count') ?? items.length),
    };
  }

  function request<T>(path: string, method: string, body?: unknown) {
    return api<T>(path, jsonRequest(method, body));
  }

  return {
    api,
    apiPage,
    apiUrl,
    request,
    getIssue: (id: string) => api<Issue>('/api/issues/' + localPath(id)),
  };
}

export function useWorkspaceApi() {
  const { id } = useWorkspace();
  return useMemo(() => workspaceApi(id), [id]);
}

export const localPath = (id: string) => encodeURIComponent(id);
export const message = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The studio could not complete that request.';
export const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export const fallbackTheme: Theme = {
  paper: '#f4f0e8',
  surface: '#fffdf8',
  ink: '#25241f',
  accent: '#40533c',
  font: 'serif',
  width: 640,
};

export const memberNames: Record<Member['status'], string> = {
  pending: 'Pending',
  subscribed: 'Confirmed',
  unsubscribed: 'Unsubscribed',
  bounced: 'Bounced',
};

export function dateLabel(value: string | null | undefined, withTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: 'numeric' } : {}),
  }).format(date);
}

export function localDateTime(value: string | null | undefined) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

export function subjectOf(issue: Issue) {
  return subjectFrom(issue.content);
}

export interface IssueEdits {
  subject: string;
  preheader: string;
  content: Issue['content'];
  theme: Issue['theme'];
  mobileTheme?: Issue['mobileTheme'];
}

export function authored(issue: Issue): IssueEdits {
  const { subject, preheader, content, theme, mobileTheme } = issue;
  return {
    subject,
    preheader,
    content,
    theme,
    mobileTheme:
      mobileTheme && Object.keys(mobileTheme).length ? mobileTheme : null,
  };
}

function mergeFields<T extends object>(base: T, local: T, remote: T): T {
  const merged = { ...remote };
  for (const key of new Set([
    ...Object.keys(base),
    ...Object.keys(local),
  ] as (keyof T)[])) {
    if (same(base[key], local[key])) continue;
    if (Object.hasOwn(local, key)) merged[key] = local[key];
    else delete merged[key];
  }
  return merged;
}

function mergeBlocks(base: Block[], local: Block[], remote: Block[]) {
  const previous = new Map(base.map((block) => [block.id, block]));
  const nearby = new Map(local.map((block) => [block.id, block]));
  const latest = new Map(remote.map((block) => [block.id, block]));
  const localOrder = local
    .map((block) => block.id)
    .filter((id) => previous.has(id));
  const originalOrder = base
    .map((block) => block.id)
    .filter((id) => nearby.has(id));
  const order = (same(localOrder, originalOrder) ? remote : local).map(
    (block) => block.id,
  );
  const secondary = same(localOrder, originalOrder) ? local : remote;
  secondary.forEach((block, index) => {
    if (order.includes(block.id)) return;
    const previousNeighbor = secondary
      .slice(0, index)
      .reverse()
      .find((item) => order.includes(item.id));
    const nextNeighbor = secondary
      .slice(index + 1)
      .find((item) => order.includes(item.id));
    const position = previousNeighbor
      ? order.indexOf(previousNeighbor.id) + 1
      : nextNeighbor
        ? order.indexOf(nextNeighbor.id)
        : order.length;
    order.splice(position, 0, block.id);
  });

  return order.flatMap((id) => {
    const before = previous.get(id);
    const edit = nearby.get(id);
    const after = latest.get(id);
    if (!before) return edit || after ? [edit ?? after!] : [];
    if (!edit || (!after && same(edit, before))) return [];
    return [after ? mergeFields(before, edit, after) : edit];
  });
}

export function reconcile(base: Issue, local: Issue, remote: Issue): Issue {
  const [before, edit, after] = mergeableContent(
    base.content,
    local.content,
    remote.content,
  );
  const content = mergeFields(before, edit, after);
  content.blocks = mergeBlocks(before.blocks, edit.blocks, after.blocks);
  return {
    ...mergeFields(base, local, remote),
    content,
    status: remote.status,
    scheduledAt: remote.scheduledAt,
    createdAt: remote.createdAt,
    updatedAt: remote.updatedAt,
    revision: remote.revision,
    theme: mergeFields(base.theme, local.theme, remote.theme),
    mobileTheme: mergeFields(
      base.mobileTheme ?? {},
      local.mobileTheme ?? {},
      remote.mobileTheme ?? {},
    ),
  };
}
