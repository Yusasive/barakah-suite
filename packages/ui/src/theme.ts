/**
 * Light and dark mode, in one place for every app (business app, public site, admin console).
 *
 * How it works: dark mode is `data-theme="dark"` on <html>, which re-points the colour tokens (styles/09-dark.css). Light is no
 * attribute. A person's choice is Light, Dark, or Device (follow the operating system) and is remembered in localStorage under
 * `theme`; Device is remembered by forgetting. Nothing else in the apps needs to know how this is stored.
 *
 * To change behaviour, change it HERE: the inline script, the toggle, the account-menu picker and the tests all use this file.
 */

export type ThemeChoice = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Runs in <head> before the first paint, so a person who chose dark never sees a flash of light. Kept dependency-free. */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('${THEME_STORAGE_KEY}');var d=p==='dark'||(p!=='light'&&window.matchMedia('${DARK_QUERY}').matches);if(d)document.documentElement.setAttribute('data-theme','dark');}catch(e){}})();`;

/** Which look a choice means right now. Pure, so it is easy to test. */
export function resolveTheme(choice: ThemeChoice, deviceIsDark: boolean): 'light' | 'dark' {
  return choice === 'dark' || (choice === 'system' && deviceIsDark) ? 'dark' : 'light';
}

/** The remembered choice. Anything unexpected (or blocked storage) means "follow the device". */
export function readTheme(): ThemeChoice {
  if (typeof window === 'undefined') return 'system';
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** Whether the page is dark right now (what is really applied, not what was asked for). */
export function isDark(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-theme') === 'dark'
  );
}

function deviceIsDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.(DARK_QUERY).matches;
}

function paint(look: 'light' | 'dark') {
  if (look === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
}

// ---- keeping every part of the page (and every open tab) in step ----------------------------------------------------------

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let wired = false;

/** Re-applies the remembered choice without saving anything: for changes that happened somewhere else. */
function reapply() {
  paint(resolveTheme(readTheme(), deviceIsDark()));
  emit();
}

function wire() {
  if (wired || typeof window === 'undefined') return;
  wired = true;
  // another tab changed the choice
  window.addEventListener('storage', (e) => {
    if (e.key === null || e.key === THEME_STORAGE_KEY) reapply();
  });
  // the device switched between light and dark, which only matters to someone who chose "Device"
  window.matchMedia?.(DARK_QUERY).addEventListener?.('change', () => {
    if (readTheme() === 'system') reapply();
  });
}

/** For React's useSyncExternalStore. */
export function subscribeToTheme(onChange: () => void): () => void {
  wire();
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

/** Applies and remembers a choice. */
export function applyTheme(choice: ThemeChoice) {
  try {
    if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    /* storage can be blocked; the choice then lasts until the page is closed */
  }
  paint(resolveTheme(choice, deviceIsDark()));
  emit();
}
