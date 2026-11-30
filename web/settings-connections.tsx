import { useState } from 'react';
import type { ProviderConnections } from '../shared/model';
import { useWorkspaceApi } from './api';
import { invalidateStudioRead } from './studio-cache';
import { useWorkspace } from './workspace';
import { Button, Chip, Confirm, Feedback, Field, type useAction } from './ui';

export const connectionPath = '/api/settings/connections';
type ConnectionProps = {
  connections: ProviderConnections;
  refresh: () => void;
  editing: boolean;
  job: ReturnType<typeof useAction>;
  onEdit: () => void;
  onConnected: () => void;
};

export function OpenAIConnection({
  connections,
  refresh,
  editing,
  job,
  onEdit,
  onConnected,
  onDisconnected,
}: ConnectionProps & { onDisconnected: () => void }) {
  const { id } = useWorkspace();
  const { request } = useWorkspaceApi();
  const [key, setKey] = useState('');
  const [model, setModel] = useState(connections.openai.model);
  const [confirm, setConfirm] = useState(false);
  const { source } = connections.openai;
  const reload = () => {
    invalidateStudioRead(id, 'settings');
    refresh();
  };
  if (source === 'installation')
    return <p className="muted">Managed by your installation</p>;
  if (!connections.available)
    return (
      <p className="muted">
        Ask your installation administrator to enable workspace connections.
      </p>
    );
  return (
    <>
      {editing ? (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void job.run(async () => {
              await request(connectionPath + '/openai', 'PUT', { key, model });
              setKey('');
              onConnected();
              reload();
            }, 'Connection verified.');
          }}
        >
          <fieldset className="plain-fieldset stack" disabled={job.busy}>
            <Field label="OpenAI project key">
              <input
                type="password"
                required
                autoFocus
                autoComplete="new-password"
                maxLength={503}
                value={key}
                onChange={(event) => setKey(event.target.value)}
              />
            </Field>
            <a
              className="text-link"
              href="https://platform.openai.com/api-keys"
              target="_blank"
              rel="noreferrer"
            >
              Create a project key
            </a>
            <Field label="Model">
              <input
                required
                maxLength={100}
                value={model}
                onChange={(event) => setModel(event.target.value)}
              />
            </Field>
            <div className="row-actions">
              <Button variant="primary" type="submit">
                {job.busy ? 'Testing…' : 'Test and connect'}
              </Button>
            </div>
          </fieldset>
        </form>
      ) : (
        source === 'studio' && (
          <div className="row-actions">
            <Button
              onClick={() => {
                setModel(connections.openai.model);
                job.setError('');
                job.setNote('');
                onEdit();
              }}
            >
              {connections.openai.needsReconnect
                ? 'Reconnect OpenAI'
                : 'Replace key'}
            </Button>
            <Button variant="quiet" onClick={() => setConfirm(true)}>
              Disconnect
            </Button>
          </div>
        )
      )}
      <Feedback error={job.error} note={job.note} />
      {confirm && (
        <Confirm
          title="Disconnect OpenAI?"
          action="Disconnect"
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            await request(connectionPath + '/openai', 'DELETE');
            job.setNote('');
            reload();
            onDisconnected();
          }}
        >
          <p>The assistant will be unavailable in this workspace.</p>
        </Confirm>
      )}
    </>
  );
}

export function ResendConnection({
  connections,
  refresh,
  sender,
  editing,
  job,
  onEdit,
  onConnected,
}: ConnectionProps & { sender: string }) {
  const { id } = useWorkspace();
  const { request } = useWorkspaceApi();
  const { resend } = connections;
  const [key, setKey] = useState('');
  const [email, setEmail] = useState(sender);
  const afterTest = () => {
    invalidateStudioRead(id, 'settings');
    invalidateStudioRead(id, 'senderDomains', true);
    refresh();
  };
  const labels = {
    sending: 'Sending test…',
    accepted: 'Accepted by Resend',
    delivered: 'Delivery confirmed',
    failed: 'Test failed',
    unconfirmed: 'Test unconfirmed',
  };
  return (
    <div className="stack">
      {resend.source === 'installation' && (
        <p className="muted">Managed by your installation</p>
      )}
      {editing && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void job.run(async () => {
              await request(connectionPath + '/resend', 'PUT', { key, email });
              setKey('');
              onConnected();
              afterTest();
            });
          }}
        >
          <fieldset className="plain-fieldset stack" disabled={job.busy}>
            <div className="row-actions">
              <a
                className="text-link"
                href="https://resend.com/domains"
                target="_blank"
                rel="noreferrer"
              >
                Verify domain in Resend
              </a>
              <a
                className="text-link"
                href="https://resend.com/api-keys"
                target="_blank"
                rel="noreferrer"
              >
                Create a sending key
              </a>
            </div>
            <Field label="Resend API key">
              <input
                type="password"
                required
                autoFocus
                autoComplete="new-password"
                maxLength={253}
                value={key}
                onChange={(event) => setKey(event.target.value)}
              />
            </Field>
            <Field label="Sender email">
              <input
                type="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <p className="muted">
              Use a sending-only key for this domain. The test goes to your
              sign-in email.
            </p>
            <div className="row-actions">
              <Button type="submit" variant="primary">
                {job.busy ? 'Sending…' : 'Connect and send test'}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
      {!editing && resend.source && (
        <div className="row-actions">
          {connections.available && resend.source === 'studio' && (
            <Button
              onClick={() => {
                setEmail(sender);
                job.setError('');
                job.setNote('');
                onEdit();
              }}
            >
              {resend.needsReconnect ? 'Reconnect Resend' : 'Replace key'}
            </Button>
          )}
          {!resend.needsReconnect && (
            <Button
              variant="quiet"
              disabled={job.busy}
              onClick={() => {
                void job.run(async () => {
                  try {
                    await request(connectionPath + '/resend/test', 'POST');
                  } finally {
                    refresh();
                  }
                });
              }}
            >
              Send test to me
            </Button>
          )}
        </div>
      )}
      {!connections.available && !resend.source && (
        <p className="muted">
          Ask your installation administrator to enable workspace connections.
        </p>
      )}
      {!editing && resend.test && (
        <div className="row-actions">
          <Chip
            state={
              resend.test === 'delivered'
                ? 'ready'
                : resend.test === 'failed' || resend.test === 'unconfirmed'
                  ? 'warning'
                  : 'pending'
            }
          >
            {labels[resend.test]}
          </Chip>
          {(resend.test === 'accepted' ||
            resend.test === 'unconfirmed' ||
            resend.test === 'sending') && (
            <Button variant="quiet" disabled={job.busy} onClick={refresh}>
              Check delivery status
            </Button>
          )}
        </div>
      )}
      <Feedback error={job.error} note={job.note} />
    </div>
  );
}
