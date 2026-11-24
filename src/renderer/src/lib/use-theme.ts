import { useEffect } from 'react';
import { themeTokens, type ThemeColors, type ThemeShape } from '@shared/theme';

export interface ThemeInput extends ThemeShape {
  colors: ThemeColors;
}

/**
 * Writes the theme onto an element as CSS custom properties. Every stylesheet reads these, so one
 * call restyles the whole window. Defaults to the document root.
 */
export function applyTheme(theme: ThemeInput, target: HTMLElement = document.documentElement): void {
  const tokens = themeTokens(theme.colors, { fontScale: theme.fontScale, fontWeight: theme.fontWeight, radiusScale: theme.radiusScale });
  for (const [key, value] of Object.entries(tokens)) target.style.setProperty(key, value);
  target.dataset['themeMode'] = tokens['--theme-mode'] ?? 'dark';
}

/** Keeps the document in sync with the operator's theme. A null theme leaves the stylesheet defaults. */
export function useTheme(theme: ThemeInput | null | undefined): void {
  useEffect(() => {
    if (!theme) return;
    applyTheme(theme);
  }, [theme]);
}

/** Inline CSS-variable style object, for previewing a theme inside part of a page. */
export function themeStyle(theme: ThemeInput): React.CSSProperties {
  return themeTokens(theme.colors, {
    fontScale: theme.fontScale,
    fontWeight: theme.fontWeight,
    radiusScale: theme.radiusScale,
  }) as unknown as React.CSSProperties;
}
