import { useCallback, useEffect, useRef, useState } from 'react';
import type { Issue } from '../shared/model';
import {
  ApiError,
  authored,
  localPath,
  message,
  reconcile,
  same,
  subjectOf,
  useWorkspaceApi,
} from './api';

const HISTORY_LIMIT = 50;

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error';
type AuthoredEdit = { before: Issue; after: Issue };

export function useDraft(seed: Issue) {
  const { request } = useWorkspaceApi();
  const [issue, setIssue] = useState(seed);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveError, setSaveError] = useState('');
  const [conflict, setConflict] = useState('');
  const [historyCount, setHistoryCount] = useState({ undo: 0, redo: 0 });
  const active = useRef(seed);
  const base = useRef(seed);
  const currentSave = useRef<Promise<Issue> | null>(null);
  const timer = useRef<number>(undefined);
  const undo = useRef<AuthoredEdit[]>([]);
  const redo = useRef<AuthoredEdit[]>([]);
  const lastEdit = useRef({ key: '', time: 0 });

  const apply = useCallback((value: Issue) => {
    active.current = value;
    setIssue(value);
  }, []);

  const flush = useCallback(async (): Promise<Issue> => {
    window.clearTimeout(timer.current);
    if (currentSave.current) return currentSave.current;
    const save = async () => {
      setSaveError('');
      let races = 0;
      while (
        !same(authored(base.current), authored(active.current)) ||
        base.current.audienceId !== active.current.audienceId
      ) {
        const sentIssue = active.current;
        const basis = base.current;
        setSaveState('saving');
        try {
          const stored = await request<Issue>(
            '/api/issues/' + localPath(sentIssue.id),
            'PATCH',
            {
              ...authored(sentIssue),
              replaceTheme: true,
              audienceId: sentIssue.audienceId,
              revision: basis.revision,
            },
          );
          if (stored.revision < base.current.revision) continue;
          base.current = stored;
          apply(reconcile(sentIssue, active.current, stored));
          races = 0;
        } catch (failure) {
          const remote =
            failure instanceof ApiError && failure.status === 409
              ? (failure.data.issue as Issue | undefined)
              : undefined;
          if (remote && races++ < 4) {
            if (remote.revision < base.current.revision) continue;
            const merged = reconcile(basis, active.current, remote);
            const editor = active.current;
            if (
              !same(basis.content, editor.content) &&
              editor.subject === subjectOf(editor) &&
              (remote.subject === subjectOf(remote) ||
                editor.subject !== basis.subject)
            ) {
              merged.subject = subjectOf(merged);
            }
            base.current = remote;
            apply(merged);
            setConflict(
              'Merged changes from another editor. Your edits took precedence where they overlapped.',
            );
            continue;
          }
          setSaveState('error');
          setSaveError(message(failure));
          throw failure;
        }
      }
      setSaveState('saved');
      return active.current;
    };
    const pending = save();
    currentSave.current = pending;
    try {
      return await pending;
    } finally {
      currentSave.current = null;
    }
  }, [apply, request]);

  const queue = useCallback(() => {
    setSaveState('unsaved');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void flush().catch(() => undefined);
    }, 650);
  }, [flush]);

  function change(update: (issue: Issue) => Issue, key = '') {
    const previous = active.current;
    const next = update(previous);
    if (
      !same(previous.content, next.content) &&
      previous.subject === next.subject
    ) {
      const before = subjectOf(previous);
      const after = subjectOf(next);
      if (before !== after || previous.subject === before) next.subject = after;
    }
    if (same(previous, next)) return;
    if (!same(authored(previous), authored(next))) {
      const time = Date.now();
      if (
        !key ||
        key !== lastEdit.current.key ||
        time - lastEdit.current.time > 1100
      ) {
        undo.current = [
          ...undo.current.slice(1 - HISTORY_LIMIT),
          { before: previous, after: next },
        ];
      } else {
        const latest = undo.current.at(-1);
        if (latest) latest.after = next;
      }
      lastEdit.current = { key, time };
      redo.current = [];
      setHistoryCount({ undo: undo.current.length, redo: redo.current.length });
    }
    apply(next);
    queue();
  }

  function restore(direction: 'undo' | 'redo') {
    const from = direction === 'undo' ? undo : redo;
    const to = direction === 'undo' ? redo : undo;
    const edit = from.current.pop();
    if (!edit) return;
    to.current = [...to.current.slice(1 - HISTORY_LIMIT), edit];
    lastEdit.current = { key: '', time: 0 };
    setHistoryCount({ undo: undo.current.length, redo: redo.current.length });
    const [starting, intended] =
      direction === 'undo'
        ? [edit.after, edit.before]
        : [edit.before, edit.after];
    const merged = reconcile(starting, intended, active.current);
    apply({ ...active.current, ...authored(merged) });
    queue();
  }

  function synchronize(remote: Issue) {
    if (remote.revision < base.current.revision) return;
    apply(reconcile(base.current, active.current, remote));
    base.current = remote;
  }

  useEffect(() => {
    const warning = (event: BeforeUnloadEvent) => {
      if (
        same(authored(base.current), authored(active.current)) &&
        base.current.audienceId === active.current.audienceId
      )
        return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warning);
    return () => {
      window.removeEventListener('beforeunload', warning);
      void flush().catch(() => undefined);
    };
  }, [flush]);

  return {
    issue,
    change,
    flush,
    synchronize,
    restore,
    historyCount,
    saveState,
    saveError,
    conflict,
  };
}
