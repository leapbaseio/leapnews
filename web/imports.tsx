import { useState } from 'react';
import { Upload, Users } from 'lucide-react';
import type { Audience, Member } from '../shared/model';
import { api, memberNames, message, request } from './api';
import { Button, Chip, Empty, Feedback, Field, LoadError, Modal, Pager, Pending, Stats, useAction, useData } from './ui';

const columns = [
  ['email', 'Email'], ['firstName', 'First name'], ['lastName', 'Last name'], ['fullName', 'Full name'], ['status', 'Status'],
  ['consentAt', 'Consent date'], ['evidence', 'Consent evidence'], ['source', 'Consent source'], ['withdrawnAt', 'Withdrawal date'],
];
const schema = Object.entries(memberNames);
type Reject = { row: number; reason: string };
type ImportStats = { added: number; updated: number; skipped: number; invalid: number; suppressed?: number; unchanged?: number; rejected?: Reject[]; reasons?: Record<string, number> };
type Preview = ImportStats & { rows: Record<string, string>[]; headers: string[]; mapping: Record<string, string> };
type ImportFile = {
  id: string; name: string; csv: string; preview: Preview; mapping: Record<string, string>; status: string;
  statusMapping: Record<string, string>; evidence: string; processed: number; outcome: ImportStats;
};
const emptyOutcome = (): ImportStats => ({ added: 0, updated: 0, skipped: 0, invalid: 0, suppressed: 0, unchanged: 0, rejected: [] });

function toCsv(headers: string[], rows: Record<string, string>[]) {
  const quote = (entry: string) => '"' + (entry ?? '').replaceAll('"', '""') + '"';
  return [headers.map(quote).join(','), ...rows.map((row) => headers.map((header) => quote(row[header])).join(','))].join('\r\n');
}

function combine(totals: ImportStats, latest: ImportStats, offset: number): ImportStats {
  return {
    added: totals.added + latest.added, updated: totals.updated + latest.updated, skipped: totals.skipped + latest.skipped,
    invalid: totals.invalid + latest.invalid, suppressed: (totals.suppressed ?? 0) + (latest.suppressed ?? 0),
    unchanged: (totals.unchanged ?? 0) + (latest.unchanged ?? 0),
    rejected: [...(totals.rejected ?? []), ...(latest.rejected ?? []).map((entry) => ({ ...entry, row: entry.row + offset }))],
  };
}

