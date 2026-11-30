import { useStudioData } from './studio-data';
import { useWorkspace } from './workspace';
import { Feedback, Link, LoadError, PageHeading, Pending } from './ui';
import { StudioProfile, StudioTeam } from './studio-accounts';
import { PublicationSettings } from './settings-publication';
import { Integrations } from './settings-integrations';
import './settings.css';

export function SettingsPage({ tab }: { tab: string }) {
  const { role } = useWorkspace();
  const data = useStudioData('settings');
  const settings = data.data;
  const tabs = [
    'publication',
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
                  {item[0].toUpperCase() + item.slice(1)}
                </Link>
              ))}
            </nav>
          </div>
          <div className="settings-layout">
            <Feedback error={data.error} />
            {section === 'publication' && (
              <PublicationSettings settings={settings} />
            )}
            {section === 'integrations' && (
              <Integrations
                key={tab}
                settings={settings}
                openSources={tab === 'sources'}
              />
            )}
            {section === 'team' && <StudioTeam />}
            {section === 'profile' && settings.operator && (
              <StudioProfile operator={settings.operator} />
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
