/**
 * One theme definition drives every window: the player booth screen, the leaderboard display and the
 * operator dashboard. The operator edits a small set of colours; everything else (dim text, borders,
 * hover states, readable ink on coloured buttons) is derived here so a chosen theme cannot end up
 * with unreadable text.
 */

/** The colours an operator actually picks. Everything else is computed. */
export interface ThemeColors {
  bg: string;
  surface: string;
  ink: string;
  primary: string;
  accent: string;
  hot: string;
  correct: string;
  wrong: string;
}

export interface ThemeShape {
  /** Multiplies the whole fluid type scale. 1 = design default. */
  fontScale: number;
  /** Body text weight. Headlines always use the display face. */
  fontWeight: 400 | 500 | 600 | 700 | 800;
  /** Multiplies corner radius. 0 = square, 1 = default, 2 = very round. */
  radiusScale: number;
}

export interface ThemePreset extends ThemeColors {
  id: string;
  label: string;
  /** Short description shown under the swatch in the dashboard. */
  note: string;
  shape?: Partial<ThemeShape>;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    // Sampled from the Fuze Festival artwork: the night-navy field, the logo blue, sky-blue light.
    id: 'fuze', label: 'Fuze Festival', note: 'Night navy and Fuze blue, from the festival artwork. The default.',
    bg: '#040B2A', surface: '#0B1D5C', ink: '#FFFFFF', primary: '#0051FF', accent: '#6FB2FF', hot: '#6FB2FF', correct: '#19D9A0', wrong: '#FF4A68',
  },
  {
    id: 'backstage', label: 'Backstage', note: 'Oxblood and gold, drawn from the house brand.',
    bg: '#140A0A', surface: '#3D1113', ink: '#F4EDE2', primary: '#F0B429', accent: '#1FA37A', hot: '#FF2400', correct: '#1FA37A', wrong: '#FF2400',
  },
  {
    id: 'afterparty', label: 'Afterparty', note: 'Ultraviolet and hot pink. Late sets and dark rooms.',
    bg: '#0D0718', surface: '#241041', ink: '#F6EEFF', primary: '#C9A6FF', accent: '#35E0C2', hot: '#FF3BA7', correct: '#35E0C2', wrong: '#FF3BA7',
    shape: { radiusScale: 1.3 },
  },
  {
    id: 'soundcheck', label: 'Soundcheck', note: 'Graphite and safety orange. Road-case practical.',
    bg: '#131415', surface: '#242729', ink: '#EFEFEC', primary: '#FF6B1A', accent: '#4FB3D9', hot: '#FFC400', correct: '#5BC236', wrong: '#E8402A',
    shape: { radiusScale: 0.35 },
  },
  {
    id: 'palmwine', label: 'Palm Wine', note: 'Deep green and brass. Warm, unhurried, outdoors.',
    bg: '#0B1410', surface: '#163026', ink: '#F3F0E1', primary: '#E3B23C', accent: '#6FD08C', hot: '#E8743B', correct: '#6FD08C', wrong: '#E8573B',
  },
  {
    id: 'daylight', label: 'Daylight', note: 'For a bright room, a marquee, or a daytime event.',
    bg: '#F5F1E8', surface: '#FFFFFF', ink: '#1A1513', primary: '#B3321C', accent: '#0F7A5A', hot: '#B3321C', correct: '#0F7A5A', wrong: '#C2261B',
    shape: { radiusScale: 1.1 },
  },
  {
    id: 'contrast', label: 'High Contrast', note: 'Maximum legibility, for accessibility reviews.',
    bg: '#000000', surface: '#141414', ink: '#FFFFFF', primary: '#FFE000', accent: '#00E5FF', hot: '#FF00A8', correct: '#00E676', wrong: '#FF1744',
    shape: { fontScale: 1.12, fontWeight: 600, radiusScale: 0.2 },
  },
];

export const DEFAULT_THEME_SHAPE: ThemeShape = { fontScale: 1, fontWeight: 500, radiusScale: 1 };

// ------------------------------------------------------------------ colour maths

