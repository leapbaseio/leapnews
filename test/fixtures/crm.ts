import { applyContacts, type ImportedContact } from '../../worker/core/csv';
import { getSettings } from '../../worker/core/store';
import { CoreError, field } from '../../worker/core/values';

const contacts = [
  {
    id: 'crm-001',
    email: 'mira@example.test',
    firstName: 'Mira',
    lastName: 'Kane',
    eligible: true,
  },
  {
    id: 'crm-002',
    email: 'theo@example.test',
    firstName: 'Theo',
    lastName: 'Iqbal',
    eligible: true,
  },
  {
    id: 'crm-003',
    email: 'arden@example.test',
    firstName: 'Arden',
    lastName: 'Lin',
    eligible: true,
  },
  {
    id: 'crm-004',
    email: 'ruth@example.test',
    firstName: 'Ruth',
    lastName: 'Vale',
    eligible: true,
  },
  {
    id: 'crm-005',
    email: 'eli@example.test',
    firstName: 'Eli',
    lastName: 'Mora',
    eligible: true,
  },
  {
    id: 'crm-006',
    email: 'rory@example.test',
    firstName: 'Rory',
    lastName: 'Park',
    eligible: true,
  },
  {
    id: 'crm-007',
    email: 'jo@example.test',
    firstName: 'Jo',
    lastName: 'Bell',
    eligible: true,
  },
  {
    id: 'crm-008',
    email: 'withdrawn@example.test',
    firstName: 'Kit',
    lastName: 'Holt',
    eligible: false,
  },
  {
    id: 'crm-009',
    email: 'devon@example.test',
    firstName: 'Devon',
    lastName: 'Chen',
    eligible: true,
  },
  {
    id: 'crm-010',
    email: 'jules@example.test',
    firstName: 'Jules',
    lastName: 'Park',
    eligible: true,
  },
  {
    id: 'crm-011',
    email: 'asha@example.test',
    firstName: 'Asha',
    lastName: 'Quinn',
    eligible: true,
  },
  {
    id: 'crm-012',
    email: 'indir@example.test',
    firstName: 'Indir',
    lastName: 'Stone',
    eligible: true,
  },
  {
    id: 'crm-013',
    email: 'ida@example.test',
    firstName: 'Ida',
    lastName: 'Powell',
    eligible: true,
  },
  {
    id: 'crm-014',
    email: 'pax@example.test',
    firstName: 'Pax',
    lastName: 'Avery',
    eligible: true,
  },
  {
    id: 'crm-015',
    email: 'sanvi@example.test',
    firstName: 'Sanvi',
    lastName: 'Khan',
    eligible: true,
  },
];

async function requireCrm(db: D1Database) {
  const settings = await getSettings(db);
  if (!settings.crmEnabled)
    throw new CoreError('Enable the simulated CRM in Settings.', 503);
  if (!settings.crmAvailable)
    throw new CoreError('The simulated CRM is temporarily unavailable.', 503);
}

export async function listCrm(
  db: D1Database,
  query: Record<string, string | undefined>,
) {
  await requireCrm(db);
  const term = (query.q ?? '').trim().toLowerCase();
  const filtered = contacts.filter((contact) =>
    `${contact.email} ${contact.firstName} ${contact.lastName}`
      .toLowerCase()
      .includes(term),
  );
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const limit = Math.min(
    100,
    Math.max(
      1,
      Number.parseInt(query.limit ?? query.pageSize ?? '10', 10) || 10,
    ),
  );
  const local = await db
    .prepare(
      `SELECT email,status FROM members WHERE audience_id = ?
    UNION SELECT email,CASE WHEN reason = 'import-bounce' THEN 'bounced' ELSE 'unsubscribed' END FROM list_optouts WHERE audience_id = ?
    UNION SELECT email,CASE WHEN reason = 'complaint' THEN 'unsubscribed' ELSE 'bounced' END FROM suppressions`,
    )
    .bind(query.audienceId ?? '', query.audienceId ?? '')
    .all<{ email: string; status: string }>();
  const statuses = new Map<string, string>();
  for (const contact of local.results) {
    const prior = statuses.get(contact.email);
    if (
      !prior ||
      ['bounced', 'unsubscribed', 'pending', 'subscribed'].indexOf(
        contact.status,
      ) < ['bounced', 'unsubscribed', 'pending', 'subscribed'].indexOf(prior)
    ) {
      statuses.set(contact.email, contact.status);
    }
  }
  return {
    total: filtered.length,
    contacts: filtered
      .slice((page - 1) * limit, page * limit)
      .map((contact) => ({
        ...contact,
        status:
          statuses.get(contact.email) ??
          (contact.eligible ? 'available' : 'unsubscribed'),
      })),
  };
}

export async function importCrm(
  db: D1Database,
  audience: string,
  input: Record<string, unknown>,
) {
  await requireCrm(db);
  const evidence = field(input.evidence, 2000);
  if (evidence.length < 12)
    throw new CoreError('Provide at least 12 characters of consent evidence.');
  const selected = input.ids;
  if (
    !Array.isArray(selected) ||
    selected.length < 1 ||
    selected.length > 200 ||
    new Set(selected).size !== selected.length ||
    selected.some((id) => typeof id !== 'string' || !id)
  ) {
    throw new CoreError('Select 1 to 200 distinct CRM contacts.');
  }
  const inputRows: ImportedContact[] = [];
  const rejected: { id: string; email?: string; reason: string }[] = [];
  let invalid = 0;
  for (const [index, id] of selected.entries()) {
    const fresh = contacts.find((contact) => contact.id === id);
    if (!fresh || !fresh.eligible) {
      if (!fresh) invalid += 1;
      rejected.push({
        id,
        email: fresh?.email,
        reason: fresh
          ? 'The CRM marks this contact withdrawn or ineligible.'
          : 'The contact no longer exists in the CRM.',
      });
      continue;
    }
    inputRows.push({
      ...fresh,
      status: 'subscribed',
      evidence,
      source: 'crm',
      consentAt: null,
      withdrawnAt: null,
      row: index + 1,
      contactId: fresh.id,
    });
  }
  const { outcomes, ...summary } = await applyContacts(db, audience, inputRows);
  for (const outcome of outcomes) {
    if (outcome.outcome === 'suppressed')
      rejected.push({
        id: inputRows.find((row) => row.email === outcome.email)!.contactId!,
        email: outcome.email,
        reason: 'The local membership is withdrawn or suppressed.',
      });
  }
  return {
    ...summary,
    skipped: rejected.length - invalid + summary.unchanged,
    invalid,
    rejected,
  };
}
