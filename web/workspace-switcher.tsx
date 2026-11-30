import type { StudioWorkspace } from '../shared/model';
import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { studioSnapshot } from './studio-cache';
import { Link } from './ui';
import { useWorkspace, workspaceStudioPath } from './workspace';

export function WorkspaceSwitcher({
  route,
  section,
  publication,
  workspaces,
}: {
  route: string;
  section: string;
  publication: string;
  workspaces: StudioWorkspace[];
}) {
  const { id } = useWorkspace();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    menu.current
      ?.querySelector<HTMLAnchorElement>('a')
      ?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  if (workspaces.length < 2)
    return <span className="workspace-publication">{publication}</span>;

  return (
    <div
      className="workspace-switcher"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }
      }}
    >
      <button
        type="button"
        className="workspace-trigger"
        ref={trigger}
        aria-label={publication + ', switch workspace'}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(!open)}
      >
        <span className="workspace-publication">{publication}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div className="workspace-options" id={menuId} ref={menu} hidden={!open}>
        {workspaces.map((membership) => {
          const selected = membership.id === id;
          const name = selected
            ? publication
            : studioSnapshot(
                membership.id,
                'settings',
              ).data?.publication?.trim() || membership.publication;
          return (
            <Link
              key={membership.id}
              href={
                selected ? route : workspaceStudioPath(membership.id, section)
              }
              aria-current={selected ? 'true' : undefined}
              title={name}
              onClick={() => {
                setOpen(false);
                if (selected) trigger.current?.focus({ preventScroll: true });
              }}
            >
              <span>{name}</span>
              {selected && <Check size={15} aria-hidden="true" />}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
