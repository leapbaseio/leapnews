import { useStudioData } from './studio-data';
import { usePageDetail } from './breadcrumbs';
import type { StudioWorkspace } from '../shared/model';
import { useWorkspace } from './workspace';
import { Feedback, Link, LoadError, PageHeading, Pending } from './ui';
import { StudioProfile, StudioTeam } from './studio-accounts';
import { PublicationSettings } from './settings-publication';
import { SendingSettings } from './settings-sending';
import { Integrations } from './settings-integrations';
import type { StudioTheme } from './studio-preferences';
import './settings.css';

const sectionLabel = (key: string) =>
  key === 'profile' ? 'Account' : key[0].toUpperCase() + key.slice(1);

export function SettingsPage({
  tab,
  search,
  workspaces,
  theme,
  onTheme,
}: {
  tab: string;
  search: string;
  workspaces: StudioWorkspace[];
  theme: StudioTheme;
  onTheme: (theme: StudioTheme) => void;
}) {
  const { role } = useWorkspace();
  const data = useStudioData('settings');
  const settings = data.data;
  const tabs = [
    'publication',
    'sending',
    'integrations',
    ...(role === 'owner' ? ['team'] : []),
    ...(settings?.operator ? ['profile'] : []),
  ];
  const section =
    tab === 'sources'
      ? 'integrations'
      : tabs.includes(tab)
        ? tab
        : 'publication';
  usePageDetail({
    title:
      settings && (tab === section || tab === 'sources')
        ? sectionLabel(section)
        : '',
  });
  return (
    <>
      <PageHeading title="Settings" />
      {settings ? (
        <>
          <div className="toolbar">
            <nav className="tabs" aria-label="Settings sections">
              {tabs.map((item) => (
                <Link
                  key={item}
                  replace
                  href={
                    item === 'publication'
                      ? '/studio/settings'
                      : '/studio/settings/' + item
                  }
                  aria-current={item === section ? 'page' : undefined}
                >
                  {sectionLabel(item)}
                </Link>
              ))}
            </nav>
          </div>
          <div className="settings-layout">
            <Feedback error={data.error} />
            <div hidden={section !== 'publication'}>
              <PublicationSettings settings={settings} />
            </div>
            <div hidden={section !== 'sending'}>
              <SendingSettings
                settings={settings}
                active={section === 'sending'}
              />
            </div>
            {section === 'integrations' && (
              <Integrations
                key={tab}
                settings={settings}
                openSources={tab === 'sources'}
              />
            )}
            {section === 'team' && (
              <StudioTeam
                operatorEmail={settings.operator?.email}
                showHistory={
                  new URLSearchParams(search).get('view') === 'role-history'
                }
              />
            )}
            {section === 'profile' && settings.operator && (
              <StudioProfile
                operator={settings.operator}
                workspaces={workspaces}
                theme={theme}
                onTheme={onTheme}
              />
            )}
          </div>
        </>
      ) : data.error ? (
        <LoadError error={data.error} retry={data.refresh} />
      ) : (
        <Pending label="Loading publication settings…" />
      )}
    </>
  );
}
