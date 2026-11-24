import { useEffect, useState } from 'react';
import { Check } from '@phosphor-icons/react';
import type { Settings } from '@shared/settings';
import { presetColors } from '@shared/settings';
import { THEME_PRESETS, themeWarnings, type ThemeColors } from '@shared/theme';
import { applyTheme, themeStyle } from '../../lib/use-theme';
import { Button, Card, ColorInput, Field, Slider, Toggle, admin, cx, useLoad, useRun, useSettingsChanged } from '../ui';

const COLOR_FIELDS: { key: keyof ThemeColors; label: string; note: string }[] = [
  { key: 'bg', label: 'Background', note: 'Behind everything' },
  { key: 'surface', label: 'Panels', note: 'Cards and rows' },
  { key: 'ink', label: 'Text', note: 'All reading text' },
  { key: 'primary', label: 'Primary', note: 'Buttons, scores, headings' },
  { key: 'accent', label: 'Accent', note: 'Highlights and focus rings' },
  { key: 'hot', label: 'Highlight', note: 'Glows and emphasis' },
  { key: 'correct', label: 'Correct', note: 'A right answer' },
  { key: 'wrong', label: 'Wrong', note: 'A wrong answer' },
];

const WEIGHTS: { value: Settings['theme']['fontWeight']; label: string }[] = [
  { value: 400, label: 'Light' },
  { value: 500, label: 'Regular' },
  { value: 600, label: 'Medium' },
  { value: 700, label: 'Bold' },
  { value: 800, label: 'Heavy' },
];

