import { useEffect, useState } from 'react';
import { safeUrl } from '../shared/email';
import { Button, Field, useAction } from './ui';
import type { StudioSettings } from './studio-cache';
import { same, useWorkspaceApi } from './api';
import {
  SettingsSection,
  SettingsActions,
  useSaveSettings,
} from './settings-ui';

type LogoSource = 'url' | 'upload';

function storedLogoSource(logo: string): LogoSource {
  return /^(?:\/p\/[a-z][a-z0-9]*)?\/media\//.test(logo) ? 'upload' : 'url';
}

function editValues(settings: StudioSettings) {
  return {
    publication: settings.publication,
    logo: settings.logo ?? '',
    footer: settings.footer,
  };
}

export function PublicationSettings({
  settings,
}: {
  settings: StudioSettings;
}) {
  const save = useSaveSettings();
  const { api } = useWorkspaceApi();
  const job = useAction();
  const [base, setBase] = useState(() => editValues(settings));
  const [values, setValues] = useState(base);
  const [logoSource, setLogoSource] = useState<LogoSource>();
  const [logoFile, setLogoFile] = useState<File>();
  const [logoPreview, setLogoPreview] = useState('');
  const [fileVersion, setFileVersion] = useState(0);
  const latest = editValues(settings);
  const dirty = !!logoFile || !same(base, values);
  const current = dirty ? values : latest;
  const source = logoSource ?? storedLogoSource(current.logo);
  const visibleLogo =
    (logoFile && logoPreview) ||
    safeUrl(
      source === 'url' && current.logo !== latest.logo
        ? undefined
        : current.logo,
      undefined,
      true,
    );

  useEffect(() => {
    if (!logoFile) {
      setLogoPreview('');
      return;
    }
    const url = URL.createObjectURL(logoFile);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  const update = (patch: Partial<typeof values>) => {
    if (!dirty) setBase(latest);
    setValues({ ...current, ...patch });
    job.setNote('');
  };
  const selectLogoSource = (next: LogoSource) => {
    if (next === source) return;
    if (dirty && values.logo !== base.logo) update({ logo: base.logo });
    setLogoFile(undefined);
    setLogoSource(next);
  };
  const reset = (snapshot: typeof base) => {
    setLogoSource(undefined);
    setBase(snapshot);
    setValues(snapshot);
    setLogoFile(undefined);
    setFileVersion((version) => version + 1);
  };

  return (
    <form
      aria-label="Publication settings"
      className="settings-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!dirty) return;
        void job.run(async () => {
          const patch: Partial<StudioSettings> = {};
          if (values.publication !== base.publication)
            patch.publication = values.publication;
          if (values.footer !== base.footer) patch.footer = values.footer;
          const logo = values.logo.trim();
          if (!logoFile && logo !== base.logo) {
            if (logo && !safeUrl(logo, undefined, true))
              throw new Error('Enter a valid image URL.');
            patch.logo = logo;
          }
          if (logoFile) {
            const data = new FormData();
            data.append('file', logoFile);
            const { url } = await api<{ url: string }>('/api/images', {
              method: 'POST',
              body: data,
            });
            patch.logo = url;
            setValues({ ...values, logo: url });
            setLogoFile(undefined);
            setFileVersion((version) => version + 1);
          }
          reset(editValues(await save(patch)));
        }, 'Changes saved.');
      }}
    >
      <fieldset className="plain-fieldset settings-form" disabled={job.busy}>
        <SettingsSection title="Publication details">
          <div className="settings-edit stack">
            <Field label="Publication name">
              <input
                value={current.publication}
                maxLength={120}
                required
                onChange={(event) =>
                  update({ publication: event.target.value })
                }
              />
            </Field>
            <fieldset className="plain-fieldset settings-logo stack">
              <legend>Publication logo</legend>
              <div className="segmented" role="group" aria-label="Logo source">
                <Button
                  aria-pressed={source === 'url'}
                  onClick={() => selectLogoSource('url')}
                >
                  Image URL
                </Button>
                <Button
                  aria-pressed={source === 'upload'}
                  onClick={() => selectLogoSource('upload')}
                >
                  Upload image
                </Button>
              </div>
              <div className="settings-image-row">
                <div className="field">
                  {source === 'url' ? (
                    <input
                      aria-label="Logo URL"
                      inputMode="url"
                      autoComplete="url"
                      spellCheck={false}
                      maxLength={2048}
                      value={current.logo}
                      onChange={(event) => update({ logo: event.target.value })}
                    />
                  ) : (
                    <input
                      aria-label="Upload logo"
                      key={fileVersion}
                      type="file"
                      accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
                      onChange={(event) => {
                        update({});
                        setLogoFile(event.target.files?.[0]);
                      }}
                    />
                  )}
                </div>
                {visibleLogo && (
                  <img
                    alt="Publication logo preview"
                    src={visibleLogo}
                    referrerPolicy="no-referrer"
                  />
                )}
                {(logoFile || current.logo) && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      update({ logo: '' });
                      setLogoFile(undefined);
                      setFileVersion((version) => version + 1);
                    }}
                  >
                    Remove logo
                  </Button>
                )}
              </div>
            </fieldset>
            <Field label="Publication footer">
              <textarea
                rows={3}
                maxLength={1500}
                value={current.footer}
                onChange={(event) => update({ footer: event.target.value })}
              />
            </Field>
          </div>
          <SettingsActions
            job={job}
            dirty={dirty}
            reset={() => {
              reset(latest);
              job.setError('');
              job.setNote('');
            }}
          />
        </SettingsSection>
      </fieldset>
    </form>
  );
}
