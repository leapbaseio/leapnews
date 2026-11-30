import { HTTPException } from 'hono/http-exception';
import type { Bindings } from '../env';

export type StudioProvider = 'openai' | 'resend';
type ProviderSecret = StudioProvider | 'resend-webhook';

export function hasEncryptionKey(env: Bindings) {
  return /^[a-f\d]{64}$/i.test(env.INTEGRATION_ENCRYPTION_KEY ?? '');
}

async function encryptionKey(env: Bindings) {
  if (!hasEncryptionKey(env))
    throw new HTTPException(503, {
      message:
        'The installation administrator needs to enable workspace-managed connections.',
    });
  const bytes = Uint8Array.from(
    env.INTEGRATION_ENCRYPTION_KEY!.match(/../g)!,
    (pair) => parseInt(pair, 16),
  );
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

function context(workspace: string, provider: ProviderSecret) {
  return new TextEncoder().encode(
    'leapnews:studio-connection:v1:' + workspace + ':' + provider,
  );
}

export async function encryptProviderKey(
  env: Bindings,
  workspace: string,
  provider: ProviderSecret,
  value: string,
) {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: context(workspace, provider) },
      key,
      new TextEncoder().encode(value),
    ),
  );
  return btoa(String.fromCharCode(...iv, ...ciphertext));
}

export async function decryptProviderKey(
  env: Bindings,
  workspace: string,
  provider: ProviderSecret,
  value: string,
) {
  try {
    const key = await encryptionKey(env);
    const bytes = Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes.subarray(0, 12),
        additionalData: context(workspace, provider),
      },
      key,
      bytes.subarray(12),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw new HTTPException(503, {
      message: 'The installation could not unlock a workspace connection.',
    });
  }
}

export async function studioProviderBindings(
  env: Bindings,
  workspace: string,
): Promise<Bindings> {
  if (!hasEncryptionKey(env)) return env;
  const { results } = await env.DB.prepare(
    'SELECT provider, encrypted_key, configuration FROM studio_connections',
  ).all<{
    provider: StudioProvider;
    encrypted_key: string;
    configuration: string;
  }>();
  if (!results.length) return env;
  const bindings = { ...env };
  for (const row of results) {
    // A hosting administrator can take over a connection by supplying a Worker key.
    if (row.provider === 'openai' && !env.OPENAI_API_KEY) {
      bindings.OPENAI_API_KEY = await decryptProviderKey(
        env,
        workspace,
        row.provider,
        row.encrypted_key,
      ).catch(() => undefined);
      bindings.OPENAI_MODEL = row.configuration;
      bindings.STUDIO_OPENAI_CONNECTION = true;
    }
    if (row.provider === 'resend' && !env.RESEND_API_KEY) {
      if (
        env.RESEND_SENDER_DOMAINS !== undefined &&
        !env.RESEND_SENDER_DOMAINS.split(',').some(
          (domain) => domain.trim().toLowerCase() === row.configuration,
        )
      )
        continue;
      bindings.STUDIO_RESEND_DOMAIN_LIMIT = env.RESEND_SENDER_DOMAINS;
      bindings.RESEND_API_KEY = await decryptProviderKey(
        env,
        workspace,
        row.provider,
        row.encrypted_key,
      ).catch(() => undefined);
      bindings.RESEND_SENDER_DOMAINS = row.configuration;
      bindings.STUDIO_RESEND_CONNECTION = true;
    }
  }
  return bindings;
}