export function CsvImport({ route, onClose, onImported }: { route: string; onClose: () => void; onImported: () => void }) {
  const [files, setFiles] = useState<ImportFile[]>([]);
  const [active, setActive] = useState('');
  const [failures, setFailures] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState('');
  const action = useAction();
  const chosen = files.find((file) => file.id === active) ?? files[0];
  const address = route + '/import';
  const update = (id: string, patch: Partial<ImportFile>) => setFiles((current) => current.map((file) => file.id === id ? { ...file, ...patch } : file));
  const options = ({ mapping, status, statusMapping, evidence }: ImportFile) => ({
    mapping, status: status || undefined, statusMapping, evidence,
  });
  async function load(uploaded: File[]) {
    setReading(true);
    setFailures([]);
    const results = await Promise.allSettled(uploaded.map(async (file): Promise<ImportFile> => {
      const csv = await file.text();
      const preview = await request<Preview>(address, 'POST', { csv, preview: true });
      return { id: crypto.randomUUID(), name: file.name, csv, preview, mapping: preview.mapping, status: '', statusMapping: {}, evidence: '', processed: 0, outcome: emptyOutcome() };
    }));
    const good = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
    setFailures(results.flatMap((result, index) => result.status === 'rejected' ? [uploaded[index].name + ': ' + message(result.reason)] : []));
    setFiles((current) => [...current, ...good]);
    if (good.length) setActive(good[0].id);
    setReading(false);
  }
  function preview(file: ImportFile) {
    void action.run(async () => {
      const result = await request<Preview>(address, 'POST', { csv: file.csv, ...options(file), preview: true });
      update(file.id, { preview: result });
    }, 'Preview updated.');
  }
  function importFiles(selected: ImportFile[]) {
    void action.run(async () => {
      if (selected.some((file) => !file.mapping.email)) throw new Error('Map an email column for each file included in the import.');
      let didImport = false;
      try {
        for (const file of selected) {
          let outcome = file.outcome;
          for (let index = file.processed; index < file.preview.rows.length; index += 500) {
            const rows = file.preview.rows.slice(index, index + 500);
            setProgress(file.name + ' · importing rows ' + (index + 1) + '–' + (index + rows.length) + ' of ' + file.preview.rows.length);
            const result = await request<ImportStats>(address, 'POST', { csv: toCsv(file.preview.headers, rows), ...options(file) });
            outcome = combine(outcome, result, index);
            update(file.id, { processed: index + rows.length, outcome });
            didImport = true;
          }
        }
      } finally {
        setProgress('');
        if (didImport) onImported();
      }
    }, 'Import complete. Review the results for each file.');
  }
  const observedStatuses = chosen?.mapping.status ? [...new Set(chosen.preview.rows.map((row) => row[chosen.mapping.status]?.trim()).filter(Boolean))].slice(0, 40) : [];
  const unfinished = files.filter((file) => file.processed < file.preview.rows.length);
  return <Modal title="Import CSV files" onClose={onClose} wide><div className="stack">
    <Field label="CSV files" hint="CSV, TSV, comma, semicolon, or tab-delimited files."><input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" multiple disabled={reading || action.busy} onChange={(event) => {
      const selected = Array.from(event.target.files ?? []);
      event.target.value = '';
      if (selected.length) void load(selected);
    }} /></Field>
    {reading && <Pending label="Reading CSV fields and checking rows…" />}
    {failures.map((failure) => <Feedback key={failure} error={failure} />)}
    {!!files.length && <Field label="File to review"><select value={chosen?.id} onChange={(event) => setActive(event.target.value)}>{files.map((file) => <option value={file.id} key={file.id}>{file.name} · {file.processed}/{file.preview.rows.length} imported</option>)}</select></Field>}
    {chosen && <fieldset key={chosen.id} disabled={action.busy || reading} className="plain-fieldset stack">
      <h3>Map columns</h3>
      <div className="form-grid form-grid--three">{columns.map(([key, label]) => <Field key={key} label={label + ' column'}><select value={chosen.mapping[key] ?? ''} onChange={(event) => {
        update(chosen.id, { mapping: { ...chosen.mapping, [key]: event.target.value } });
      }}><option value="">{key === 'email' ? 'Select a column' : 'Skip this field'}</option>{chosen.preview.headers.map((header) => <option key={header} value={header}>{header}</option>)}</select></Field>)}</div>
      <Field label="Status for this file"><select value={chosen.status} onChange={(event) => update(chosen.id, { status: event.target.value })}>
        <option value="">Use status column or default to pending</option>{schema.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></Field>
      {!chosen.status && !!observedStatuses.length && <details className="disclosure"><summary>Map status values</summary><div className="form-grid">{observedStatuses.map((status) => <Field key={status} label={'When status is “' + status + '”'}><select value={chosen.statusMapping[status] ?? ''} onChange={(event) => update(chosen.id, { statusMapping: { ...chosen.statusMapping, [status]: event.target.value } })}>
        <option value="">Use standard interpretation</option><option value="skip">Skip row</option>{schema.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></Field>)}</div></details>}
      <Field label="Import-level consent evidence" hint="Confirmed rows require at least 12 characters of consent evidence. Row evidence takes priority."><textarea rows={3} value={chosen.evidence} onChange={(event) => update(chosen.id, { evidence: event.target.value })} /></Field>
      <div><Button disabled={action.busy || !chosen.mapping.email} onClick={() => preview(chosen)}>Preview mapped rows</Button></div>
      <Stats values={[{ label: 'Rows in file', value: chosen.preview.rows.length }, { label: 'Preview rejects', value: chosen.preview.invalid }, { label: 'Processed', value: chosen.processed }]} />
      {chosen.preview.rows.length > 0 && <div className="table-wrap"><table><thead><tr>{chosen.preview.headers.slice(0, 10).map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{chosen.preview.rows.slice(0, 4).map((row, index) => <tr key={index}>{chosen.preview.headers.slice(0, 10).map((header) => <td key={header}>{row[header]}</td>)}</tr>)}</tbody></table></div>}
      {!!chosen.preview.rejected?.length && <Rejects title="Preview rejection reasons" rejected={chosen.preview.rejected} />}
      {!!chosen.processed && <><h3>Import outcome</h3><Outcome result={chosen.outcome} />
        {!!chosen.outcome.rejected?.length && <Rejects title="Rejected rows" rejected={chosen.outcome.rejected} />}</>}
    </fieldset>}
    {progress && <p role="status">{progress}</p>}
    <Feedback error={action.error} note={action.note} />
    <div className="actions"><Button onClick={onClose} disabled={action.busy}>{files.some((file) => file.processed > 0) ? 'Done' : 'Close'}</Button>
      {chosen && <Button variant={files.length === 1 ? 'primary' : 'secondary'} onClick={() => importFiles([chosen])} disabled={!chosen.mapping.email || !unfinished.includes(chosen) || action.busy || reading}><Upload size={16} aria-hidden="true" />{chosen.processed > 0 ? 'Resume this file' : 'Import this file'}</Button>}
      {files.length > 1 && <Button variant="primary" onClick={() => importFiles(unfinished)} disabled={!unfinished.length || action.busy || reading}>Import remaining files</Button>}
    </div>
  </div></Modal>;
}

function Rejects({ title, rejected }: { title: string; rejected: Reject[] }) {
  return <details className="disclosure"><summary>{title} ({rejected.length})</summary><ol>{rejected.map((row, index) => <li key={index}>Row {row.row} · {row.reason}</li>)}</ol></details>;
}

function Outcome({ result }: { result: ImportStats }) {
  return <Stats values={[{ label: 'Added', value: result.added }, { label: 'Updated', value: result.updated }, { label: 'Skipped', value: result.skipped },
    { label: 'Suppressed', value: result.suppressed ?? '—' }, { label: 'Unchanged', value: result.unchanged ?? '—' }, { label: 'Invalid', value: result.invalid }]} />;
}

interface CrmContact { id: string; email: string; firstName: string; lastName: string; status?: Member['status']; reason?: string }
interface CrmPage { contacts: CrmContact[]; total: number }
type CrmOutcome = ImportStats & { results?: { id: string; email?: string; reason?: string }[] };

export function CrmImport({ list, route, onClose, onImported }: { list: Audience; route: string; onClose: () => void; onImported: () => void }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [evidence, setEvidence] = useState('');
  const [outcome, setOutcome] = useState<CrmOutcome>();
  const action = useAction();
  const size = 10;
  const data = useData(() => api<CrmPage>('/api/crm/contacts?' + new URLSearchParams({ q: query, audienceId: list.id, page: String(page), limit: String(size) })), query + ':' + page);
  return <Modal title="Import from the simulated CRM" onClose={onClose} wide><form className="stack" onSubmit={(event) => {
    event.preventDefault();
    void action.run(async () => {
      const result = await request<CrmOutcome>(route + '/import-crm', 'POST', { ids: selected, evidence });
      setOutcome(result);
      setSelected([]);
      onImported();
      data.refresh();
    }, 'CRM import finished.');
  }}>
    <p>Import selected contacts to <strong>{list.name}</strong>.</p>
    <div className="toolbar search-toolbar"><input type="search" aria-label="Search CRM contacts" placeholder="Search CRM contacts" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /><span>{selected.length} selected</span>{selected.length > 0 && <Button variant="quiet" onClick={() => setSelected([])}>Clear selection</Button>}</div>
    {data.error && <LoadError error={data.error} retry={data.refresh} />}
    {data.loading && <Pending label="Looking up CRM contacts…" />}
    {data.data?.contacts.length ? <div className="table-wrap"><table><thead><tr><th>Contact</th><th>Local membership</th></tr></thead><tbody>{data.data.contacts.map((item) => <tr key={item.id}><td><label className="check"><input type="checkbox" checked={selected.includes(item.id)} disabled={selected.length >= 200 && !selected.includes(item.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} /><span>{item.email}<small className="block-text">{[item.firstName, item.lastName].filter(Boolean).join(' ')}</small></span></label></td><td>{item.status && memberNames[item.status] ? <Chip state={item.status}>{memberNames[item.status]}</Chip> : item.status || 'New'}{item.reason && <small className="block-text">{item.reason}</small>}</td></tr>)}</tbody></table></div> : data.data && <Empty title="No CRM contacts found" />}
    <Pager page={page} total={data.data?.total ?? 0} size={size} onPage={setPage} />
    <Field label="Consent evidence" hint="At least 12 characters describing how the selected people consented."><textarea required minLength={12} rows={3} value={evidence} onChange={(event) => setEvidence(event.target.value)} /></Field>
    <Feedback error={action.error} note={action.note} />
    {outcome && <><Outcome result={outcome} />{outcome.results?.length ? <ul>{outcome.results.map((item) => <li key={item.id}>{item.email ?? item.id} · {item.reason}</li>)}</ul> : null}{outcome.reasons && <ul>{Object.entries(outcome.reasons).map(([reason, count]) => <li key={reason}>{reason} · {count}</li>)}</ul>}</>}
    <div className="actions"><Button onClick={onClose}>Close</Button><Button variant="primary" type="submit" disabled={action.busy || data.loading || !!data.error || selected.length < 1 || evidence.trim().length < 12}><Users size={16} aria-hidden="true" />Import selected contacts</Button></div>
  </form></Modal>;
}
