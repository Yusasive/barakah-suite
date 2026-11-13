'use client';
import { useSyncExternalStore } from 'react';
import { applyTheme, isDark, readTheme, subscribeToTheme, type ThemeChoice } from '../theme';
import { Icon } from './icon';

/**
 * The person's theme, live. `choice` is what they picked (Light, Dark or Device); `dark` is what the page looks like right now.
 * Server-rendered output is always "Device, light", then the browser's real state is read after hydration without a mismatch.
 */
export function useTheme() {
  const choice = useSyncExternalStore(subscribeToTheme, readTheme, (): ThemeChoice => 'system');
  const dark = useSyncExternalStore(subscribeToTheme, isDark, () => false);
  return {
    choice,
    dark,
    setChoice: applyTheme,
    /** Light to Dark and back. Always an explicit choice; "Device" is offered by ThemePicker. */
    toggle: () => applyTheme(isDark() ? 'light' : 'dark'),
  };
}

/**
 * A round button that flips between light and dark. The icon follows the page through CSS (moon in light, sun in dark), so it
 * is right from the very first paint. A toggle button keeps one name and says its state with aria-pressed.
 */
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

/** The three-way choice for account menus: Light, Dark, or follow the device. */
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
