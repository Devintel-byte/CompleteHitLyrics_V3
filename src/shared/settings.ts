import { z } from 'zod';
import { DEFAULT_THEME_SHAPE, THEME_PRESETS, type ThemeColors } from './theme';

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #FFB800');
const copyText = (max: number) => z.string().trim().min(1).max(max);

export const PerformanceTitleSchema = z.object({
  minCorrect: z.number().int().min(0).max(20),
  title: copyText(24),
});

export const SettingsSchema = z.object({
  gameplay: z.object({
    songsPerSession: z.number().int().min(1).max(10),
    warmupMs: z.number().int().min(500).max(10000),
    countdownFrom: z.number().int().min(1).max(5),
    countdownStepMs: z.number().int().min(400).max(2000),
    answerMs: z.number().int().min(2000).max(30000),
    correctPoints: z.number().int().min(0).max(100000),
    maxSpeedBonus: z.number().int().min(0).max(100000),
    feedbackMs: z.number().int().min(500).max(10000),
    resultsResetMs: z.number().int().min(5000).max(300000),
    idleTimeoutMs: z.number().int().min(10000).max(600000),
    nicknameMaxLength: z.number().int().min(4).max(24),
    shuffleOptions: z.boolean(),
  }),
  audio: z.object({
    musicVolume: z.number().min(0).max(1),
    uiVolume: z.number().min(0).max(1),
    sfxEnabled: z.boolean(),
    countdownSounds: z.boolean(),
  }),
  confetti: z.object({
    enabled: z.boolean(),
    durationMs: z.number().int().min(300).max(6000),
    intensity: z.number().int().min(1).max(10),
    colors: z.array(hexColor).min(1).max(8),
    sound: z.boolean(),
    reducedMotion: z.enum(['burst-small', 'off']),
  }),
  display: z.object({
    reducedMotion: z.enum(['system', 'on', 'off']),
    leaderboardVisible: z.boolean(),
    performanceTitlesEnabled: z.boolean(),
    leaderboardSize: z.number().int().min(3).max(25),
  }),
  copy: z.object({
    attractHeading: copyText(28),
    attractSubheading: copyText(40),
    playLabel: copyText(12),
    warmupDefaults: z.array(copyText(32)).min(1).max(10),
    correct: copyText(18),
    incorrect: copyText(18),
    timeout: copyText(18),
    resultsHeading: copyText(24),
    performanceTitles: z.array(PerformanceTitleSchema).max(10),
  }),
  branding: z.object({
    logoAssetId: z.string().uuid().nullable(),
    backgroundAssetId: z.string().uuid().nullable(),
  }),
  theme: z.object({
    /** A preset id, or 'custom' when the colours were edited by hand. */
    preset: z.string().min(1).max(40),
    colors: z.object({
      bg: hexColor,
      surface: hexColor,
      ink: hexColor,
      primary: hexColor,
      accent: hexColor,
      hot: hexColor,
      correct: hexColor,
      wrong: hexColor,
    }),
    fontScale: z.number().min(0.8).max(1.4),
    fontWeight: z.union([z.literal(400), z.literal(500), z.literal(600), z.literal(700), z.literal(800)]),
    radiusScale: z.number().min(0).max(2),
    /** Apply the theme to the operator dashboard too, not just the player screens. */
    applyToDashboard: z.boolean(),
  }),
  captions: z.object({
    /** Master switch. Songs without a caption file are unaffected either way. */
    enabled: z.boolean(),
    /** Multiplies the caption type size. 1 = the medium default. */
    fontScale: z.number().min(0.6).max(2),
    /** Show the cut-to-reveal caption (the missing lyric) on the reveal screen. */
    showOnReveal: z.boolean(),
    /** Distance from the bottom edge, in `--u` units. */
    bottomOffset: z.number().min(0).max(20),
  }),
  screens: z.object({
    /** Electron display id for the game window, or null for the primary display. */
    gameDisplayId: z.number().int().nullable(),
    gameFullscreen: z.boolean(),
    /**
     * Kiosk mode: the window owns the screen, with no title bar, no window controls and no way out
     * by ordinary means. This is an application-level kiosk, not operating-system lockdown.
     */
    kiosk: z.boolean(),
    leaderboard: z.object({
      /** Run a dedicated fullscreen leaderboard window on its own display. */
      enabled: z.boolean(),
      displayId: z.number().int().nullable(),
      /** How many places the big screen shows (independent of the player screen). */
      size: z.number().int().min(3).max(50),
      /** Seconds between automatic refreshes; it also refreshes the moment a session ends. */
      refreshSeconds: z.number().int().min(5).max(300),
    }),
  }),
});

