import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, AudioLines, BookOpen, FlaskConical, House, Mail as MailIcon, Settings2, Users } from 'lucide-react';
import '@fontsource-variable/dm-sans';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import { getSettings } from './api';
import { Home, Mail, Templates, usePageTitle } from './publication';
import { AudiencePage } from './audience';
import { Editor } from './editor';
import { Automations, FlowEditor, Lab, Report } from './delivery';
import { SettingsPage } from './settings';
import { Empty, Link, useData, useRoute } from './ui';
import './studio.css';

const nav = [
  { path: '/studio', title: 'Home', icon: House },
  { path: '/studio/mail', title: 'Mail', icon: MailIcon },
  { path: '/studio/templates', title: 'Templates', icon: BookOpen },
  { path: '/studio/audience', title: 'Audience', icon: Users },
  { path: '/studio/automations', title: 'Automations', icon: AudioLines },
  { path: '/studio/settings', title: 'Settings', icon: Settings2 },
];

function App() {
  const route = useRoute();
  const url = new URL(route, window.location.origin);
  const path = url.pathname === '/' ? '/studio' : url.pathname.replace(/\/$/, '');
  const parts = path.split('/').filter(Boolean);
  const current = nav.find(({ path: candidate }) => path === candidate || (candidate !== '/studio' && path.startsWith(candidate + '/')));
  const active = current?.title || (path === '/studio/lab' ? 'Delivery lab' : 'Page unavailable');
  const settings = useData(getSettings, path);
  const publication = settings.data?.publication?.trim() || 'The Fieldnotes';
  usePageTitle(active);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);
  const id = parts[2] ? decodeURIComponent(parts[2]) : '';
  let content;
  if (parts[0] !== 'studio') content = <Empty title="Page unavailable"><Link className="button button--primary" href="/studio">Back to home</Link></Empty>;
  else if (parts.length === 1) content = <Home />;
  else if (parts[1] === 'mail') content = id ? parts[3] === 'report' ? <Report key={id} id={id} /> : <Editor key={id} id={id} /> : <Mail search={url.search} />;
  else if (parts[1] === 'templates') content = <Templates />;
  else if (parts[1] === 'audience') content = <AudiencePage search={url.search} />;
  else if (parts[1] === 'automations') content = id ? <FlowEditor key={id} id={id} /> : <Automations />;
  else if (parts[1] === 'settings') content = <SettingsPage onSaved={settings.refresh} />;
  else if (parts[1] === 'lab') content = <Lab search={url.search} />;
  else content = <Empty title="Page unavailable"><Link className="button button--primary" href="/studio">Back to home</Link></Empty>;
  return <>
    <a className="skip" href="#main">Skip to main content</a>
    <div className="app">
      <aside className="sidebar">
        <Link href="/studio" className="brand"><span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 28 28" width="21" height="21" fill="none"><path d="M6.5 20.5h5.7M9.4 20.5v-13h11.9v4.1M9.4 13.7h8.3M17.7 11.4V16" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" /><path d="M20.6 19.9h.1" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" /></svg></span><span><strong>{publication}</strong><small>Newsletter studio</small></span></Link>
        <nav className="sidebar-nav" aria-label="Studio">
          {nav.map(({ path: itemPath, title, icon: Icon }) => <Link key={itemPath} href={itemPath} aria-current={title === active ? 'page' : undefined}><Icon size={18} strokeWidth={1.75} aria-hidden="true" />{title}</Link>)}
        </nav>
        <div className="sidebar-footer">
          <Link href="/studio/lab" aria-current={active === 'Delivery lab' ? 'page' : undefined}><FlaskConical size={17} strokeWidth={1.75} aria-hidden="true" />Delivery lab <ArrowUpRight size={14} aria-hidden="true" /></Link>
          <span><i aria-hidden="true" />Local simulation</span>
        </div>
      </aside>
      <div className="app-content">
        <header className="topbar"><div><span>Studio</span><span className="breadcrumb-slash" aria-hidden="true">/</span><strong>{active}</strong></div><span className="topbar-local"><i aria-hidden="true" />Local simulation</span></header>
        <main id="main" tabIndex={-1} className={'main' + (parts[1] === 'mail' && id && parts[3] !== 'report' ? ' main--editor' : '')}>{content}</main>
      </div>
    </div>
  </>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