export function ThemeSection() {
  const loaded = useLoad(() => admin().settingsGet());
  const [draft, setDraft] = useState<Settings | null>(null);
  const [dirty, setDirty] = useState(false);
  const { run, busy } = useRun();
  const settingsChanged = useSettingsChanged();

  useEffect(() => { if (loaded.data) { setDraft(loaded.data); setDirty(false); } }, [loaded.data]);

  // Live preview: this window re-themes as the operator edits, so the choice is obvious before saving.
  useEffect(() => {
    if (draft?.theme.applyToDashboard) applyTheme(draft.theme);
  }, [draft]);

  if (loaded.error) return <p className="text-bad">{loaded.error}</p>;
  if (!draft) return <p className="text-ink-dim">Loading…</p>;

  const theme = draft.theme;
  const patch = (next: Partial<Settings['theme']>) => { setDraft({ ...draft, theme: { ...theme, ...next } }); setDirty(true); };
  const setColor = (key: keyof ThemeColors, value: string) => patch({ colors: { ...theme.colors, [key]: value }, preset: 'custom' });

  const warnings = themeWarnings(theme.colors);
  const save = async () => {
    const saved = await run(() => admin().settingsUpdate({ settings: draft }), 'Theme saved. Every window updated.');
    if (saved) { setDirty(false); settingsChanged(); void loaded.reload(); }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy || !dirty} onClick={save} data-testid="save-theme">Save theme</Button>
        <Button variant="secondary" disabled={busy || !dirty} onClick={() => { setDraft(loaded.data!); setDirty(false); if (loaded.data) applyTheme(loaded.data.theme); }}>
          Discard changes
        </Button>
        {dirty && <span className="text-sm text-brand">Previewing unsaved changes.</span>}
      </div>

      <Card title="Start from a preset" footnote="Change any colour afterwards and the theme becomes “Custom”.">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="theme-presets">
          {THEME_PRESETS.map((p) => {
            const selected = theme.preset === p.id;
            return (
              <button key={p.id} type="button" data-testid={`preset-${p.id}`}
                onClick={() => patch({ preset: p.id, colors: presetColors(p), ...p.shape })}
                className={cx('panel-flat overflow-hidden p-0 text-left transition-colors', selected ? 'border-brand' : 'hover:border-line-strong')}>
                <PresetSwatch preset={p} />
                <span className="flex items-start justify-between gap-2 px-3 py-2.5">
                  <span>
                    <span className="block font-semibold text-ink">{p.label}</span>
                    <span className="mt-0.5 block text-xs leading-snug text-ink-faint">{p.note}</span>
                  </span>
                  {selected && <Check size={16} className="mt-0.5 shrink-0 text-brand" aria-label="Selected" />}
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
        <Card title="Colours" footnote="Dim text, borders and the readable colour of text on buttons are worked out from these eight, so you cannot end up with an unreadable combination.">
          <div className="grid gap-3 sm:grid-cols-2">
            {COLOR_FIELDS.map((f) => (
              <ColorInput key={f.key} label={f.label} note={f.note} value={theme.colors[f.key]}
                onChange={(v) => setColor(f.key, v)} testId={`color-${f.key}`} />
            ))}
          </div>
          {warnings.length > 0 && (
            <ul className="mt-4 flex flex-col gap-1.5 border-l-4 border-brand bg-brand-soft p-3 text-xs font-medium" data-testid="theme-warnings">
              {warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
        </Card>

        <div className="flex flex-col gap-5">
          <Card title="Type and shape">
            <div className="grid gap-4">
              <Slider label="Text size" value={theme.fontScale} min={0.8} max={1.4} step={0.02}
                format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => patch({ fontScale: v })} testId="font-scale" />
              <Field label="Text weight">
                <div className="flex flex-wrap gap-2" data-testid="font-weight">
                  {WEIGHTS.map((w) => (
                    <Button key={w.value} variant={theme.fontWeight === w.value ? 'primary' : 'secondary'}
                      onClick={() => patch({ fontWeight: w.value })} style={{ fontWeight: w.value }}>{w.label}</Button>
                  ))}
                </div>
              </Field>
              <Slider label="Corner roundness" value={theme.radiusScale} min={0} max={2} step={0.1}
                format={(v) => (v === 0 ? 'Square' : v < 0.8 ? 'Subtle' : v <= 1.2 ? 'Default' : 'Very round')}
                onChange={(v) => patch({ radiusScale: v })} testId="radius-scale" />
              <Toggle label="Use this theme for this window too" checked={theme.applyToDashboard}
                hint="Turn it off to keep the dashboard on the default look while the booth uses your theme."
                onChange={(v) => patch({ applyToDashboard: v })} testId="apply-dashboard" />
            </div>
          </Card>

          <Card title="On the booth screen">
            <ThemePreview theme={theme} copy={draft.copy} />
          </Card>
        </div>
      </div>
    </div>
  );
}

/** The preset drawn with its own tokens, as a miniature of the answer stack players see. */
function PresetSwatch({ preset }: { preset: (typeof THEME_PRESETS)[number] }) {
  return (
    <span className="block border-b-2 border-line p-3"
      style={{ ...themeStyle({ colors: presetColors(preset), fontScale: 1, fontWeight: 600, radiusScale: preset.shape?.radiusScale ?? 1 }), background: 'var(--bg)' }}>
      <span className="mb-2 block h-2 w-14 rounded-full" style={{ background: 'var(--primary)' }} />
      <span className="flex flex-col gap-1">
        {['var(--correct)', 'var(--answer-bg)', 'var(--wrong)'].map((bg, i) => (
          <span key={i} className="block h-3.5 w-full" style={{ background: bg, border: '1.5px solid var(--outline)', borderRadius: 'var(--radius-sm)' }} />
        ))}
      </span>
    </span>
  );
}

/** A miniature round, drawn entirely from the draft theme's tokens. */
function ThemePreview({ theme, copy }: { theme: Settings['theme']; copy: Settings['copy'] }) {
  const answers = [
    { text: 'Dance until the sun comes up', state: 'correct' as const },
    { text: 'Sleep until the rain stops', state: 'wrong' as const },
    { text: 'Wait until the bus arrives', state: 'idle' as const },
  ];
  return (
    <div className="overflow-hidden border-2 border-line" data-testid="theme-preview"
      style={{ ...themeStyle(theme), background: 'var(--bg)', color: 'var(--ink)' }}>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <span style={{ fontFamily: 'var(--display)', fontVariationSettings: "'wdth' 118, 'wght' 800", textTransform: 'uppercase', fontSize: `${1.5 * theme.fontScale}rem`, lineHeight: 1, color: 'var(--ink)' }}>
            Complete it
          </span>
          <span className="tabular text-sm" style={{ color: 'var(--ink-dim)' }}>3 / 5</span>
        </div>

        {answers.map((a) => (
          <div key={a.text} className="flex items-center gap-2 px-3 py-2"
            style={{
              borderRadius: 'var(--radius-sm)',
              border: '2px solid var(--outline)',
              boxShadow: '3px 3px 0 0 var(--outline)',
              background: a.state === 'correct' ? 'var(--correct)' : a.state === 'wrong' ? 'var(--wrong)' : 'var(--answer-bg)',
              color: a.state === 'correct' ? 'var(--correct-ink)' : a.state === 'wrong' ? 'var(--wrong-ink)' : 'var(--answer-ink)',
              fontWeight: 700,
              fontSize: `${0.92 * theme.fontScale}rem`,
            }}>
            <span className="truncate">{a.text}</span>
          </div>
        ))}

        <p className="mx-auto mt-1 max-w-[92%] truncate px-2 py-1 text-center"
          style={{ background: 'color-mix(in srgb, var(--bg) 70%, transparent)', border: '1px solid var(--line)', color: 'var(--ink)', fontSize: `${0.8 * theme.fontScale}rem`, fontWeight: 600 }}>
          …and you said you would
        </p>

        <div className="flex items-center justify-between pt-1">
          <span style={{ fontFamily: 'var(--display)', fontVariationSettings: "'wdth' 118, 'wght' 800", textTransform: 'uppercase', color: 'var(--correct)' }}>{copy.correct}</span>
          <span className="px-3 py-1 text-xs font-bold"
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)', border: '2px solid var(--outline)', boxShadow: '3px 3px 0 0 var(--outline)', borderRadius: 'var(--radius-sm)' }}>
            {copy.playLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
