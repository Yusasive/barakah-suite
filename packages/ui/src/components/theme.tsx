'use client';
import { useSyncExternalStore } from 'react';
import { applyTheme, isDark, readTheme, subscribeToTheme, type ThemeChoice } from '../theme';
import { Icon } from './icon';

export function useTheme() {
  const choice = useSyncExternalStore(subscribeToTheme, readTheme, (): ThemeChoice => 'system');
  const dark = useSyncExternalStore(subscribeToTheme, isDark, () => false);
  return {
    choice,
    dark,
    setChoice: applyTheme,

    toggle: () => applyTheme(isDark() ? 'light' : 'dark'),
  };
}

export function ThemeToggle({ className }: { className?: string }) {
  const { dark, toggle } = useTheme();
  return (
    <button
      type="button"
      className={['theme-toggle', className].filter(Boolean).join(' ')}
      aria-label="Dark mode"
      aria-pressed={dark}
      title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={toggle}
    >
      <Icon name="moon" className="theme-icon-moon" />
      <Icon name="sun" className="theme-icon-sun" />
    </button>
  );
}

const CHOICES: ReadonlyArray<readonly [ThemeChoice, string]> = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'Device'],
];

export function ThemePicker() {
  const { choice, setChoice } = useTheme();
  return (
    <div className="theme-pick" role="group" aria-label="Appearance">
      <span className="muted small">Appearance</span>
      <div className="segmented">
        {CHOICES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={choice === value}
            onClick={() => setChoice(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
