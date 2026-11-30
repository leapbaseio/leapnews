import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';
import { ChevronRight } from 'lucide-react';
import { Link, useWorkspaceNavigate } from './ui';

export type PageDetail = {
  title: string;
  flowId?: string | null;
  flowName?: string;
  beforeLeave?: () => Promise<unknown>;
};

export const PageDetailContext = createContext<
  ((detail: PageDetail | null) => void) | null
>(null);

export function usePageDetail({
  title,
  flowId,
  flowName,
  beforeLeave,
}: PageDetail) {
  const publish = useContext(PageDetailContext);
  useLayoutEffect(() => {
    publish?.({ title, flowId, flowName, beforeLeave });
    return () => publish?.(null);
  }, [publish, title, flowId, flowName, beforeLeave]);
}

export type Crumb = { label: string; href?: string };

export function Breadcrumbs({
  items,
  beforeLeave,
  pageHeading = false,
}: {
  pageHeading?: boolean;
  items: Crumb[];
  beforeLeave?: PageDetail['beforeLeave'];
}) {
  const CurrentPage = pageHeading ? 'h1' : 'strong';
  const navigate = useWorkspaceNavigate();
  const navigation = useRef(0);
  useEffect(() => {
    const invalidate = () => {
      navigation.current++;
    };
    window.addEventListener('popstate', invalidate);
    return () => window.removeEventListener('popstate', invalidate);
  }, []);
  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      <ol>
        {items.map(({ label, href }, index) => (
          <li key={index}>
            {index > 0 && <ChevronRight size={13} aria-hidden="true" />}
            {href && index < items.length - 1 ? (
              <Link
                href={href}
                title={label}
                onClick={(event) => {
                  if (
                    !beforeLeave ||
                    event.button !== 0 ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return;
                  event.preventDefault();
                  const intent = ++navigation.current;
                  void beforeLeave()
                    .then(() => {
                      if (intent === navigation.current) navigate(href);
                    })
                    .catch(() => undefined);
                }}
              >
                {label}
              </Link>
            ) : (
              <CurrentPage aria-current="page" title={label}>
                {label}
              </CurrentPage>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
