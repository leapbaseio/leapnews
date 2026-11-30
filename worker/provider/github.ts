import { createPrivateKey, sign } from 'node:crypto';
import { Buffer } from 'node:buffer';
import type { GitHubCommit } from '../../shared/model';
import { CoreError } from '../core/values';
import { currentWorkspace } from '../workspace';
import type { Bindings } from '../env';

interface GitHubSourcesConfig {
  repo: string;
  appId: string;
  installationId: string;
  privateKey: string;
}

export function githubSourcesConfig(
  env: Bindings | undefined,
): GitHubSourcesConfig | null {
  const repo = env?.GITHUB_SOURCES_REPO?.trim().toLowerCase();
  const appId = env?.GITHUB_SOURCES_APP_ID?.trim();
  const installationId = env?.GITHUB_SOURCES_INSTALLATION_ID?.trim();
  const privateKey = env?.GITHUB_SOURCES_PRIVATE_KEY?.trim();
  if (
    !repo ||
    !/^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/.test(repo) ||
    /\/\.{1,2}$/.test(repo) ||
    !appId ||
    !/^\d+$/.test(appId) ||
    !installationId ||
    !/^\d+$/.test(installationId) ||
    !privateKey
  )
    return null;
  return { repo, appId, installationId, privateKey };
}

function signedAppToken(config: GitHubSourcesConfig) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from('{"alg":"RS256","typ":"JWT"}').toString(
    'base64url',
  );
  const claims = Buffer.from(
    JSON.stringify({ iss: config.appId, iat: now - 60, exp: now + 480 }),
  ).toString('base64url');
  const message = header + '.' + claims;
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(message),
    createPrivateKey(config.privateKey),
  );
  return message + '.' + signature.toString('base64url');
}

async function githubFetch(
  path: string,
  token: string,
  body?: { repositories: string[]; permissions: { contents: 'read' } },
) {
  try {
    return await fetch('https://api.github.com' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2026-03-10',
        'User-Agent': 'LeapNews-Sources',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new CoreError(
      'GitHub is temporarily unreachable. Try again shortly.',
      503,
    );
  }
}

let cachedToken:
  | {
      workspaceId: string;
      repo: string;
      appId: string;
      installationId: string;
      token: string;
      expires: number;
    }
  | undefined;

async function installationToken(config: GitHubSourcesConfig): Promise<string> {
  const workspaceId = currentWorkspace()?.id ?? 'default';
  if (
    cachedToken &&
    cachedToken.workspaceId === workspaceId &&
    cachedToken.repo === config.repo &&
    cachedToken.appId === config.appId &&
    cachedToken.installationId === config.installationId &&
    cachedToken.expires > Date.now() + 60_000
  )
    return cachedToken.token;
  let jwt: string;
  try {
    jwt = signedAppToken(config);
  } catch {
    throw new CoreError(
      'The GitHub App signing key could not be read. Check the Worker secret.',
      503,
    );
  }
  const response = await githubFetch(
    '/app/installations/' + config.installationId + '/access_tokens',
    jwt,
    {
      repositories: [config.repo.split('/')[1]],
      permissions: { contents: 'read' },
    },
  );
  if (!response.ok)
    throw new CoreError(
      'GitHub could not authorize the app to read this repository. Check the GitHub App installation.',
      503,
    );
  const result = (await response.json().catch(() => null)) as {
    token?: string;
    expires_at?: string;
    permissions?: Record<string, string>;
  } | null;
  const expires = Date.parse(result?.expires_at ?? '');
  if (
    typeof result?.token !== 'string' ||
    !result.token ||
    expires <= Date.now() ||
    !Number.isFinite(expires) ||
    result.permissions?.contents !== 'read' ||
    Object.entries(result.permissions).some(
      ([name, value]) =>
        !['contents', 'metadata'].includes(name) || value !== 'read',
    )
  ) {
    throw new CoreError(
      'GitHub did not issue a read-only installation token.',
      503,
    );
  }
  cachedToken = {
    workspaceId,
    repo: config.repo,
    appId: config.appId,
    installationId: config.installationId,
    token: result.token,
    expires,
  };
  return cachedToken.token;
}

export async function readGitHubCommits(
  config: GitHubSourcesConfig,
  branch: string,
  limit = 20,
): Promise<GitHubCommit[]> {
  const repoPath = config.repo.split('/').map(encodeURIComponent).join('/');
  const query = new URLSearchParams({
    sha: 'refs/heads/' + branch,
    per_page: String(limit),
  });
  const token = await installationToken(config);
  const response = await githubFetch(
    '/repos/' + repoPath + '/commits?' + query,
    token,
  );
  if (response.status === 409) return [];
  if (response.status === 401 && cachedToken?.token === token)
    cachedToken = undefined;
  if (
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers.has('Retry-After') ||
        response.headers.get('X-RateLimit-Remaining') === '0'))
  ) {
    throw new CoreError(
      'GitHub reached its request limit. Try again later.',
      503,
    );
  }
  if (
    response.status === 404 ||
    response.status === 422 ||
    response.status === 403
  ) {
    throw new CoreError(
      'GitHub could not read this branch. Check the branch name and the app’s repository access.',
      503,
    );
  }
  if (!response.ok)
    throw new CoreError(
      'GitHub is temporarily unavailable. Try again shortly.',
      503,
    );
  const rows = (await response.json().catch(() => null)) as unknown;
  if (!Array.isArray(rows))
    throw new CoreError('GitHub returned an unreadable commit list.', 503);
  return rows.slice(0, limit).flatMap((row) => {
    const sha = row?.sha;
    const message = row?.commit?.message;
    const date = row?.commit?.committer?.date;
    if (
      typeof sha !== 'string' ||
      !/^[a-f0-9]{40}$/i.test(sha) ||
      typeof message !== 'string' ||
      typeof date !== 'string' ||
      !Number.isFinite(Date.parse(date))
    )
      return [];
    const title = message.trim().split(/\r?\n/, 1)[0].trim().slice(0, 400);
    return title
      ? [
          {
            sha,
            title,
            date,
            url: 'https://github.com/' + repoPath + '/commit/' + sha,
          },
        ]
      : [];
  });
}
