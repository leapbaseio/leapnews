import { useState } from 'react';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { globalApi, globalRequest } from './api';
import {
  Button,
  Confirm,
  Feedback,
  Field,
  LoadError,
  Pending,
  StudioWordmark,
  useAction,
  useData,
} from './ui';

const endpoint = '/api/studio/passkeys';

function checkBrowser() {
  if (!window.isSecureContext || !browserSupportsWebAuthn())
    throw new Error(
      'Open the studio in a browser that supports passkeys, using HTTPS or localhost.',
    );
}

function deviceError(error: unknown) {
  if (error instanceof Error && error.name === 'NotAllowedError')
    return new Error(
      'The passkey prompt closed or no matching passkey was available. Try again or choose another device.',
    );
  return error;
}

async function register(name: string) {
  checkBrowser();
  const optionsJSON =
    await globalRequest<PublicKeyCredentialCreationOptionsJSON>(
      endpoint + '/register/options',
      'POST',
      {},
    );
  let response;
  try {
    response = await startRegistration({ optionsJSON });
  } catch (error) {
    throw deviceError(error);
  }
  await globalRequest(endpoint + '/register', 'POST', { response, name });
}

async function signIn() {
  checkBrowser();
  const optionsJSON =
    await globalRequest<PublicKeyCredentialRequestOptionsJSON>(
      endpoint + '/sign-in/options',
      'POST',
      {},
    );
  let response;
  try {
    response = await startAuthentication({ optionsJSON });
  } catch (error) {
    throw deviceError(error);
  }
  await globalRequest(endpoint + '/sign-in', 'POST', { response });
}

export function StudioSignIn() {
  const job = useAction();
  const [value, setValue] = useState('');
  const path = location.pathname;
  const setup = path === '/sign-in/setup';
  const confirm = path === '/sign-in/confirm';
  const enroll = path === '/sign-in/passkey';
  const title = setup
    ? 'Set up studio access'
    : confirm
      ? 'Check your email'
      : enroll
        ? 'Create your passkey'
        : 'Sign in to LeapNews';
  return (
    <main className="studio-sign-in">
      <StudioWordmark />
      <section className="panel stack">
        <h1>{title}</h1>
        {setup && <p>Use the email address invited to the studio.</p>}
        {confirm && <p>Enter the setup code from your invitation or email.</p>}
        {enroll && (
          <p>Use your device or password manager to sign in to the studio.</p>
        )}
        <Feedback error={job.error} note={job.note} />
        {setup || confirm ? (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void job.run(async () => {
                if (confirm) {
                  await globalRequest('/api/studio/confirm', 'POST', {
                    token: value.trim().toUpperCase(),
                  });
                  location.replace('/sign-in/passkey');
                } else {
                  await globalRequest('/api/studio/sign-in', 'POST', {
                    email: value.trim(),
                  });
                  location.assign('/sign-in/confirm');
                }
              });
            }}
          >
            <Field label={confirm ? 'Setup code' : 'Work email'}>
              <input
                type={confirm ? 'text' : 'email'}
                autoComplete={confirm ? 'one-time-code' : 'email'}
                minLength={confirm ? 12 : undefined}
                maxLength={confirm ? 12 : 254}
                required
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            </Field>
            <div>
              <Button type="submit" variant="primary" disabled={job.busy}>
                {confirm ? 'Verify email' : 'Send setup code'}
              </Button>
            </div>
          </form>
        ) : (
          <div>
            <Button
              variant="primary"
              disabled={job.busy}
              onClick={() =>
                void job.run(async () => {
                  if (enroll) await register('First passkey');
                  else await signIn();
                  location.replace('/studio');
                })
              }
            >
              {job.busy
                ? 'Waiting for your device…'
                : enroll
                  ? 'Create passkey'
                  : 'Sign in with a passkey'}
            </Button>
          </div>
        )}
        {path === '/sign-in' && (
          <a className="text-link" href="/sign-in/setup">
            Set up my first passkey
          </a>
        )}
        {setup && (
          <a className="text-link" href="/sign-in/confirm">
            I have a setup code
          </a>
        )}
        {confirm && (
          <a className="text-link" href="/sign-in/setup">
            Request a new code
          </a>
        )}
        {enroll && (
          <div>
            <Button
              variant="quiet"
              disabled={job.busy}
              onClick={() =>
                void job.run(async () => {
                  await globalRequest('/api/studio/sign-out', 'POST');
                  location.replace('/sign-in');
                })
              }
            >
              Start over
            </Button>
          </div>
        )}
        {path !== '/sign-in' && !enroll && (
          <a className="text-link" href="/sign-in">
            Back to sign-in
          </a>
        )}
      </section>
    </main>
  );
}

type AccountPasskey = { id: string; name: string | null };
export function PasskeySettings() {
  const keys = useData(() => globalApi<AccountPasskey[]>(endpoint));
  const job = useAction();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [remove, setRemove] = useState<AccountPasskey>();
  return (
    <section
      className="settings-account-workspaces stack"
      aria-label="Passkeys"
    >
      <div className="settings-list-row">
        <h3>Passkeys</h3>
        {!adding && (
          <Button disabled={job.busy} onClick={() => setAdding(true)}>
            Add backup passkey
          </Button>
        )}
      </div>
      <Feedback note={job.note} error={job.error} />
      {keys.error && <LoadError error={keys.error} retry={keys.refresh} />}
      {keys.loading && !keys.data && <Pending label="Loading passkeys…" />}
      {keys.data && (
        <ul className="settings-members">
          {keys.data.map((key) => (
            <li className="settings-list-row" key={key.id}>
              <span>{key.name || 'Passkey'}</span>
              {(keys.data?.length ?? 0) > 1 && (
                <Button variant="quiet" onClick={() => setRemove(key)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <form
          className="settings-edit stack"
          onSubmit={(event) => {
            event.preventDefault();
            void job.run(async () => {
              await register(name.trim());
              setAdding(false);
              setName('');
              keys.refresh();
            }, 'Backup passkey added.');
          }}
        >
          <Field label="Passkey name">
            <input
              autoFocus
              required
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Backup security key"
            />
          </Field>
          <div className="row-actions">
            <Button
              type="submit"
              variant="primary"
              disabled={!name.trim() || job.busy}
            >
              Create backup passkey
            </Button>
            <Button disabled={job.busy} onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {remove && (
        <Confirm
          title="Remove this passkey?"
          action="Remove passkey"
          onClose={() => setRemove(undefined)}
          onConfirm={async () => {
            await globalRequest(
              endpoint + '/' + encodeURIComponent(remove.id),
              'DELETE',
            );
            keys.refresh();
          }}
        >
          <p>You’ll use another passkey to sign in.</p>
        </Confirm>
      )}
    </section>
  );
}
