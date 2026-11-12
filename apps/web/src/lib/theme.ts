export type ThemeChoice = 'light' | 'dark' | 'system';

export function readTheme(): ThemeChoice {
  try {
    const v = window.localStorage.getItem('theme');
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** Applies and remembers a choice. 'system' follows the device and is remembered by forgetting. */
export function applyTheme(choice: ThemeChoice) {
  try {
    if (choice === 'system') window.localStorage.removeItem('theme');
    else window.localStorage.setItem('theme', choice);
  } catch {
    /* storage can be blocked; the choice then lasts until the page is closed */
  }
  const dark =
    choice === 'dark' ||
    (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
}
