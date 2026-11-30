import { AsyncLocalStorage } from 'node:async_hooks';
import { HTTPException } from 'hono/http-exception';
import type { Bindings } from './env';
import { studioProviderBindings } from './provider/studio-connections';

export const workspaceIdPattern = /^[a-z][a-z0-9]{0,30}$/;
const providers = [
  'RESEND_API_KEY',
  'RESEND_WEBHOOK_SECRET',
  'RESEND_SENDER_DOMAINS',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'GITHUB_SOURCES_REPO',
  'GITHUB_SOURCES_APP_ID',
  'GITHUB_SOURCES_INSTALLATION_ID',
  'GITHUB_SOURCES_PRIVATE_KEY',
] as const;

export function workspaceBindings(env: Bindings, id: string): Bindings {
  if (id === 'default') {
    // A shared Resend team can expose every verified domain to a full API key.
    // Keep the original single-publication behavior until another mail key is bound.
    if (
      env.RESEND_API_KEY &&
      env.RESEND_SENDER_DOMAINS === undefined &&
      Object.keys(env).some((key) => /^WS_[A-Z][A-Z0-9]*_DB$/.test(key))
    )
      return { ...env, RESEND_SENDER_DOMAINS: '' };
    return env;
  }
  if (!workspaceIdPattern.test(id)) throw new HTTPException(404);
  const prefix = 'WS_' + id.toUpperCase() + '_';
  const bindings = env as unknown as Record<string, unknown>;
  const db = bindings[prefix + 'DB'] as D1Database | undefined;
  const images = bindings[prefix + 'IMAGES'] as R2Bucket | undefined;
  if (!db || !images)
    throw new HTTPException(503, {
      message: 'Workspace storage is unavailable.',
    });
  const selected: Bindings = {
    DB: db,
    IMAGES: images,
    ASSETS: env.ASSETS,
    PUBLIC_ORIGIN: env.PUBLIC_ORIGIN,
    MAIL_MODE: env.MAIL_MODE,
    INTEGRATION_ENCRYPTION_KEY: env.INTEGRATION_ENCRYPTION_KEY,
  };
  for (const key of providers) {
    const value = bindings[prefix + key];
    if (typeof value === 'string') selected[key] = value;
  }
  return selected;
}

type Workspace = { id: string; bindings: Bindings };
const context = new AsyncLocalStorage<Workspace>();

export const currentWorkspace = () => context.getStore();

export async function withWorkspace<T>(
  env: Bindings,
  id: string,
  callback: (bindings: Bindings) => T,
): Promise<T> {
  const bindings = await studioProviderBindings(workspaceBindings(env, id), id);
  return withWorkspaceBindings(id, bindings, callback);
}

export function withWorkspaceBindings<T>(
  id: string,
  bindings: Bindings,
  callback: (bindings: Bindings) => T,
): T {
  return context.run({ id, bindings }, () => callback(bindings));
}

export function publicPath(path: string): string {
  const id = currentWorkspace()?.id;
  return id && id !== 'default' ? '/p/' + id + path : path;
}
