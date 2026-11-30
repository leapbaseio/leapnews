import { env } from 'cloudflare:workers';
import { HTTPException } from 'hono/http-exception';
import { currentWorkspace } from '../workspace';
import type { Bindings } from '../env';

export function liveMail(): Bindings {
  const bindings = currentWorkspace()?.bindings ?? (env as unknown as Bindings);
  if (bindings.MAIL_MODE !== undefined && bindings.MAIL_MODE !== 'resend')
    throw new HTTPException(503, {
      message: 'Remove the obsolete MAIL_MODE setting and configure Resend.',
    });
  return bindings;
}
