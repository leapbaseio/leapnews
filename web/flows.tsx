import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useInteractOutside } from 'react-aria/useInteractOutside';
import { Button as MenuButton } from 'react-aria-components/Button';
import {
  MenuTrigger,
  Popover,
  Menu,
  MenuItem,
} from 'react-aria-components/Menu';
import {
  Check,
  Clock3,
  Cog,
  Flag,
  Mail,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Zap,
} from 'lucide-react';
import type { Flow, FlowStep } from '../shared/model';
import { welcomeSeries } from '../shared/welcome-series';
import { ApiError, dateLabel, localPath, useWorkspaceApi } from './api';
import { flowPath, issuePath } from './publication';
import { usePageDetail } from './breadcrumbs';
import { useStudioData } from './studio-data';
import { Select, Option } from './select';
import {
  AddButton,
  Button,
  Chip,
  Confirm,
  Empty,
  Feedback,
  Link,
  LoadError,
  Modal,
  Pending,
  Stats,
  useWorkspaceNavigate,
  useAction,
  useData,
} from './ui';
import './flows.css';

type Step = FlowStep & {
  emailSubject?: string;
  emailProblem?: string | null;
  waiting?: number;
  sent?: number;
  skipped?: number;
};
type StudioFlow = Omit<Flow, 'steps'> & {
  steps: Step[];
  revision: number;
  waiting: number;
  exited: number;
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

function trigger(name?: string) {
  return name
    ? 'When someone subscribes to ' + name
    : 'When someone subscribes';
}

function duration(minutes: number) {
  const [amount, unit] =
    minutes % 1440 === 0
      ? [minutes / 1440, 'day']
      : minutes % 60 === 0
        ? [minutes / 60, 'hour']
        : [minutes, 'minute'];
  return amount + ' ' + unit + (amount === 1 ? '' : 's');
}

export function Automations() {
  const { api } = useWorkspaceApi();
  const flows = useData(() => api<StudioFlow[]>('/api/flows'));
  const audiences = useStudioData('audiences');
  const [starting, setStarting] = useState(false);
  return (
    <div className="automation-page">
      <header className="automation-header">
        <div>
          <h1>Automations</h1>
          <p>Send a series of emails when someone subscribes.</p>
        </div>
        <AddButton onClick={() => setStarting(true)}>New automation</AddButton>
      </header>
      <div className="automation-list">
        {flows.error && <LoadError error={flows.error} retry={flows.refresh} />}
        {audiences.error && (
          <LoadError error={audiences.error} retry={audiences.refresh} />
        )}
        {flows.loading && !flows.data && (
          <Pending label="Loading automations…" />
        )}
        {flows.data?.length === 0 && (
          <Empty
            title="No automations yet"
            description="Welcome new subscribers with a series of emails."
          >
            <AddButton onClick={() => setStarting(true)}>
              New automation
            </AddButton>
          </Empty>
        )}
        {!!flows.data?.length && (
          <ul>
            {flows.data.map((flow) => (
              <li key={flow.id}>
                <Link className="automation-list-row" href={flowPath(flow.id)}>
                  <span className="automation-symbol lightning">
                    <Zap size={17} />
                  </span>
                  <span>
                    <strong>{flow.name}</strong>
                    <small>
                      {trigger(
                        audiences.data?.find((a) => a.id === flow.audienceId)
                          ?.name,
                      )}
                      {flow.waiting > 0 && ' · ' + flow.waiting + ' waiting'}
                      {flow.completed > 0 &&
                        ' · ' + flow.completed + ' completed'}
                    </small>
                  </span>
                  <Chip state={flow.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {starting && (
        <NewFlow onClose={() => setStarting(false)} onCreated={flows.refresh} />
      )}
    </div>
  );
}

function NewFlow({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const navigate = useWorkspaceNavigate();
  const { request } = useWorkspaceApi();
  const audiences = useStudioData('audiences');
  const settings = useStudioData('settings');
  const [audience, setAudience] = useState('');
  const [starter, setStarter] = useState<'welcome' | 'blank'>('welcome');
  const action = useAction();
  const lists = audiences.data ?? [];
  const selected =
    lists.find(
      (a) => a.id === (audience || settings.data?.defaultAudienceId),
    ) ?? (settings.data ? lists[0] : undefined);
  return (
    <Modal
      title="New automation"
      className="automation-library"
      onClose={onClose}
    >
      <p>Choose a starting point and the audience that will enter.</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!selected) return;
          void action.run(async () => {
            const flow = await request<StudioFlow>('/api/flows', 'POST', {
              starter: starter === 'welcome' ? 'welcome-outline' : 'blank',
              audienceId: selected.id,
              name: starter === 'welcome' ? 'Welcome series' : 'New automation',
            });
            onCreated();
            navigate(flowPath(flow.id));
          });
        }}
      >
        <div className="automation-library-grid">
          <div className="stack">
            <fieldset className="automation-start" disabled={action.busy}>
              <legend className="sr-only">Starting point</legend>
              {(['welcome', 'blank'] as const).map((kind) => (
                <label key={kind} className={starter === kind ? 'chosen' : ''}>
                  <input
                    type="radio"
                    name="starter"
                    className="sr-only"
                    value={kind}
                    checked={starter === kind}
                    onChange={() => setStarter(kind)}
                  />
                  <strong>
                    {kind === 'welcome' ? 'Welcome series' : 'Build your own'}
                  </strong>
                  <small>
                    {kind === 'welcome'
                      ? 'Three emails over the first week.'
                      : 'Start with a trigger and add your own steps.'}
                  </small>
                </label>
              ))}
            </fieldset>
            <Select
              label="Who enters"
              value={selected?.id ?? ''}
              onChange={setAudience}
              disabled={action.busy || !lists.length}
              hint="Readers enter when they confirm their subscription."
            >
              {lists.map((a) => (
                <Option key={a.id} value={a.id}>
                  {a.name}
                </Option>
              ))}
            </Select>
            {audiences.error && (
              <LoadError error={audiences.error} retry={audiences.refresh} />
            )}
            {settings.error && !settings.data && (
              <LoadError error={settings.error} retry={settings.refresh} />
            )}
          </div>
          <div className="automation-preview" aria-label="Sequence preview">
            <span>
              <Zap />
              {trigger(selected?.name)}
            </span>
            {starter === 'welcome' ? (
              welcomeSeries.map((note) => (
                <Fragment key={note.subject}>
                  {note.waitDays > 0 && (
                    <small>
                      <Clock3 />
                      Wait {duration(note.waitDays * 1440)}
                    </small>
                  )}
                  <span>
                    <Mail />
                    {note.subject}
                  </span>
                </Fragment>
              ))
            ) : (
              <small>Add emails and waits here</small>
            )}
            <small>
              <Flag />
              End
            </small>
          </div>
        </div>
        <Feedback error={action.error} />
        <div className="automation-footer">
          <Button onClick={onClose}>{action.busy ? 'Close' : 'Cancel'}</Button>
          <Button
            variant="primary"
            type="submit"
            disabled={action.busy || !selected}
          >
            Create automation
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ActionMenu({
  label,
  trigger,
  buttonClass = 'automation-menu-trigger',
  children,
  disabled,
}: {
  label: string;
  trigger?: ReactNode;
  buttonClass?: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const popover = useRef<HTMLDivElement>(null);
  useInteractOutside({
    ref: popover,
    isDisabled: !open,
    onInteractOutside: () => {
      // A tap opens the trigger on release. Finish that press before dismissing.
      requestAnimationFrame(() => setOpen(false));
    },
  });
  return (
    <MenuTrigger isOpen={open} onOpenChange={setOpen}>
      <MenuButton
        className={buttonClass}
        aria-label={label}
        isDisabled={disabled}
      >
        {trigger ?? <MoreHorizontal size={16} aria-hidden="true" />}
      </MenuButton>
      <Popover
        ref={popover}
        isNonModal
        placement="bottom end"
        className="control-popover automation-menu"
      >
        <Menu aria-label={label}>{children}</Menu>
      </Popover>
    </MenuTrigger>
  );
}

function WaitEditor({
  minutes,
  busy,
  onSave,
}: {
  minutes: number;
  busy: boolean;
  onSave: (minutes: number) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [unit, setUnit] = useState(1);
  const [length, setLength] = useState('');
  if (!editing)
    return (
      <button
        type="button"
        className="automation-wait"
        disabled={busy}
        onClick={() => {
          const scale =
            minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1;
          setUnit(scale);
          setLength(String(minutes / scale));
          setEditing(true);
        }}
      >
        <Clock3 size={14} />
        Wait {duration(minutes)}
      </button>
    );
  return (
    <form
      className="automation-wait-form"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setEditing(false);
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onSave(Number(length) * unit)) setEditing(false);
      }}
    >
      <input
        aria-label="Wait length"
        type="number"
        min={1}
        max={Math.floor(525600 / unit)}
        required
        autoFocus
        value={length}
        onChange={(e) => setLength(e.target.value)}
      />
      <select
        aria-label="Time unit"
        value={unit}
        onChange={(e) => setUnit(Number(e.target.value))}
      >
        <option value={1}>Minutes</option>
        <option value={60}>Hours</option>
        <option value={1440}>Days</option>
      </select>
      <Button type="submit" disabled={busy}>
        Save
      </Button>
      <Button variant="quiet" onClick={() => setEditing(false)}>
        Cancel
      </Button>
    </form>
  );
}

export function FlowEditor({ id }: { id: string }) {
  const { api, request } = useWorkspaceApi();
  const address = pathFor(id);
  const result = useData(() => api<StudioFlow>(address), id);
  const { refresh } = result;
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  const flow = result.data;
  const audiences = useStudioData('audiences');
  const action = useAction();
  const [name, setName] = useState<string | null>(null);
  const [remove, setRemove] = useState<Step>();
  const [archive, setArchive] = useState(false);
  const [activity, setActivity] = useState(false);
  usePageDetail({ title: flow?.name || 'Automation' });
  if (!flow)
    return result.error ? (
      <LoadError error={result.error} retry={result.refresh} />
    ) : (
      <Pending label="Opening automation…" />
    );
  const frozen = flow.status === 'archived';
  const emails = flow.steps.filter((s) => s.kind === 'email');
  const enabled = emails.filter((s) => s.ready);
  const block = enabled.length
    ? ''
    : emails.length
      ? 'Set an email live before turning this on.'
      : 'Add an email before turning this on.';
  const list = audiences.data?.find((a) => a.id === flow.audienceId);
  async function write(path: string, method: string, body: object) {
    try {
      const changed = await request<StudioFlow>(path, method, {
        ...body,
        revision: flow?.revision,
      });
      result.replaceData(changed);
      return changed;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) result.refresh();
      throw error;
    }
  }
  const patch = (body: object) => write(address, 'PATCH', body);
  const update = (body: object) => action.run(() => patch(body));
  const steps = flow.steps;
  function add(afterId: string | null) {
    if (frozen)
      return <div className="automation-connector" aria-hidden="true" />;
    const insert = (kind: string) =>
      void action.run(() =>
        write(address + '/steps', 'POST', { afterId, kind }),
      );
    return (
      <div className="automation-connector">
        <ActionMenu
          label="Add a step here"
          buttonClass="automation-menu-trigger add-step"
          trigger={<Plus size={14} aria-hidden="true" />}
          disabled={action.busy}
        >
          <MenuItem onAction={() => insert('email')}>Email</MenuItem>
          <MenuItem onAction={() => insert('delay')}>Wait</MenuItem>
        </ActionMenu>
      </div>
    );
  }
  function move(index: number, delta: number) {
    const changed = [...steps];
    const [step] = changed.splice(index, 1);
    changed.splice(index + delta, 0, step);
    void update({ steps: changed });
  }
  function toggle(step: Step) {
    void update({
      steps: steps.map((s) =>
        s.id === step.id ? { ...s, ready: !s.ready } : s,
      ),
    });
  }
  function options(step: Step, index: number) {
    if (frozen) return null;
    return (
      <ActionMenu label="Step options" disabled={action.busy}>
        {step.kind === 'email' && step.ready && (
          <MenuItem onAction={() => toggle(step)}>Set to draft</MenuItem>
        )}
        {index > 0 && (
          <MenuItem onAction={() => move(index, -1)}>Move up</MenuItem>
        )}
        {index < steps.length - 2 && (
          <MenuItem onAction={() => move(index, 1)}>Move down</MenuItem>
        )}
        <MenuItem onAction={() => setRemove(step)}>Remove</MenuItem>
      </ActionMenu>
    );
  }
  const rename = async () => {
    const next = name?.trim();
    if (!next || next === flow.name || (await update({ name: next })))
      setName(null);
  };
  let elapsed = 0;
  return (
    <div className="automation-page">
      <header className="automation-toolbar">
        {name === null ? (
          <h1>{flow.name}</h1>
        ) : (
          <input
            className="automation-name"
            autoFocus
            readOnly={action.busy}
            aria-label="Automation name"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setName(null);
            }}
          />
        )}
        <Chip state={flow.status} />
        <div className="automation-tools">
          {!frozen && (
            <Button
              variant={flow.status === 'live' ? 'secondary' : 'primary'}
              disabled={
                action.busy ||
                (flow.status !== 'live' &&
                  (!!block || enabled.some((s) => s.emailProblem)))
              }
              onClick={() =>
                void update({
                  status: flow.status === 'live' ? 'paused' : 'live',
                })
              }
            >
              {flow.status !== 'live' && <Play size={14} />}
              {flow.status === 'live'
                ? 'Pause'
                : flow.status === 'paused'
                  ? 'Resume'
                  : 'Turn on'}
            </Button>
          )}
          <ActionMenu
            label="Actions"
            buttonClass="button button--secondary"
            trigger={
              <>
                <Cog size={16} aria-hidden="true" />
                Actions
              </>
            }
            disabled={action.busy}
          >
            {!frozen && (
              <MenuItem onAction={() => setName(flow.name)}>
                Edit title
              </MenuItem>
            )}
            {frozen ? (
              <MenuItem onAction={() => void update({ status: 'draft' })}>
                Restore to draft
              </MenuItem>
            ) : (
              <MenuItem onAction={() => setArchive(true)}>Archive</MenuItem>
            )}
          </ActionMenu>
        </div>
      </header>
      <section className="automation-sequence" aria-label="Sequence">
        <Feedback error={action.error || result.error} />
        {flow.status === 'live' && (
          <p className="automation-notice">
            Changes apply immediately. Readers already waiting keep their
            scheduled time.
          </p>
        )}
        {block && !frozen && (
          <p className="automation-notice">
            {flow.status === 'live'
              ? 'This automation is live with no enabled emails.'
              : block}
          </p>
        )}
        <article className="automation-card">
          <span className="automation-symbol">
            <Zap size={17} />
          </span>
          <div>
            <small>Trigger</small>
            <strong>{trigger(list?.name)}</strong>
            {!frozen && !flow.enrolled && (audiences.data?.length ?? 0) > 1 && (
              <Select
                aria-label="List"
                disabled={action.busy}
                value={flow.audienceId}
                onChange={(audienceId) => void update({ audienceId })}
              >
                {audiences.data?.map((a) => (
                  <Option key={a.id} value={a.id}>
                    {a.name}
                  </Option>
                ))}
              </Select>
            )}
            <small>
              Each reader enters once, when they confirm.
              {flow.enrolled > 0 && ' The audience is fixed after enrollment.'}
            </small>
            {flow.enrolled > 0 && (
              <div className="row-actions">
                <Button
                  onClick={() => {
                    refresh();
                    setActivity(true);
                  }}
                >
                  View enrollment activity
                </Button>
              </div>
            )}
            {audiences.error && (
              <LoadError error={audiences.error} retry={audiences.refresh} />
            )}
          </div>
        </article>
        {add(null)}
        {steps.map((step, index) => {
          if (step.kind === 'end') return null;
          if (step.kind === 'delay') elapsed += step.minutes ?? 0;
          return (
            <Fragment key={step.id}>
              {step.kind === 'delay' ? (
                <article className="automation-wait-row">
                  {frozen ? (
                    <span className="automation-wait">
                      <Clock3 size={14} />
                      Wait {duration(step.minutes ?? 1)}
                    </span>
                  ) : (
                    <WaitEditor
                      minutes={step.minutes ?? 1}
                      busy={action.busy}
                      onSave={(minutes) =>
                        update({
                          steps: steps.map((s) =>
                            s.id === step.id ? { ...s, minutes } : s,
                          ),
                        })
                      }
                    />
                  )}
                  {options(step, index)}
                </article>
              ) : (
                <>
                  <article className="automation-card">
                    <span className="automation-symbol mail">
                      <Mail size={17} />
                    </span>
                    <div>
                      <div className="automation-card-title">
                        <strong>{step.emailSubject || 'Untitled email'}</strong>
                        {!step.ready && <Chip state="draft" />}
                        {options(step, index)}
                      </div>
                      <small
                        className={
                          step.emailProblem
                            ? 'automation-problem'
                            : step.ready
                              ? 'automation-ready'
                              : ''
                        }
                      >
                        {step.emailProblem ||
                          (!step.ready ? (
                            'Skipped until you set it live.'
                          ) : (
                            <>
                              <Check size={13} /> Ready to send
                            </>
                          ))}
                      </small>
                      {(!!step.sent || !!step.waiting || !!step.skipped) && (
                        <small>
                          {step.sent ?? 0} sent · {step.waiting ?? 0} waiting
                          {step.skipped
                            ? ' · ' + step.skipped + ' skipped'
                            : ''}
                        </small>
                      )}
                      <div className="row-actions">
                        {step.issueId && (
                          <Link
                            className="button button--secondary"
                            href={issuePath(step.issueId)}
                          >
                            <Pencil size={14} />
                            Edit email
                          </Link>
                        )}
                        {!frozen && !step.ready && (
                          <Button
                            variant="primary"
                            disabled={action.busy || !!step.emailProblem}
                            onClick={() => toggle(step)}
                          >
                            Set live
                          </Button>
                        )}
                      </div>
                    </div>
                  </article>
                  <small className="automation-day">
                    <Zap size={12} />
                    {elapsed === 0
                      ? 'Day 0, when they subscribe'
                      : elapsed % 1440 === 0
                        ? 'Day ' + elapsed / 1440
                        : duration(elapsed) + ' after they subscribe'}
                  </small>
                </>
              )}
              {add(step.id)}
            </Fragment>
          );
        })}
        <span className="automation-end">
          <Flag size={13} />
          End
        </span>
      </section>
      {activity && <Activity flow={flow} onClose={() => setActivity(false)} />}
      {remove && (
        <Confirm
          title="Remove this step?"
          action="Remove step"
          onClose={() => setRemove(undefined)}
          onConfirm={() =>
            patch({ steps: steps.filter((s) => s.id !== remove.id) })
          }
        >
          <p>
            {remove.kind === 'email' && 'Its email will also be removed. '}
            Readers waiting here move to the next step.
          </p>
        </Confirm>
      )}
      {archive && (
        <Confirm
          title="Archive this automation?"
          action="Archive"
          onClose={() => setArchive(false)}
          onConfirm={() => patch({ status: 'archived' })}
        >
          <p>
            Waiting readers exit the automation. You can restore it as a draft
            later.
          </p>
        </Confirm>
      )}
    </div>
  );
}

function Activity({
  flow,
  onClose,
}: {
  flow: StudioFlow;
  onClose: () => void;
}) {
  const { api } = useWorkspaceApi();
  const events = useData(
    () => api<FlowEvent[]>(pathFor(flow.id) + '/activity'),
    flow.id,
  );
  return (
    <Modal title="Enrollment activity" wide onClose={onClose}>
      <Stats
        values={[
          { label: 'Enrolled', value: flow.enrolled },
          { label: 'Waiting', value: flow.waiting },
          { label: 'Completed', value: flow.completed },
          { label: 'Exited', value: flow.exited },
        ]}
      />
      {events.error && (
        <LoadError error={events.error} retry={events.refresh} />
      )}
      {events.loading && <Pending label="Loading activity…" />}
      {events.data?.length === 0 && (
        <p>No readers have entered this automation.</p>
      )}
      {!!events.data?.length && (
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
              {events.data.map((event) => (
                <tr key={event.id}>
                  <td>{event.email}</td>
                  <td>
                    {event.action}
                    <small className="block-text">{event.detail}</small>
                  </td>
                  <td>
                    {event.stepId
                      ? flow.steps.findIndex((s) => s.id === event.stepId) +
                          1 || 'Removed'
                      : '—'}
                  </td>
                  <td>{dateLabel(event.at, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
