import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUpRight,
  LayoutDashboard,
  AudioLines,
  BookOpen,
  FlaskConical,
  Menu,
  Mail as MailIcon,
  Settings2,
  Users,
} from 'lucide-react';

import { Mail, Overview, Templates, usePageTitle } from './publication';
import { AudiencePage } from './audience';
import { Automations, FlowEditor, Lab, Report } from './delivery';
import { SettingsPage } from './settings';
import { StudioAccount, StudioSignIn } from './studio-accounts';
import { useStudioData } from './studio-data';
import { Empty, Link, Pending, useRoute } from './ui';
import './studio.css';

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
  const route = useRoute();
  const [menuOpen, setMenuOpen] = useState(false);
  const url = new URL(route, window.location.origin);
  const path =
    url.pathname === '/' ? '/studio/overview' : url.pathname.replace(/\/$/, '');
  const parts = path.split('/').filter(Boolean);
  const current = nav.find(
    ({ path: candidate }) =>
      path === candidate || path.startsWith(candidate + '/'),
  );
  const active =
    current?.title ||
    (path === '/studio'
      ? 'Campaigns'
      : path === '/studio/lab'
        ? 'Delivery lab'
        : 'Page unavailable');
  const settings = useStudioData('settings', path);
  const live = settings.data?.mailMode === 'resend';
  const operator = settings.data?.operator;
  const deliveryMode = settings.data
    ? live
      ? 'Live · Resend'
      : 'Local simulation'
    : undefined;
  const publication = settings.data?.publication?.trim() || 'Leapbase';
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
  else if (parts[1] === 'settings')
    content = <SettingsPage owner={operator?.role === 'owner'} />;
  else if (parts[1] === 'lab') content = <Lab search={url.search} />;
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
      <div className="app">
        <aside className={menuOpen ? 'sidebar mobile-open' : 'sidebar'}>
          <Link
            href="/studio/mail"
            className="brand"
            aria-label="Leapbase campaigns"
          >
            <img src="/brand/wordmark.svg" alt="Leapbase" />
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
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                {title}
              </Link>
            ))}
          </nav>
          <div className="sidebar-footer">
            {settings.data && !live && (
              <Link
                href="/studio/lab"
                aria-current={active === 'Delivery lab' ? 'page' : undefined}
              >
                <FlaskConical size={17} strokeWidth={1.75} aria-hidden="true" />
                Delivery lab <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            )}
            {deliveryMode && (
              <span>
                <i aria-hidden="true" />
                {deliveryMode}
              </span>
            )}
          </div>
        </aside>
        <div className="app-content">
          <header className="topbar">
            <div>
              <span>{publication}</span>
              <span className="breadcrumb-slash" aria-hidden="true">
                /
              </span>
              <strong>{active}</strong>
            </div>
            {operator ? (
              <StudioAccount operator={operator} />
            ) : (
              deliveryMode && (
                <span className="topbar-local">
                  <i aria-hidden="true" />
                  {deliveryMode}
                </span>
              )
            )}
          </header>
          <main
            id="main"
            tabIndex={-1}
            className={
              'main' +
              (parts[1] === 'mail' && id && parts[3] !== 'report'
                ? ' main--editor'
                : '')
            }
          >
            {content}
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
