import {
  DEFAULT_DARK_TOKENS,
  DEFAULT_LIGHT_TOKENS,
  type MioDesignTokens,
  type ThemeMode,
} from '@mio/shared';

const STORAGE_KEY = 'mio.theme';

export function readStoredTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') {
      return val;
    }
  } catch {
    // Ignore storage access errors in private contexts.
  }
  return 'system';
}

export function saveStoredTheme(mode: ThemeMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Ignore storage access errors.
  }
}

export function getSystemColorScheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  return mode === 'system' ? getSystemColorScheme() : mode;
}

export function getDesignTokens(resolved: 'light' | 'dark'): MioDesignTokens {
  return resolved === 'dark' ? DEFAULT_DARK_TOKENS : DEFAULT_LIGHT_TOKENS;
}

export function applyThemeToDocument(mode: ThemeMode): 'light' | 'dark' {
  const resolved = resolveTheme(mode);
  const root = document.documentElement;
  root.classList.add('mio-theme-switching');
  root.setAttribute('data-theme', resolved);
  root.classList.toggle('dark', resolved === 'dark');
  void root.offsetHeight;
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      root.classList.remove('mio-theme-switching');
    });
  } else {
    root.classList.remove('mio-theme-switching');
  }

  const metaColors = document.querySelectorAll('meta[name="theme-color"]');
  metaColors.forEach((meta) => {
    if (!meta.hasAttribute('media')) {
      meta.setAttribute('content', resolved === 'dark' ? '#111312' : '#F5F6F4');
    }
  });
  return resolved;
}
