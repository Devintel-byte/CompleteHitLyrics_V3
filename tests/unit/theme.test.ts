import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME_SHAPE, THEME_PRESETS, channelDistance, contrastRatio, isLight, luminance, mix, parseHex, presetById, readableInk, themeCss, themeTokens, themeWarnings,
} from '@shared/theme';
import { DEFAULT_SETTINGS, SettingsSchema, adoptLegacyBrandColors, presetColors } from '@shared/settings';

describe('colour maths', () => {
  it('parses three- and six-digit hex', () => {
    expect(parseHex('#ffffff')).toEqual([255, 255, 255]);
    expect(parseHex('#000')).toEqual([0, 0, 0]);
    expect(parseHex('FF8000')).toEqual([255, 128, 0]);
  });

  it('orders colours by luminance', () => {
    expect(luminance('#000000')).toBe(0);
    expect(luminance('#ffffff')).toBeCloseTo(1, 5);
    expect(luminance('#ffffff')).toBeGreaterThan(luminance('#808080'));
  });

  it('computes contrast symmetrically, with the known black/white ratio', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#123456', '#123456')).toBeCloseTo(1, 5);
  });

  it('mixes towards the second colour', () => {
    expect(mix('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mix('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it('picks readable ink for a background', () => {
    expect(readableInk('#ffffff')).toBe('#0A0A0A');
    expect(readableInk('#000000')).toBe('#FFFFFF');
    expect(readableInk('#FFB800')).toBe('#0A0A0A'); // bright amber needs dark text
  });

  it('classifies light and dark backgrounds', () => {
    expect(isLight('#F6F4F0')).toBe(true);
    expect(isLight('#0B0614')).toBe(false);
  });
});

describe('themeTokens', () => {
  const dark = presetColors(THEME_PRESETS.find((p) => p.id === 'backstage')!);
  const light = presetColors(THEME_PRESETS.find((p) => p.id === 'daylight')!);

  it('passes the operator\'s own choices straight through', () => {
    const t = themeTokens(dark, DEFAULT_THEME_SHAPE);
    expect(t['--bg']).toBe(dark.bg);
    expect(t['--primary']).toBe(dark.primary);
    expect(t['--correct']).toBe(dark.correct);
  });

  it('derives readable ink for coloured buttons in both directions', () => {
    for (const colors of [dark, light]) {
      const t = themeTokens(colors, DEFAULT_THEME_SHAPE);
      expect(contrastRatio(t['--primary-ink']!, colors.primary)).toBeGreaterThan(3);
      expect(contrastRatio(t['--correct-ink']!, colors.correct)).toBeGreaterThan(3);
      expect(contrastRatio(t['--wrong-ink']!, colors.wrong)).toBeGreaterThan(3);
    }
  });

  it('reports the mode so stylesheets can adapt', () => {
    expect(themeTokens(dark, DEFAULT_THEME_SHAPE)['--theme-mode']).toBe('dark');
    expect(themeTokens(light, DEFAULT_THEME_SHAPE)['--theme-mode']).toBe('light');
  });

  it('keeps dim text legible against the background it sits on', () => {
    for (const colors of [dark, light]) {
      const t = themeTokens(colors, DEFAULT_THEME_SHAPE);
      expect(contrastRatio(t['--ink-dim']!, colors.bg)).toBeGreaterThan(2.5);
    }
  });

  it('carries the shape settings through as numbers', () => {
    const t = themeTokens(dark, { fontScale: 1.25, fontWeight: 700, radiusScale: 0 });
    expect(t['--font-scale']).toBe('1.25');
    expect(t['--font-weight']).toBe('700');
    expect(t['--font-weight-strong']).toBe('900'); // capped at 900
    expect(t['--radius-scale']).toBe('0');
  });

  it('emits a CSS block for the chosen selector', () => {
    const css = themeCss(dark, DEFAULT_THEME_SHAPE, '.preview');
    expect(css.startsWith('.preview {')).toBe(true);
    expect(css).toContain(`--bg: ${dark.bg};`);
  });
});

describe('presets', () => {
  it('are all readable enough to ship', () => {
    for (const p of THEME_PRESETS) {
      expect(themeWarnings(presetColors(p)), `preset "${p.id}" has readability warnings`).toEqual([]);
    }
  });

  it('have unique ids and are findable by id', () => {
    const ids = THEME_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(presetById('backstage')?.label).toBe('Backstage');
    expect(presetById('nope')).toBeUndefined();
  });

  it('produce a theme the settings schema accepts', () => {
    for (const p of THEME_PRESETS) {
      const settings = { ...DEFAULT_SETTINGS, theme: { ...DEFAULT_SETTINGS.theme, preset: p.id, colors: presetColors(p), ...p.shape } };
      expect(SettingsSchema.safeParse(settings).success, `preset "${p.id}" is not a valid theme`).toBe(true);
    }
  });
});

describe('themeWarnings', () => {
  const base = presetColors(THEME_PRESETS[0]!);

  it('flags text that cannot be read on the background', () => {
    const warnings = themeWarnings({ ...base, ink: '#111111', bg: '#0B0614' });
    expect(warnings.join(' ')).toMatch(/Text on background/);
  });

  it('flags correct and wrong looking alike', () => {
    const warnings = themeWarnings({ ...base, correct: '#00C26E', wrong: '#00C06D' });
    expect(warnings.join(' ')).toMatch(/Correct and wrong colours look alike/);
  });

  it('does not flag the ordinary green/red pair, which differs in hue rather than lightness', () => {
    // Luminance contrast calls these nearly identical (1.4:1), which is why the check uses
    // channel distance instead.
    expect(contrastRatio('#00C26E', '#FF4D4D')).toBeLessThan(1.6);
    expect(channelDistance('#00C26E', '#FF4D4D')).toBeGreaterThan(120);
    expect(themeWarnings({ ...base, correct: '#00C26E', wrong: '#FF4D4D' })).toEqual([]);
  });

  it('says nothing about a sound theme', () => {
    expect(themeWarnings(base)).toEqual([]);
  });
});

describe('adoptLegacyBrandColors', () => {
  const stored = { branding: { primaryColor: '#C8102E', accentColor: '#00A3AD' } };

  it('carries pre-theme brand colours into the theme', () => {
    const out = adoptLegacyBrandColors(stored, DEFAULT_SETTINGS);
    expect(out.theme.colors.primary).toBe('#C8102E');
    expect(out.theme.colors.accent).toBe('#00A3AD');
    expect(out.theme.preset).toBe('custom');
    // Nothing else about the theme is disturbed.
    expect(out.theme.colors.bg).toBe(DEFAULT_SETTINGS.theme.colors.bg);
    expect(out.theme.fontScale).toBe(DEFAULT_SETTINGS.theme.fontScale);
  });

  it('leaves a theme the operator has already chosen alone', () => {
    const chosen = {
      ...DEFAULT_SETTINGS,
      theme: { ...DEFAULT_SETTINGS.theme, preset: 'afterparty', colors: presetColors(presetById('afterparty')!) },
    };
    expect(adoptLegacyBrandColors(stored, chosen)).toEqual(chosen);
  });

  it('does nothing when there are no legacy colours', () => {
    expect(adoptLegacyBrandColors({ branding: { logoAssetId: null } }, DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
    expect(adoptLegacyBrandColors(null, DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
  });

  it('is idempotent', () => {
    const once = adoptLegacyBrandColors(stored, DEFAULT_SETTINGS);
    expect(adoptLegacyBrandColors(stored, once)).toEqual(once);
  });
});
