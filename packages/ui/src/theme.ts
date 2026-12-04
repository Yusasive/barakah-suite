export type ThemeChoice = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY = 'theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('${THEME_STORAGE_KEY}');var d=p==='dark'||(p!=='light'&&window.matchMedia('${DARK_QUERY}').matches);if(d)document.documentElement.setAttribute('data-theme','dark');}catch(e){}})();`;

export function resolveTheme(choice: ThemeChoice, deviceIsDark: boolean): 'light' | 'dark' {
  return choice === 'dark' || (choice === 'system' && deviceIsDark) ? 'dark' : 'light';
}

export function readTheme(): ThemeChoice {
  if (typeof window === 'undefined') return 'system';
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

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

export function subscribeToTheme(onChange: () => void): () => void {
  wire();
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}

export function applyTheme(choice: ThemeChoice) {
  try {
    if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {}
  paint(resolveTheme(choice, deviceIsDark()));
  emit();
}
