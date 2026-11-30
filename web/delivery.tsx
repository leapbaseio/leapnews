import { lazy } from 'react';

export { SendDialog, Report } from './sending';
const loadFlows = () => import('./flows');
export const Automations = lazy(async () => ({
  default: (await loadFlows()).Automations,
}));
export const FlowEditor = lazy(async () => ({
  default: (await loadFlows()).FlowEditor,
}));
