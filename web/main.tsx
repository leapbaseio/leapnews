import { UNSAFE_PortalProvider } from 'react-aria/PortalProvider';
import { lazy, StrictMode, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  LayoutDashboard,
  AudioLines,
  BookOpen,
  Menu,
  Mail as MailIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  Users,
} from 'lucide-react';

import { Mail, Overview, Templates, usePageTitle } from './publication';
import { AudiencePage } from './audience';
import { Automations, FlowEditor, Report } from './delivery';
import { SettingsPage } from './settings';
import { StudioAccount, StudioSignIn } from './studio-accounts';
import { useStudioData } from './studio-data';
import {
  readStudioPreference,
  writeStudioPreference,
  type StudioTheme,
} from './studio-preferences';
import {
  Empty,
  IconButton,
  Link,
  Pending,
  StudioWordmark,
  useRoute,
} from './ui';
import './studio.css';
import './controls.css';

const Editor = lazy(() =>
  import('./editor').then((module) => ({ default: module.Editor })),
);

const nav = [
  { path: '/studio/overview', title: 'Overview', icon: LayoutDashboard },
  { path: '/studio/mail', title: 'Campaigns', icon: MailIcon },
  { path: '/studio/templates', title: 'Templates', icon: BookOpen },
  { path: '/studio/audience', title: 'Audience', icon: Users },
  { path: '/studio/automations', title: 'Automations', icon: AudioLines },
  { path: '/studio/settings', title: 'Settings', icon: Settings2 },
];

function App() {
  const main = useRef<HTMLElement>(null);
  const route = useRoute();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(
    () => readStudioPreference('sidebar') === 'collapsed',
  );
  const [theme, setTheme] = useState<StudioTheme>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  );
  const url = new URL(route, window.location.origin);
  const path =
    url.pathname === '/' ? '/studio/overview' : url.pathname.replace(/\/$/, '');
  const parts = path.split('/').filter(Boolean);
  const current = nav.find(
    ({ path: candidate }) =>
      path === candidate || path.startsWith(candidate + '/'),
  );
  const active =
    current?.title || (path === '/studio' ? 'Campaigns' : 'Page unavailable');
  const settings = useStudioData('settings', path);
  const operator = settings.data?.operator;
  const publication = settings.data?.publication?.trim() || 'LeapNews';
  usePageTitle(active);
  useEffect(() => {
    window.scrollTo(0, 0);
    setMenuOpen(false);
  }, [route]);
  const id = parts[2] ? decodeURIComponent(parts[2]) : '';
  let content;
  if (parts[0] !== 'studio')
    content = (
      <Empty title="Page unavailable">
        <Link className="button button--primary" href="/studio">
          Back to home
        </Link>
      </Empty>
    );
  else if (parts.length === 1) content = <Mail search={url.search} />;
  else if (parts[1] === 'overview') content = <Overview />;
  else if (parts[1] === 'mail')
    content = id ? (
      parts[3] === 'report' ? (
        <Report key={id} id={id} />
      ) : (
        <Suspense fallback={<Pending label="Opening editor…" />}>
          <Editor key={id} id={id} />
        </Suspense>
      )
    ) : (
      <Mail search={url.search} />
    );
  else if (parts[1] === 'templates') content = <Templates />;
  else if (parts[1] === 'audience')
    content = <AudiencePage search={url.search} />;
  else if (parts[1] === 'automations')
    content = id ? <FlowEditor key={id} id={id} /> : <Automations />;
  else if (parts[1] === 'settings') content = <SettingsPage tab={id} />;
  else
    content = (
      <Empty title="Page unavailable">
        <Link className="button button--primary" href="/studio">
          Back to home
        </Link>
      </Empty>
    );
  return (
    <>
      <a className="skip" href="#main">
        Skip to main content
      </a>
      <div className={collapsed ? 'app app--compact' : 'app'}>
        <aside className={menuOpen ? 'sidebar mobile-open' : 'sidebar'}>
          <Link href="/studio/mail" className="brand">
            <StudioWordmark />
            <span className="sr-only">Studio home</span>
          </Link>
          <button
            className="mobile-menu"
            aria-controls="workspace-nav"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Menu size={16} />
            Menu
          </button>
          <span className="rail-label">Workspace</span>
          <nav id="workspace-nav" className="sidebar-nav" aria-label="Studio">
            {nav.map(({ path: itemPath, title, icon: Icon }) => (
              <Link
                key={itemPath}
                href={itemPath}
                onClick={() => setMenuOpen(false)}
                aria-current={title === active ? 'page' : undefined}
                aria-label={title}
                title={collapsed ? title : undefined}
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                <span>{title}</span>
              </Link>
            ))}
          </nav>
        </aside>
        <div className="app-content">
          <header className="topbar">
            <div className="topbar-path">
              <IconButton
                className="sidebar-toggle"
                label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-controls="workspace-nav"
                aria-expanded={!collapsed}
                onClick={() => {
                  const next = !collapsed;
                  setCollapsed(next);
                  writeStudioPreference(
                    'sidebar',
                    next ? 'collapsed' : 'expanded',
                  );
                }}
              >
                {collapsed ? (
                  <PanelLeftOpen size={17} />
                ) : (
                  <PanelLeftClose size={17} />
                )}
              </IconButton>
              <span>{publication}</span>
              <span className="breadcrumb-slash" aria-hidden="true">
                /
              </span>
              <strong>{active}</strong>
            </div>
            <div className="topbar-actions">
              {operator && (
                <StudioAccount
                  operator={operator}
                  theme={theme}
                  onTheme={(next) => {
                    document.documentElement.dataset.theme = next;
                    document
                      .querySelector('meta[name="theme-color"]')
                      ?.setAttribute(
                        'content',
                        next === 'light' ? '#ffffff' : '#0d0d10',
                      );
                    writeStudioPreference('theme', next);
                    setTheme(next);
                  }}
                />
              )}
            </div>
          </header>
          <main
            ref={main}
            id="main"
            tabIndex={-1}
            className={
              'main' +
              (parts[1] === 'mail' && id && parts[3] !== 'report'
                ? ' main--editor'
                : '')
            }
          >
            <UNSAFE_PortalProvider getContainer={() => main.current}>
              <Suspense fallback={<Pending label="Opening studio view…" />}>
                {content}
              </Suspense>
            </UNSAFE_PortalProvider>
          </main>
        </div>
      </div>
    </>
  );
}

const signInPath =
  location.pathname === '/sign-in' || location.pathname === '/sign-in/confirm';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {signInPath ? (
      <StudioSignIn confirm={location.pathname === '/sign-in/confirm'} />
    ) : (
      <App />
    )}
  </StrictMode>,
);
