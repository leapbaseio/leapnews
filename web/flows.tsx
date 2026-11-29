import { useEffect, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Clock3,
  Mail,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Zap,
} from 'lucide-react';
import type { Flow, FlowStep, Issue } from '../shared/model';
import { useStudioData } from './studio-data';
import { api, dateLabel, getIssue, localPath, request } from './api';
import { flowPath, issuePath, usePageTitle } from './publication';
import {
  AddButton,
  Button,
  Chip,
  Confirm,
  Empty,
  Feedback,
  Field,
  IconButton,
  Link,
  LoadError,
  Modal,
  PageHeading,
  Pending,
  Stats,
  navigate,
  useAction,
  useData,
} from './ui';

type Step = FlowStep & { waiting?: number; sent?: number; skipped?: number };
type StudioFlow = Omit<Flow, 'steps'> & {
  steps: Step[];
  revision?: number;
  waiting?: number;
  exited?: number;
};
type FlowEvent = {
  id: string;
  email: string;
  action: string;
  at: string;
  detail?: string;
  stepId?: string;
};
const pathFor = (id: string) => '/api/flows/' + localPath(id);

export function Automations() {
  const flows = useData(() => api<StudioFlow[]>('/api/flows'));
  const audiences = useStudioData('audiences');
  const [starting, setStarting] = useState(false);
  return (
    <>
      <PageHeading
        title="Automations"
        actions={
          <AddButton onClick={() => setStarting(true)}>New flow</AddButton>
        }
      />
      {flows.error && <LoadError error={flows.error} retry={flows.refresh} />}
      {flows.loading && !flows.data && <Pending label="Loading automations…" />}
      {flows.data?.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Flow</th>
                <th>Status</th>
                <th>Audience</th>
                <th>Enrolled</th>
                <th>Completed</th>
              </tr>
            </thead>
            <tbody>
              {flows.data.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Link className="table-link" href={flowPath(item.id)}>
                      {item.name}
                    </Link>
                  </td>
                  <td>
                    <Chip state={item.status} />
                  </td>
                  <td>
                    {audiences.data?.find((list) => list.id === item.audienceId)
                      ?.name || '—'}
                  </td>
                  <td>{item.enrolled ?? 0}</td>
                  <td>{item.completed ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        flows.data && (
          <Empty
            title="Your first welcome flow"
            description="Start with a blank sequence or a three-email welcome series."
          >
            <AddButton onClick={() => setStarting(true)}>New flow</AddButton>
          </Empty>
        )
      )}
      {starting && <NewFlow onClose={() => setStarting(false)} />}
    </>
  );
}

function NewFlow({ onClose }: { onClose: () => void }) {
  const audiences = useStudioData('audiences');
  const action = useAction();
  const [name, setName] = useState('');
  const [audience, setAudience] = useState('');
  const [starter, setStarter] = useState<'blank' | 'welcome'>('welcome');
  return (
    <Modal title="New automation" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const flow = await request<StudioFlow>('/api/flows', 'POST', {
              name,
              audienceId: audience || audiences.data?.[0]?.id,
              starter,
            });
            onClose();
            navigate(flowPath(flow.id));
          });
        }}
      >
        <Field label="Flow name">
          <input
            required
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="Audience">
          <select
            value={audience || audiences.data?.[0]?.id || ''}
            onChange={(event) => setAudience(event.target.value)}
          >
            {audiences.data?.map((list) => (
              <option value={list.id} key={list.id}>
                {list.name}
              </option>
            ))}
          </select>
        </Field>
        {audiences.error && (
          <LoadError error={audiences.error} retry={audiences.refresh} />
        )}
        <Field
          label="Starting flow"
          hint={
            starter === 'welcome'
              ? 'Three ready emails on days 0, 3, and 7. Review the copy before activating.'
              : 'A confirmation trigger and an End step.'
          }
        >
          <select
            value={starter}
            onChange={(event) =>
              setStarter(event.target.value as 'welcome' | 'blank')
            }
          >
            <option value="welcome">Welcome series</option>
            <option value="blank">Blank flow</option>
          </select>
        </Field>
        <Feedback error={action.error} />
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <AddButton
            type="submit"
            disabled={action.busy || !audiences.data?.length}
          >
            Create draft flow
          </AddButton>
        </div>
      </form>
    </Modal>
  );
}

