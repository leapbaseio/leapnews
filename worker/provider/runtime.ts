import { HTTPException } from 'hono/http-exception';
import type { Bindings } from '../env';
import { liveMail, publicationOrigin } from './resend';

export async function prepareRuntime(
  bindings: Bindings,
  advanceClock: boolean,
) {
  const config = liveMail();
  const mode = config ? 'resend' : 'capture';
  if (config) {
    publicationOrigin('');
    if (!config.RESEND_API_KEY) {
      throw new HTTPException(503, {
        message: 'Configure Resend for live mode.',
      });
    }
  }
  const db = bindings.DB;
  let saved = await db
    .prepare('SELECT mode FROM mail_runtime WHERE id=1')
    .first<string>('mode');
  const initializing = !saved;
  if (initializing) {
    const guard =
      mode === 'resend'
        ? `AND NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name='fixture_runs')
      AND NOT EXISTS (SELECT 1 FROM mailbox) AND NOT EXISTS (SELECT 1 FROM delivery_jobs)
      AND NOT EXISTS (SELECT 1 FROM members)`
        : '';
    await db
      .prepare(
        `INSERT OR IGNORE INTO mail_runtime(id,mode) SELECT 1,? WHERE 1=1 ${guard}`,
      )
      .bind(mode)
      .run();
    saved = await db
      .prepare('SELECT mode FROM mail_runtime WHERE id=1')
      .first<string>('mode');
  }
  if (saved !== mode)
    throw new HTTPException(503, {
      message: 'Use a separate database for capture and live mail.',
    });
  if (config && (advanceClock || initializing)) {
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