function clamp255(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [parseInt(full.slice(0, 2), 16) || 0, parseInt(full.slice(2, 4), 16) || 0, parseInt(full.slice(4, 6), 16) || 0];
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((c) => clamp255(c).toString(16).padStart(2, '0')).join('')}`;
}

/** Perceived lightness, 0 (black) to 1 (white). sRGB relative luminance. */
export function luminance(hex: string): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = parseHex(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** Blends two colours. amount 0 returns `a`, 1 returns `b`. */
export function mix(a: string, b: string, amount: number): string {
  const [r1, g1, b1] = parseHex(a);
  const [r2, g2, b2] = parseHex(b);
  const t = Math.max(0, Math.min(1, amount));
  return toHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/** Black or white, whichever is more readable on `bg`. Used for text on coloured buttons. */
export function readableInk(bg: string): string {
  return contrastRatio(bg, '#000000') >= contrastRatio(bg, '#FFFFFF') ? '#0A0A0A' : '#FFFFFF';
}

export function isLight(hex: string): boolean {
  return luminance(hex) > 0.45;
}

/**
 * How far apart two colours are across the RGB channels, 0 (identical) to 765.
 *
 * Deliberately not a luminance comparison: green and red sit at almost the same lightness, so
 * contrast ratio calls the classic correct/wrong pair indistinguishable when in practice nobody
 * confuses them. Channel distance catches what actually matters here, two colours being near enough
 * to the same colour.
 */
export function channelDistance(a: string, b: string): number {
  const [r1, g1, b1] = parseHex(a);
  const [r2, g2, b2] = parseHex(b);
  return Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2);
}

/** `amount` > 0 lifts a colour towards white on dark themes, towards black on light ones. */
function lift(base: string, amount: number): string {
  return mix(base, isLight(base) ? '#000000' : '#FFFFFF', amount);
}

// ------------------------------------------------------------------ token generation

/**
 * Expands the operator's choices into the full CSS custom-property set the stylesheets consume.
 * Returned keys include the leading `--`, ready for `element.style.setProperty`.
 */
export function themeTokens(colors: ThemeColors, shape: ThemeShape): Record<string, string> {
  const light = isLight(colors.bg);
  const { bg, surface, ink, primary, accent, hot, correct, wrong } = colors;

  // Dim text and hairlines are the ink colour at reduced strength, so they follow light/dark automatically.
  const inkDim = mix(ink, bg, 0.3);
  const inkFaint = mix(ink, bg, 0.55);
  const line = mix(ink, bg, light ? 0.72 : 0.78);
  const lineStrong = mix(ink, bg, 0.5);

  return {
    '--bg': bg,
    '--bg-2': light ? mix(bg, '#000000', 0.05) : lift(bg, 0.06),
    // A second surface step keeps cards readable when they sit on top of each other.
    '--surface': surface,
    '--surface-2': lift(surface, 0.07),
    '--surface-3': lift(surface, 0.13),
    '--ink': ink,
    '--ink-dim': inkDim,
    '--ink-faint': inkFaint,
    '--line': line,
    '--line-strong': lineStrong,

    '--primary': primary,
    '--primary-ink': readableInk(primary),
    '--primary-soft': mix(primary, bg, 0.78),
    '--accent': accent,
    '--accent-ink': readableInk(accent),
    '--accent-soft': mix(accent, bg, 0.78),
    '--hot': hot,
    '--hot-ink': readableInk(hot),
    '--correct': correct,
    '--correct-ink': readableInk(correct),
    '--correct-soft': mix(correct, bg, 0.8),
    '--wrong': wrong,
    '--wrong-ink': readableInk(wrong),
    '--wrong-soft': mix(wrong, bg, 0.8),
    // Focus ring must be visible on every surface, so it is forced away from the background.
    '--focus': contrastRatio(accent, bg) >= 3 ? accent : lift(accent, 0.4),

    // Answer cards are near-white in every theme, tinted towards the theme's own text colour so a
    // warm theme gets warm cards and a cold one gets clean white; their ink is the theme's darkest tone.
    '--answer-bg': light ? '#FFFFFF' : mix('#FFFFFF', ink, 0.6),
    '--answer-ink': light ? mix(ink, '#000000', 0.2) : mix(bg, '#000000', 0.25),
    // Hard screen-print edges: the colour a control's offset shadow is drawn in.
    '--outline': light ? mix(ink, '#000000', 0.12) : mix(bg, '#000000', 0.45),
    '--outline-deep': light ? mix(ink, '#000000', 0.0) : '#000000',
    '--primary-shade': mix(primary, '#000000', 0.45),
    '--correct-glow': mix(correct, ink, 0.45),

    '--font-scale': String(shape.fontScale),
    '--font-weight': String(shape.fontWeight),
    '--font-weight-strong': String(Math.min(900, shape.fontWeight + 200)),
    '--radius-scale': String(shape.radiusScale),
    '--theme-mode': light ? 'light' : 'dark',
  };
}

/** A flat CSS text block, for injecting into a stylesheet or a `style` attribute. */
export function themeCss(colors: ThemeColors, shape: ThemeShape, selector = ':root'): string {
  const entries = Object.entries(themeTokens(colors, shape)).map(([k, v]) => `  ${k}: ${v};`);
  return `${selector} {\n${entries.join('\n')}\n}`;
}

export function presetById(id: string): ThemePreset | undefined {
  return THEME_PRESETS.find((p) => p.id === id);
}

/** Readability problems an operator should know about before saving a custom theme. */
export function themeWarnings(colors: ThemeColors): string[] {
  const out: string[] = [];
  const check = (label: string, fg: string, bg: string, min: number) => {
    const r = contrastRatio(fg, bg);
    if (r < min) out.push(`${label}: contrast ${r.toFixed(1)}:1 is below ${min}:1 and may be hard to read.`);
  };
  check('Text on background', colors.ink, colors.bg, 4.5);
  check('Text on cards', colors.ink, colors.surface, 4.5);
  check('Primary against background', colors.primary, colors.bg, 2.5);
  check('Correct against background', colors.correct, colors.bg, 2.5);
  check('Wrong against background', colors.wrong, colors.bg, 2.5);
  if (channelDistance(colors.correct, colors.wrong) < 120) {
    out.push('Correct and wrong colours look alike; players may not tell results apart.');
  }
  return out;
}
