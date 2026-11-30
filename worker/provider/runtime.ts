import { HTTPException } from 'hono/http-exception';
import { currentWorkspace } from '../workspace';
import type { Bindings } from '../env';
import { liveMail, publicationOrigin } from './resend';

export async function prepareRuntime(
  bindings: Bindings,
  advanceClock: boolean,
) {
  const config = liveMail();
  publicationOrigin('');
  if (
    !config.RESEND_API_KEY &&
    (currentWorkspace()?.id ?? 'default') === 'default'
  ) {
    throw new HTTPException(503, {
      message: 'Configure the Resend API key on the Worker.',
    });
  }
  const db = bindings.DB;
  let saved = await db
    .prepare('SELECT mode FROM mail_runtime WHERE id=1')
    .first<string>('mode');
  const initializing = !saved;
  if (initializing) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO mail_runtime(id,mode) SELECT 1,'resend'
      WHERE NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name='fixture_runs')
      AND NOT EXISTS (SELECT 1 FROM mailbox) AND NOT EXISTS (SELECT 1 FROM delivery_jobs)
      AND NOT EXISTS (SELECT 1 FROM members)`,
      )
      .run();
    saved = await db
      .prepare('SELECT mode FROM mail_runtime WHERE id=1')
      .first<string>('mode');
  }
  if (saved !== 'resend')
    throw new HTTPException(503, {
      message:
        'This database contains prior delivery data. Configure a fresh database or the publication’s existing Resend database.',
    });
  if (advanceClock || initializing) {
    await db.batch([
      db.prepare(
        "UPDATE pilot_clock SET now=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=1",
      ),
      db.prepare(
        'UPDATE settings SET tracking_started_at=(SELECT now FROM pilot_clock) WHERE tracking_started_at>(SELECT now FROM pilot_clock)',
      ),
    ]);
  }
}
