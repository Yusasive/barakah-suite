import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemePicker, ThemeToggle } from './index';
import { applyTheme, readTheme, resolveTheme, THEME_INIT_SCRIPT, THEME_STORAGE_KEY } from './theme';

// jsdom has no matchMedia: a small controllable stand-in for "the device is in dark mode".
const device = {
  matches: false,
  listeners: new Set<() => void>(),
  addEventListener(_t: string, cb: () => void) {
    this.listeners.add(cb);
  },
  removeEventListener(_t: string, cb: () => void) {
    this.listeners.delete(cb);
  },
  setDark(on: boolean) {
    this.matches = on;
    act(() => this.listeners.forEach((l) => l()));
  },
};
beforeAll(() => {
  window.matchMedia = (() => device) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  device.matches = false;
});
afterEach(() => vi.restoreAllMocks());

const html = document.documentElement;
const isDarkNow = () => html.getAttribute('data-theme') === 'dark';

describe('which look a choice means', () => {
  it('Light and Dark are fixed; Device follows the device', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

describe('the remembered choice', () => {
  it('defaults to following the device, and ignores anything unexpected', () => {
    expect(readTheme()).toBe('system');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    expect(readTheme()).toBe('dark');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(readTheme()).toBe('light');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'purple');
    expect(readTheme()).toBe('system');
  });

  it('survives blocked storage: reading falls back to the device, and choosing still changes the page', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readTheme()).toBe('system');
    expect(() => applyTheme('dark')).not.toThrow();
    expect(isDarkNow()).toBe(true);
  });
});

describe('applying a choice', () => {
  it('Dark paints dark and is remembered; Light paints light even on a dark device', () => {
    applyTheme('dark');
    expect(isDarkNow()).toBe(true);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    device.matches = true;
    applyTheme('light');
    expect(isDarkNow()).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('Device forgets the choice and follows the device', () => {
    applyTheme('dark');
    device.matches = true;
    applyTheme('system');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(isDarkNow()).toBe(true);
    device.matches = false;
    applyTheme('system');
    expect(isDarkNow()).toBe(false);
  });
});

describe('the before-paint script agrees with the app', () => {
  const run = () => new Function(THEME_INIT_SCRIPT)();
  const stored: Array<string | null> = [null, 'light', 'dark', 'purple'];

  it.each(stored.flatMap((s) => [true, false].map((d) => [s, d] as const)))(
    'saved %s, device dark=%s: same look as applyTheme would give',
    (saved, deviceDark) => {
      device.matches = deviceDark;
      if (saved !== null) window.localStorage.setItem(THEME_STORAGE_KEY, saved);
      run();
      expect(isDarkNow()).toBe(resolveTheme(readTheme(), deviceDark) === 'dark');
    },
  );

  it('never throws, even when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(run).not.toThrow();
  });
});

describe('the toggle button', () => {
  it('flips light and dark, remembers it, and says its state', () => {
    render(<ThemeToggle />);
    const btn = screen.getByRole('button', { name: 'Dark mode' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(btn);
    expect(isDarkNow()).toBe(true);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    fireEvent.click(btn);
    expect(isDarkNow()).toBe(false);
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('shows the right state when the page was already dark (set by the before-paint script)', () => {
    html.setAttribute('data-theme', 'dark');
    render(<ThemeToggle />);
    expect(screen.getByRole('button', { name: 'Dark mode' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('follows a change made in another tab', () => {
    render(<ThemeToggle />);
    const btn = screen.getByRole('button', { name: 'Dark mode' });
    act(() => {
      window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY }));
    });
    expect(isDarkNow()).toBe(true);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
  });

  it('follows the device while on Device, and stops following once a side is chosen', () => {
    render(<ThemeToggle />);
    const btn = screen.getByRole('button', { name: 'Dark mode' });
    device.setDark(true);
    expect(isDarkNow()).toBe(true);
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    device.setDark(false);
    expect(isDarkNow()).toBe(false);
    act(() => applyTheme('light')); // an explicit choice wins over the device from now on
    device.setDark(true);
    expect(isDarkNow()).toBe(false);
  });
});

describe('the account-menu picker', () => {
  it('offers Light, Dark and Device, marks the current one, and applies a pick', () => {
    render(<ThemePicker />);
    const group = screen.getByRole('group', { name: 'Appearance' });
    const pressed = () =>
      ['Light', 'Dark', 'Device'].filter(
        (n) => screen.getByRole('button', { name: n }).getAttribute('aria-pressed') === 'true',
      );
    expect(group).toBeInTheDocument();
    expect(pressed()).toEqual(['Device']);
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(pressed()).toEqual(['Dark']);
    expect(isDarkNow()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(pressed()).toEqual(['Light']);
    expect(isDarkNow()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Device' }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });
});
