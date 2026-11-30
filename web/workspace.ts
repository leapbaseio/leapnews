import { createContext, useContext } from 'react';
import type { StudioOperator } from '../shared/model';

export interface WorkspaceMembership {
  id: string;
  publication: string;
  role: StudioOperator['role'];
}

export const WorkspaceContext = createContext<WorkspaceMembership | null>(null);

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error('This view requires a workspace.');
  return workspace;
}

export function workspaceRoute(path: string) {
  const match = /^\/studio\/w\/([a-z][a-z0-9]{0,30})(?=\/|$)/.exec(path);
  return (
    match && { id: match[1], path: '/studio' + path.slice(match[0].length) }
  );
}

export function workspaceStudioPath(id: string, path = '/studio') {
  return /^\/studio(?=\/|\?|$)/.test(path) && !/^\/studio\/w(?:\/|$)/.test(path)
    ? '/studio/w/' + id + path.slice('/studio'.length)
    : path;
}

export function workspaceApiPath(id: string, path: string) {
  return '/api/w/' + id + path.slice('/api'.length);
}

export function workspacePublicPath(id: string, path: string) {
  return id === 'default' ? path : '/p/' + id + path;
}
