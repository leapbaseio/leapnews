import { UNSAFE_PortalProvider } from 'react-aria/PortalProvider';
import {
  Children,
  Suspense,
  cloneElement,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { ComponentProps, ReactNode, RefObject } from 'react';
import { AlertCircle, ArrowRight, LoaderCircle, Plus, X } from 'lucide-react';
import { message } from './api';
import {
  WorkspaceContext,
  useWorkspace,
  workspaceRoute,
  workspaceStudioPath,
} from './workspace';

import { NumberInput, SearchInput } from './input-controls';

export function StudioWordmark() {
  return (
    <span className="studio-wordmark">
      <img src="/brand/monogram.svg" alt="" width={28} height={26} />
      <span className="studio-wordmark-text">
        <span className="studio-wordmark-name">leapbase</span>
        <span className="studio-wordmark-divider" aria-hidden="true" />
        <span className="studio-wordmark-product">News</span>
      </span>
    </span>
  );
}

export function useData<T>(fetcher: () => Promise<T>, dependency = '') {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const latest = useRef(fetcher);
  latest.current = fetcher;
  const writes = useRef(0);
  const replaceData = useCallback((next: T) => {
    writes.current++;
    setData(next);
    setError('');
    setLoading(false);
  }, []);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let active = true;
    const startingWrite = writes.current;
    setLoading(true);
    setError('');
    latest
      .current()
      .then((result) => {
        if (active && startingWrite === writes.current) setData(result);
      })
      .catch((failure: unknown) => {
        if (active && startingWrite === writes.current)
          setError(message(failure));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dependency, version]);
  return { data, replaceData, error, loading, refresh };
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const running = useRef(false);
  const run = useCallback(
    async <T,>(
      task: () => Promise<T>,
      success = '',
    ): Promise<T | undefined> => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setError('');
      setNote('');
      try {
        const result = await task();
        if (success) setNote(success);
        return result;
      } catch (failure) {
        setError(message(failure));
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [],
  );
  return { busy, error, note, run, setError, setNote };
}

export function Link({
  href,
  replace = false,
  children,
  ...props
}: ComponentProps<'a'> & { href: string; replace?: boolean }) {
  const workspace = useContext(WorkspaceContext);
  const destination = workspace
    ? workspaceStudioPath(workspace.id, href)
    : href;
  return (
    <a
      href={destination}
      {...props}
      onClick={(event) => {
        props.onClick?.(event);
        if (
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.shiftKey &&
          !props.target &&
          destination.startsWith('/studio')
        ) {
          event.preventDefault();
          navigate(destination, { replace });
        }
      }}
    >
      {children}
    </a>
  );
}

export function navigate(href: string, { replace = false } = {}) {
  if (window.location.pathname + window.location.search === href) return;
  if (replace) window.history.replaceState({}, '', href);
  else window.history.pushState({}, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

export function useWorkspaceNavigate() {
  const { id } = useWorkspace();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(
    (href: string, options?: { replace?: boolean }) => {
      if (
        mounted.current &&
        workspaceRoute(window.location.pathname)?.id === id
      )
        navigate(workspaceStudioPath(id, href), options);
    },
    [id],
  );
}

export function useRoute() {
  const [location, setLocation] = useState(
    () => window.location.pathname + window.location.search,
  );
  useEffect(() => {
    const listener = () =>
      setLocation(window.location.pathname + window.location.search);
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  }, []);
  return location;
}

export function Button({
  variant = 'secondary',
  className = '',
  type = 'button',
  ...props
}: ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
}) {
  return (
    <button
      type={type}
      className={`button button--${variant} ${className}`}
      {...props}
    />
  );
}

export function IconButton({
  label,
  children,
  className = '',
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label'> & { label: string }) {
  return (
    <button
      type="button"
      className={`icon-button ${className}`.trim()}
      title={label}
      aria-label={label}
      {...props}
    >
      {children}
    </button>
  );
}

export function Chip({
  state,
  children,
}: {
  state: string;
  children?: ReactNode;
}) {
  return (
    <span
      className={`chip chip--${state.toLowerCase().replace(/[^a-z-]/g, '')}`}
    >
      <i aria-hidden="true" />
      {children ?? state.charAt(0).toUpperCase() + state.slice(1)}
    </span>
  );
}

export function PageHeading({
  title,
  actions,
}: {
  title: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
      </div>
      {actions && <div className="heading-actions">{actions}</div>}
    </div>
  );
}

export function Feedback({ error, note }: { error?: string; note?: string }) {
  if (error)
    return (
      <p className="feedback feedback--error" role="alert">
        <AlertCircle size={17} aria-hidden="true" />
        {error}
      </p>
    );
  return note ? (
    <p className="feedback feedback--note" role="status">
      {note}
    </p>
  ) : null;
}

export function Pending({ label = 'Loading…' }: { label?: string }) {
  return (
    <p className="pending" role="status">
      <LoaderCircle size={17} aria-hidden="true" />
      {label}
    </p>
  );
}

export function Empty({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {children}
    </div>
  );
}

export function NoMatches({
  title,
  onClear,
}: {
  title: string;
  onClear: () => void;
}) {
  return (
    <Empty title={title}>
      <Button onClick={onClear}>Clear filters</Button>
    </Empty>
  );
}

export function LoadError({
  error,
  retry,
}: {
  error: string;
  retry: () => void;
}) {
  return (
    <div className="stack">
      <Feedback error={error} />
      <Button onClick={retry}>
        Try again <ArrowRight size={15} aria-hidden="true" />
      </Button>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  const id = useId();
  if (
    isValidElement<{ id?: string; 'aria-describedby'?: string }>(children) &&
    (children.type === NumberInput || children.type === SearchInput)
  ) {
    return (
      <div className="field">
        <label htmlFor={id}>{label}</label>
        {cloneElement(children, {
          id,
          'aria-describedby': hint ? id + '-hint' : undefined,
        })}
        {hint && <small id={id + '-hint'}>{hint}</small>}
      </div>
    );
  }

  return (
    <label className="field">
      <span id={id}>{label}</span>
      {Children.map(children, (child) =>
        isValidElement<{
          'aria-labelledby'?: string;
          'aria-describedby'?: string;
        }>(child) &&
        ['input', 'select', 'textarea'].includes(String(child.type))
          ? cloneElement(child, {
              'aria-labelledby': id,
              'aria-describedby': hint
                ? id + '-hint'
                : child.props['aria-describedby'],
            })
          : child,
      )}
      {hint && <small id={id + '-hint'}>{hint}</small>}
    </label>
  );
}

type DialogProps = {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
  artwork?: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
};

export function Modal(props: DialogProps) {
  return (
    <Suspense
      fallback={
        <span className="sr-only" role="status">
          Opening dialog…
        </span>
      }
    >
      <StudioDialog {...props} />
    </Suspense>
  );
}

function StudioDialog({
  title,
  children,
  onClose,
  wide = false,
  className,
  artwork,
  initialFocus,
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    initialFocus?.current?.focus();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [initialFocus]);
  return (
    <dialog
      ref={dialog}
      className={['dialog', wide && 'dialog--wide', className]
        .filter(Boolean)
        .join(' ')}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        close.current();
      }}
    >
      {artwork}
      <header className="dialog-header">
        <h2 id={titleId}>{title}</h2>
        <IconButton label="Close dialog" onClick={onClose}>
          <X size={20} />
        </IconButton>
      </header>
      <div className="dialog-body">
        <UNSAFE_PortalProvider getContainer={() => dialog.current}>
          {children}
        </UNSAFE_PortalProvider>
      </div>
    </dialog>
  );
}

export function Confirm({
  title,
  children,
  action = 'Remove',
  variant = 'danger',
  onClose,
  onConfirm,
}: {
  title: string;
  children: ReactNode;
  action?: string;
  variant?: 'primary' | 'danger';
  onClose: () => void;
  onConfirm: () => Promise<unknown>;
}) {
  const job = useAction();
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        {children}
        <Feedback error={job.error} />
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={variant}
            disabled={job.busy}
            onClick={() =>
              void job.run(async () => {
                await onConfirm();
                onClose();
              })
            }
          >
            {action}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function AddButton({
  children,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button variant="primary" {...props}>
      <Plus size={17} aria-hidden="true" />
      {children}
    </Button>
  );
}

export function Pager({
  page,
  total,
  size,
  onPage,
}: {
  page: number;
  total: number;
  size: number;
  onPage: (page: number) => void;
}) {
  if (total <= size && page === 1) return null;
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="pager">
      <Button disabled={page === 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <span>
        Page {page} of {pages}
      </span>
      <Button disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </div>
  );
}

export function Stats({
  values,
}: {
  values: { label: string; value: ReactNode }[];
}) {
  return (
    <dl className="stats">
      {values.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