export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  gameplay: {
    songsPerSession: 5,
    warmupMs: 2000,
    countdownFrom: 3,
    countdownStepMs: 1000,
    answerMs: 5000,
    correctPoints: 1000,
    maxSpeedBonus: 500,
    feedbackMs: 1500,
    resultsResetMs: 20000,
    idleTimeoutMs: 60000,
    nicknameMaxLength: 16,
    shuffleOptions: true,
  },
  audio: { musicVolume: 0.9, uiVolume: 0.6, sfxEnabled: true, countdownSounds: true },
  confetti: {
    enabled: true,
    durationMs: 1800,
    intensity: 6,
    colors: ['#FFB800', '#00C26E', '#FF3D7F', '#3DA5FF', '#FFFFFF'],
    sound: true,
    reducedMotion: 'burst-small',
  },
  display: { reducedMotion: 'system', leaderboardVisible: true, performanceTitlesEnabled: true, leaderboardSize: 10 },
  copy: {
    attractHeading: 'COMPLETE THE HIT',
    attractSubheading: 'Know your hits?',
    playLabel: 'PLAY',
    warmupDefaults: ['Start strong.', 'Find your groove.', 'Level up.', 'Stay sharp.', 'Final hit.'],
    correct: 'CORRECT!',
    incorrect: 'NOT QUITE',
    timeout: "TIME'S UP",
    resultsHeading: 'NICE PLAY',
    performanceTitles: [
      { minCorrect: 5, title: 'HITMAKER' },
      { minCorrect: 3, title: 'ON BEAT' },
      { minCorrect: 1, title: 'WARMING UP' },
    ],
  },
  branding: { logoAssetId: null, backgroundAssetId: null },
  theme: {
    preset: THEME_PRESETS[0]!.id,
    colors: presetColors(THEME_PRESETS[0]!),
    ...DEFAULT_THEME_SHAPE,
    applyToDashboard: true,
  },
  captions: { enabled: true, fontScale: 1, showOnReveal: true, bottomOffset: 4 },
  screens: {
    gameDisplayId: null,
    gameFullscreen: true,
    kiosk: false,
    leaderboard: { enabled: false, displayId: null, size: 10, refreshSeconds: 20 },
  },
};

/** Picks just the editable colours out of a preset. */
export function presetColors(p: ThemeColors): ThemeColors {
  return { bg: p.bg, surface: p.surface, ink: p.ink, primary: p.primary, accent: p.accent, hot: p.hot, correct: p.correct, wrong: p.wrong };
}

/**
 * Settings written before the theme existed kept the booth's primary and accent colours under
 * `branding`. Those two values are the operator's brand, so they are adopted into the theme rather
 * than dropped. Only applies while the theme's own colours are still untouched, so it never
 * overrides a theme the operator has since chosen, and it stops mattering once settings are saved
 * (the schema drops the old keys at that point).
 */
export function adoptLegacyBrandColors(stored: unknown, settings: Settings): Settings {
  const branding = (stored as { branding?: { primaryColor?: unknown; accentColor?: unknown } } | null)?.branding;
  const primary = typeof branding?.primaryColor === 'string' ? branding.primaryColor : null;
  const accent = typeof branding?.accentColor === 'string' ? branding.accentColor : null;
  if (!primary && !accent) return settings;
  const d = DEFAULT_SETTINGS.theme.colors;
  const t = settings.theme.colors;
  if (t.primary !== d.primary || t.accent !== d.accent) return settings;
  return {
    ...settings,
    theme: {
      ...settings.theme,
      preset: 'custom',
      colors: { ...t, primary: primary ?? t.primary, accent: accent ?? t.accent },
    },
  };
}

/** Deep-merges stored (possibly partial / older) settings over defaults. Arrays replace wholesale. */
export function mergeSettings(base: unknown, override: unknown): unknown {
  if (Array.isArray(override)) return override;
  if (override && typeof override === 'object' && base && typeof base === 'object' && !Array.isArray(base)) {
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [k, v] of Object.entries(override as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = k in out ? mergeSettings(out[k], v) : v;
    }
    return out;
  }
  return override === undefined ? base : override;
}

export function performanceTitle(settings: Settings, correctCount: number): string | null {
  if (!settings.display.performanceTitlesEnabled) return null;
  const sorted = [...settings.copy.performanceTitles].sort((a, b) => b.minCorrect - a.minCorrect);
  return sorted.find((t) => correctCount >= t.minCorrect)?.title ?? null;
}

/** Values that make two leaderboards incomparable. */
export function competitionConfig(settings: Settings, packVersionId: string, roundCount: number) {
  return {
    packVersionId,
    roundCount,
    answerMs: settings.gameplay.answerMs,
    correctPoints: settings.gameplay.correctPoints,
    maxSpeedBonus: settings.gameplay.maxSpeedBonus,
  };
}
