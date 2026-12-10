'use client';
import { useUiText } from './ui-text';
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
  const text = useUiText();
  return (
    <button
      type="button"
      className={['theme-toggle', className].filter(Boolean).join(' ')}
      aria-label={text.theme.darkMode}
      aria-pressed={dark}
      title={dark ? text.theme.toLight : text.theme.toDark}
      onClick={toggle}
    >
      <Icon name="moon" className="theme-icon-moon" />
      <Icon name="sun" className="theme-icon-sun" />
    </button>
  );
}

const CHOICES: ReadonlyArray<readonly [ThemeChoice, 'light' | 'dark' | 'device']> = [
  ['light', 'light'],
  ['dark', 'dark'],
  ['system', 'device'],
];

export function ThemePicker() {
  const { choice, setChoice } = useTheme();
  const text = useUiText();
  return (
    <div className="theme-pick" role="group" aria-label={text.theme.appearance}>
      <span className="muted small">{text.theme.appearance}</span>
      <div className="segmented">
        {CHOICES.map(([value, key]) => (
          <button
            key={value}
            type="button"
            aria-pressed={choice === value}
            onClick={() => setChoice(value)}
          >
            {text.theme[key]}
          </button>
        ))}
      </div>
    </div>
  );
}
