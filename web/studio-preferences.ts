import { useState } from 'react';

export type StudioTheme = 'dark' | 'light';

export function readStudioPreference(key: string) {
  try {
    return localStorage.getItem('leapnews.' + key);
  } catch {
    return null;
  }
}

export function writeStudioPreference(key: string, value: string) {
  try {
    localStorage.setItem('leapnews.' + key, value);
  } catch {
    // Allow preferences for the current tab when browser storage is restricted.
  }
}

export function useStudioDismissal(key: string) {
  const [dismissed, setDismissed] = useState(
    () => readStudioPreference(key) === 'dismissed',
  );
  const dismiss = () => {
    writeStudioPreference(key, 'dismissed');
    setDismissed(true);
  };
  return [dismissed, dismiss] as const;
}