export function FlowEditor({ id }: { id: string }) {
  const address = pathFor(id);
  const result = useData(() => api<StudioFlow>(address), id);
  const activity = useData(() => api<FlowEvent[]>(address + '/activity'), id);
  const audiences = useStudioData('audiences');
  const action = useAction();
  const [flow, setFlow] = useState<StudioFlow>();
  const [name, setName] = useState('');
  const [audience, setAudience] = useState('');
  const [insert, setInsert] = useState<{ afterId: string | null }>();
  const [remove, setRemove] = useState<Step>();
  const [archive, setArchive] = useState(false);
  const [wait, setWait] = useState<Step>();
  const refresh = () => {
    result.refresh();
    activity.refresh();
  };

  useEffect(() => {
    if (!result.data) return;
    setFlow(result.data);
    setName(result.data.name);
    setAudience(result.data.audienceId);
  }, [result.data]);
  usePageTitle(flow?.name || 'Flow');

  if (result.error && !flow)
    return <LoadError error={result.error} retry={result.refresh} />;
  if (!flow) return <Pending label="Opening flow…" />;
  const frozen = flow.status === 'archived';
  const emails = flow.steps.filter((step) => step.kind === 'email');
  const outstanding =
    flow.waiting ??
    Math.max(0, flow.enrolled - flow.completed - (flow.exited ?? 0));

  async function patch(values: Partial<StudioFlow>) {
    const changed = await request<StudioFlow>(address, 'PATCH', {
      ...values,
      revision: flow?.revision,
    });
    setFlow(changed);
    setName(changed.name);
    setAudience(changed.audienceId);
    activity.refresh();
    return changed;
  }

  function shift(index: number, direction: number) {
    if (!flow) return;
    const steps = [...flow.steps];
    const [step] = steps.splice(index, 1);
    steps.splice(index + direction, 0, step);
    void action.run(
      () => patch({ steps }),
      outstanding > 0
        ? 'Step order updated. Booked waits keep their deadlines.'
        : 'Step order updated.',
    );
  }

  return (
    <>
      <Link className="text-link back-link" href="/studio/automations">
        <ArrowLeft size={16} aria-hidden="true" />
        Back to automations
      </Link>
      <PageHeading
        title={flow.name}
        actions={
          <div className="row-actions">
            <Chip state={flow.status} />
            <Button onClick={refresh}>Refresh flow</Button>
            {flow.status === 'live' && (
              <Button
                onClick={() =>
                  void action.run(
                    () => patch({ status: 'paused' }),
                    'Flow paused.',
                  )
                }
                disabled={action.busy}
              >
                <Pause size={16} aria-hidden="true" />
                Pause
              </Button>
            )}
            {['paused', 'draft'].includes(flow.status) && (
              <Button
                variant="primary"
                onClick={() =>
                  void action.run(
                    () => patch({ status: 'live' }),
                    'Flow is live.',
                  )
                }
                disabled={action.busy}
              >
                <Play size={16} aria-hidden="true" />
                {flow.status === 'paused' ? 'Resume' : 'Activate flow'}
              </Button>
            )}
            {frozen ? (
              <Button
                onClick={() =>
                  void action.run(
                    () => patch({ status: 'draft' }),
                    'Flow restored as a draft.',
                  )
                }
                disabled={action.busy}
              >
                <RotateCcw size={16} aria-hidden="true" />
                Restore to draft
              </Button>
            ) : (
              <Button
                variant="quiet"
                onClick={() => setArchive(true)}
                disabled={action.busy}
              >
                <Archive size={16} aria-hidden="true" />
                Archive
              </Button>
            )}
          </div>
        }
      />
      <Feedback error={action.error || result.error} note={action.note} />
      <Stats
        values={[
          { label: 'Enrolled', value: flow.enrolled ?? 0 },
          { label: 'Waiting', value: outstanding },
          { label: 'Completed', value: flow.completed ?? 0 },
          { label: 'Exited', value: flow.exited ?? 0 },
        ]}
      />
      <div className="flow-grid">
        <section
          className="panel flow-sequence"
          aria-labelledby="sequence-heading"
        >
          <div className="section-heading">
            <div>
              <h2 id="sequence-heading">Sequence</h2>
              <p>
                {emails.filter((item) => item.ready).length} of {emails.length}{' '}
                emails ready
              </p>
            </div>
          </div>
          <article className="flow-node">
            <span className="row-icon">
              <Zap size={17} aria-hidden="true" />
            </span>
            <div>
              <h3>Reader confirms</h3>
              <p>Triggers on eligible confirmations in this audience.</p>
            </div>
          </article>
          {!frozen && (
            <div className="flow-insert">
              <Button
                variant="quiet"
                aria-label="Insert step after confirmation trigger"
                onClick={() => setInsert({ afterId: null })}
              >
                <Plus size={15} aria-hidden="true" />
                Insert step
              </Button>
            </div>
          )}
          {flow.steps.map((step, index) => (
            <div key={step.id}>
              <article className="flow-node">
                <span className="row-icon">
                  {step.kind === 'email' ? (
                    <Mail size={17} aria-hidden="true" />
                  ) : step.kind === 'delay' ? (
                    <Clock3 size={17} aria-hidden="true" />
                  ) : (
                    <span className="node-terminal" />
                  )}
                </span>
                <div className="flow-node-text">
                  {step.kind === 'email' && step.issueId ? (
                    <StepEmail step={step} />
                  ) : (
                    <>
                      <h3>
                        {step.kind === 'delay'
                          ? 'Wait ' + duration(step.minutes ?? 1)
                          : 'End'}
                      </h3>
                      {step.kind === 'end' && (
                        <p>Marks the enrollment complete.</p>
                      )}
                    </>
                  )}
                  {step.kind !== 'end' && (
                    <small className="muted">
                      {step.waiting ?? 0} waiting · {step.sent ?? 0} sent ·{' '}
                      {step.skipped ?? 0} skipped
                    </small>
                  )}
                </div>
                {!frozen && step.kind !== 'end' && (
                  <div className="row-actions">
                    {step.kind === 'email' && (
                      <Button
                        variant="quiet"
                        onClick={() =>
                          void action.run(
                            () =>
                              patch({
                                steps: flow.steps.map((item) =>
                                  item.id === step.id
                                    ? { ...item, ready: !item.ready }
                                    : item,
                                ),
                              }),
                            step.ready
                              ? 'Email is a draft. Copies awaiting handoff will be skipped.'
                              : 'Email marked ready.',
                          )
                        }
                        disabled={action.busy}
                      >
                        {step.ready ? 'Make draft' : 'Mark ready'}
                      </Button>
                    )}
                    {step.kind === 'delay' && (
                      <Button variant="quiet" onClick={() => setWait(step)}>
                        Edit wait
                      </Button>
                    )}
                    <IconButton
                      label={'Move step ' + (index + 1) + ' up'}
                      disabled={action.busy || index === 0}
                      onClick={() => shift(index, -1)}
                    >
                      <ArrowUp size={15} />
                    </IconButton>
                    <IconButton
                      label={'Move step ' + (index + 1) + ' down'}
                      disabled={
                        action.busy ||
                        !flow.steps[index + 1] ||
                        flow.steps[index + 1].kind === 'end'
                      }
                      onClick={() => shift(index, 1)}
                    >
                      <ArrowDown size={15} />
                    </IconButton>
                    <IconButton
                      label={'Remove step ' + (index + 1)}
                      onClick={() => setRemove(step)}
                    >
                      <Trash2 size={15} />
                    </IconButton>
                  </div>
                )}
              </article>
              {!frozen && step.kind !== 'end' && (
                <div className="flow-insert">
                  <Button
                    variant="quiet"
                    aria-label={'Insert step after step ' + (index + 1)}
                    onClick={() => setInsert({ afterId: step.id })}
                  >
                    <Plus size={15} aria-hidden="true" />
                    Insert step
                  </Button>
                </div>
              )}
            </div>
          ))}
          {!flow.steps.some((step) => step.kind === 'end') && (
            <article className="flow-node">
              <span className="row-icon">
                <span className="node-terminal" />
              </span>
              <h3>End</h3>
            </article>
          )}
        </section>
        <section className="panel stack" aria-label="Flow settings">
          <h2>Flow settings</h2>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void action.run(
                () => patch({ name, audienceId: audience }),
                'Flow settings saved.',
              );
            }}
          >
            <Field label="Flow name">
              <input
                value={name}
                required
                maxLength={100}
                disabled={frozen}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field
              label="Audience"
              hint={
                flow.enrolled > 0
                  ? 'The audience is locked after the first enrollment.'
                  : undefined
              }
            >
              <select
                value={audience}
                disabled={frozen || flow.enrolled > 0}
                onChange={(event) => setAudience(event.target.value)}
              >
                {audiences.data?.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            <div>
              <Button type="submit" disabled={frozen || action.busy}>
                Save flow settings
              </Button>
            </div>
          </form>
        </section>
      </div>
      <section className="panel stack">
        <div className="section-heading">
          <h2>Enrollment activity</h2>
          <Button onClick={activity.refresh}>Refresh activity</Button>
        </div>
        {activity.error && (
          <LoadError error={activity.error} retry={activity.refresh} />
        )}
        {activity.loading && !activity.data && (
          <Pending label="Loading activity…" />
        )}
        {activity.data?.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Reader</th>
                  <th>Action</th>
                  <th>Step</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {activity.data.map((item) => (
                  <tr key={item.id}>
                    <td>{item.email}</td>
                    <td>
                      {item.action}
                      {item.detail && (
                        <small className="block-text">{item.detail}</small>
                      )}
                    </td>
                    <td>
                      {item.stepId
                        ? flow.steps.findIndex(
                            (step) => step.id === item.stepId,
                          ) + 1 || 'Removed'
                        : '—'}
                    </td>
                    <td>{dateLabel(item.at, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          activity.data && (
            <p className="muted">No enrollments have reached this flow yet.</p>
          )
        )}
      </section>
      {insert && (
        <StepModal
          onClose={() => setInsert(undefined)}
          onSubmit={async (values) => {
            const changed = await request<StudioFlow>(
              address + '/steps',
              'POST',
              { ...values, ...insert, revision: flow.revision },
            );
            if (changed.steps) setFlow(changed);
            refresh();
          }}
        />
      )}
      {wait && (
        <StepModal
          initial={wait.minutes ?? 1}
          onClose={() => setWait(undefined)}
          onSubmit={async ({ minutes }) => {
            await patch({
              steps: flow.steps.map((step) =>
                step.id === wait.id ? { ...step, minutes } : step,
              ),
            });
          }}
        />
      )}
      {remove && (
        <Confirm
          title="Remove this step?"
          action="Remove step"
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            await patch({
              steps: flow.steps.filter((step) => step.id !== remove.id),
            });
          }}
        >
          <p>Enrollments waiting on this step move forward in the sequence.</p>
        </Confirm>
      )}
      {archive && (
        <Confirm
          title="Archive this flow?"
          action="Archive flow"
          onClose={() => setArchive(false)}
          onConfirm={() => patch({ status: 'archived' })}
        >
          <p>
            Waiting readers exit this flow. You can restore it as a draft later.
          </p>
        </Confirm>
      )}
    </>
  );
}

function duration(minutes: number) {
  if (minutes % 1440 === 0)
    return minutes / 1440 + (minutes === 1440 ? ' day' : ' days');
  if (minutes % 60 === 0)
    return minutes / 60 + (minutes === 60 ? ' hour' : ' hours');
  return minutes + (minutes === 1 ? ' minute' : ' minutes');
}

function StepEmail({ step }: { step: Step }) {
  const issue = useData<Issue>(
    () => getIssue(step.issueId ?? ''),
    step.issueId,
  );
  return (
    <div className="step-email">
      <Link className="table-link" href={issuePath(step.issueId ?? '')}>
        {issue.data?.subject || 'Flow email'}{' '}
        <ArrowRight size={14} aria-hidden="true" />
      </Link>
      <Chip state={step.ready ? 'ready' : 'draft'} />
    </div>
  );
}

function StepModal({
  initial,
  onClose,
  onSubmit,
}: {
  initial?: number;
  onClose: () => void;
  onSubmit: (value: {
    kind: 'email' | 'delay';
    minutes?: number;
  }) => Promise<unknown>;
}) {
  const action = useAction();
  const [kind, setKind] = useState<'email' | 'delay'>(
    initial !== undefined ? 'delay' : 'email',
  );
  const [unit, setUnit] = useState(
    initial && initial % 1440 === 0
      ? 1440
      : initial && initial % 60 === 0
        ? 60
        : 1,
  );
  const [length, setLength] = useState(initial ? String(initial / unit) : '1');
  return (
    <Modal
      title={initial !== undefined ? 'Edit wait' : 'Insert a step'}
      onClose={onClose}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const minutes = Number(length) * unit;
            if (
              kind === 'delay' &&
              (!Number.isSafeInteger(minutes) ||
                minutes < 1 ||
                minutes > 525600)
            )
              throw new Error('Choose a wait from one minute to 365 days.');
            await onSubmit({
              kind,
              minutes: kind === 'delay' ? minutes : undefined,
            });
            onClose();
          });
        }}
      >
        {initial === undefined && (
          <Field label="Step type">
            <select
              value={kind}
              onChange={(event) =>
                setKind(event.target.value as 'email' | 'delay')
              }
            >
              <option value="email">Email</option>
              <option value="delay">Wait</option>
            </select>
          </Field>
        )}
        {kind === 'delay' && (
          <div className="form-grid">
            <Field label="Wait length">
              <input
                required
                min={1}
                type="number"
                value={length}
                onChange={(event) => setLength(event.target.value)}
              />
            </Field>
            <Field label="Time unit">
              <select
                value={unit}
                onChange={(event) => setUnit(Number(event.target.value))}
              >
                <option value={1}>Minutes</option>
                <option value={60}>Hours</option>
                <option value={1440}>Days</option>
              </select>
            </Field>
          </div>
        )}
        <Feedback error={action.error} />
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={action.busy}>
            {initial !== undefined ? 'Save wait' : 'Insert step'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
