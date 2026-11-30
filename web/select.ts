import { lazy } from 'react';

// Overview and other screens without a picker can render without the selection library.
const load = () => import('./choice-picker');
export const Select = lazy(async () => ({ default: (await load()).Select }));
export const Option = lazy(async () => ({ default: (await load()).Option }));
export const OptionGroup = lazy(async () => ({
  default: (await load()).OptionGroup,
}));
