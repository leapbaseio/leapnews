import type { StudioWorkspace } from '../shared/model';
import { UNSAFE_PortalProvider } from 'react-aria/PortalProvider';
import {
  lazy,
  StrictMode,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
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

import {
  flowPath,
  issuePath,
  Mail,
  Overview,
  Templates,
  usePageTitle,
} from './publication';
import {
  Breadcrumbs,
  PageDetailContext,
  type Crumb,
  type PageDetail,
} from './breadcrumbs';
import { AudiencePage } from './audience';
import { Automations, FlowEditor, Report } from './delivery';
import { SettingsPage } from './settings';
import { StudioAccount, StudioSignIn } from './studio-accounts';
import { globalApi, workspaceAccessEvent } from './api';
import { retainWorkspaceReads } from './studio-cache';
import { useStudioData } from './studio-data';
import { WorkspaceSwitcher } from './workspace-switcher';
import { SidebarPromo, StudioWelcome } from './studio-welcome';
import {
  WorkspaceContext,
  useWorkspace,
  workspaceRoute,
  workspaceStudioPath,
} from './workspace';
import {
  readStudioPreference,
  useStudioDismissal,
  writeStudioPreference,
  type StudioTheme,
} from './studio-preferences';
import {
  Empty,
  IconButton,
  Link,
  LoadError,
  Pending,
  StudioWordmark,
  navigate,
  useData,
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
  const [welcomeDismissed, dismissWelcome] = useStudioDismissal('welcome.v1');
  const [promoDismissed, dismissPromo] =
    useStudioDismissal('leapbase-promo.v1');
  const route = useRoute();
  const url = new URL(route, window.location.origin);
  const path = url.pathname.replace(/\/$/, '') || '/';
  const scoped = workspaceRoute(path);
  const workspaces = useData(() =>
    globalApi<StudioWorkspace[]>('/api/studio/workspaces'),
  );
  const { data, refresh } = workspaces;
  const fallback = data?.find(({ id }) => id === 'default') ?? data?.[0];
  const workspace = scoped && data?.find(({ id }) => id === scoped.id);
  const legacy =
    path === '/' ||
    path === '/studio' ||
    (path.startsWith('/studio/') && !/^\/studio\/w(?:\/|$)/.test(path));
  let redirect: string | undefined;
  if (legacy && fallback) {
    let target = path === '/' ? '/studio/overview' : path;
    let search = url.search;
    if (fallback.id !== 'default') {
      // Historical entity links refer to the original publication.
      target = target.split('/').slice(0, 3).join('/');
      search = '';
    }
    redirect = workspaceStudioPath(fallback.id, target + search);
  }

  useEffect(() => {
    window.addEventListener('focus', refresh);
    window.addEventListener(workspaceAccessEvent, refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener(workspaceAccessEvent, refresh);
    };
  }, [refresh]);
  useEffect(() => {
    if (data) retainWorkspaceReads(data.map(({ id }) => id));
  }, [data]);
  useEffect(() => {
    if (redirect) navigate(redirect, { replace: true });
  }, [redirect]);

  if (workspace && scoped && data)
    return (
      <WorkspaceContext.Provider key={workspace.id} value={workspace}>
        <Studio
          route={route}
          path={scoped.path}
          search={url.search}
          workspaces={data}
          dismissWelcome={
            !welcomeDismissed &&
            ['/studio', '/studio/overview', '/studio/mail'].includes(
              scoped.path,
            )
              ? dismissWelcome
              : undefined
          }
          dismissPromo={promoDismissed ? undefined : dismissPromo}
        />
      </WorkspaceContext.Provider>
    );
  return (
    <main className="main">
      {workspaces.error && (
        <LoadError error={workspaces.error} retry={refresh} />
      )}
      {!workspaces.error &&
        (workspaces.loading || redirect ? (
          <Pending label="Opening studio…" />
        ) : (
          <Empty
            title={
              fallback ? 'Workspace unavailable' : 'No workspaces available'
            }
          >
            {fallback && (
              <Link
                className="button button--primary"
                href={workspaceStudioPath(fallback.id)}
              >
                Back to studio
              </Link>
            )}
          </Empty>
        ))}
    </main>
  );
}

function decodeRouteId(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function Studio({
  route,
  path,
  search,
  workspaces,
  dismissWelcome,
  dismissPromo,
}: {
  route: string;
  path: string;
  search: string;
  workspaces: StudioWorkspace[];
  dismissWelcome?: () => void;
  dismissPromo?: () => void;
}) {
  const main = useRef<HTMLElement>(null);
  const workspace = useWorkspace();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(
    () => readStudioPreference('sidebar') === 'collapsed',
  );
  const [theme, setTheme] = useState<StudioTheme>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  );
  const changeTheme = (next: StudioTheme) => {
    document.documentElement.dataset.theme = next;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', next === 'light' ? '#ffffff' : '#0d0d10');
    writeStudioPreference('theme', next);
    setTheme(next);
  };
  const parts = path.split('/').filter(Boolean);
  const id = parts[2] ? decodeRouteId(parts[2]) : '';
  const [pageDetail, setPageDetail] = useState<
    (PageDetail & { path: string }) | null
  >(null);
  const publishDetail = useCallback(
    (detail: PageDetail | null) => setPageDetail(detail && { ...detail, path }),
    [path],
  );
  const detail = pageDetail?.path === path ? pageDetail : null;
  const sectionPath = detail?.flowId ? '/studio/automations' : path;
  const current = nav.find(
    ({ path: candidate }) =>
      sectionPath === candidate || sectionPath.startsWith(candidate + '/'),
  );
  const active =
    current?.title || (path === '/studio' ? 'Campaigns' : 'Page unavailable');
  const settings = useStudioData('settings', path);
  const operator = settings.data?.operator;
  const publication =
    settings.data?.publication?.trim() || workspace.publication;
  const emailPage = !!id && parts[1] === 'mail';
  // An email URL can belong to either Campaigns or Automations.
  const awaitingEmail = emailPage && !detail?.title;
  const crumbs: Crumb[] = awaitingEmail
    ? []
    : [{ label: active, href: current?.path }];
  if (emailPage) {
    if (detail?.flowId)
      crumbs.push({
        label: detail.flowName || 'Automation',
        href: flowPath(detail.flowId),
      });
    crumbs.push({ label: detail?.title || 'Email', href: issuePath(id) });
    if (parts[3] === 'report') crumbs.push({ label: 'Delivery results' });
  } else if (id && parts[1] === 'automations') {
    crumbs.push({ label: detail?.title || 'Automation' });
  } else if (id && parts[1] === 'settings' && detail?.title) {
    crumbs.push({ label: detail.title });
  }
  usePageTitle(crumbs[crumbs.length - 1].label);
  useEffect(() => {
    window.scrollTo(0, 0);
    setMenuOpen(false);
  }, [route]);
  const editing = parts[1] === 'mail' && !!id && parts[3] !== 'report';
  const sidebarToggle = (
    <IconButton
      className="sidebar-toggle"
      label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      aria-controls="workspace-nav"
      aria-expanded={!collapsed}
      onClick={() => {
        const next = !collapsed;
        setCollapsed(next);
        writeStudioPreference('sidebar', next ? 'collapsed' : 'expanded');
      }}
    >
      {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
    </IconButton>
  );
  let content;
  if (parts.length === 1) content = <Mail search={search} />;
  else if (parts[1] === 'overview') content = <Overview />;
  else if (parts[1] === 'mail')
    content = id ? (
      parts[3] === 'report' ? (
        <Report key={id} id={id} />
      ) : (
        <Suspense fallback={<Pending label="Opening editor…" />}>
          <Editor
            key={id}
            id={id}
            navigation={
              <>
                {sidebarToggle}
                <Breadcrumbs
                  items={crumbs}
                  beforeLeave={detail?.beforeLeave}
                  pageHeading
                />
              </>
            }
          />
        </Suspense>
      )
    ) : (
      <Mail search={search} />
    );
  else if (parts[1] === 'templates') content = <Templates />;
  else if (parts[1] === 'audience') content = <AudiencePage search={search} />;
  else if (parts[1] === 'automations')
    content = id ? <FlowEditor key={id} id={id} /> : <Automations />;
  else if (parts[1] === 'settings')
    content = (
      <SettingsPage
        tab={id}
        workspaces={workspaces}
        theme={theme}
        onTheme={changeTheme}
      />
    );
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
          <WorkspaceSwitcher
            route={route}
            section={current?.path ?? '/studio/mail'}
            publication={publication}
            workspaces={workspaces}
          />
          <nav id="workspace-nav" className="sidebar-nav" aria-label="Studio">
            {nav.map(({ path: itemPath, title, icon: Icon }) => (
              <Link
                key={itemPath}
                href={itemPath}
                onClick={() => setMenuOpen(false)}
                aria-current={
                  title === active && !awaitingEmail
                    ? crumbs.length > 1
                      ? 'location'
                      : 'page'
                    : undefined
                }
                aria-label={title}
                title={collapsed ? title : undefined}
              >
                <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                <span>{title}</span>
              </Link>
            ))}
          </nav>
          {dismissPromo && <SidebarPromo onDismiss={dismissPromo} />}
        </aside>
        <div className="app-content">
          {!editing && (
            <header className="topbar">
              <div className="topbar-path">
                {sidebarToggle}
                <Breadcrumbs items={crumbs} beforeLeave={detail?.beforeLeave} />
              </div>
              <div className="topbar-actions">
                {operator && (
                  <StudioAccount
                    operator={operator}
                    theme={theme}
                    onTheme={changeTheme}
                  />
                )}
              </div>
            </header>
          )}
          <main
            ref={main}
            id="main"
            tabIndex={-1}
            className={'main' + (editing ? ' main--editor' : '')}
          >
            <UNSAFE_PortalProvider getContainer={() => main.current}>
              <Suspense fallback={<Pending label="Opening studio view…" />}>
                <PageDetailContext.Provider value={publishDetail}>
                  {content}
                </PageDetailContext.Provider>
              </Suspense>
            </UNSAFE_PortalProvider>
          </main>
        </div>
      </div>
      {dismissWelcome && (
        <StudioWelcome
          onClose={() => {
            dismissWelcome();
            requestAnimationFrame(() =>
              main.current?.focus({ preventScroll: true }),
            );
          }}
        />
      )}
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
