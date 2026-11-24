import { useEffect, useState } from 'react';
import { SettingsSchema, type Settings } from '@shared/settings';
import { Confetti } from '../../ui/confetti';
import { Button, Card, Field, NumberInput, Slider, TextInput, Toggle, admin, inputCls, useConfirm, useLoad, useRun } from '../ui';

type Path = (string | number)[];
function setIn<T>(obj: T, path: Path, value: unknown): T {
  const copy = structuredClone(obj) as Record<string | number, unknown>;
  let cur = copy;
  path.slice(0, -1).forEach((k) => { cur = cur[k] as Record<string | number, unknown>; });
  cur[path[path.length - 1]!] = value;
  return copy as T;
}

/** Shared editor state for the Game settings and Branding sections. */
function useSettingsForm() {
  const loaded = useLoad(() => admin().settingsGet());
  const [form, setForm] = useState<Settings | null>(null);
  const { run, busy } = useRun();
  useEffect(() => { if (loaded.data) setForm(loaded.data); }, [loaded.data]);
  const parsed = form ? SettingsSchema.safeParse(form) : null;
  const errors = new Map<string, string>(parsed && !parsed.success ? parsed.error.issues.map((i) => [i.path.join('.'), i.message]) : []);
  const dirty = !!form && JSON.stringify(form) !== JSON.stringify(loaded.data);
  const save = async () => {
    if (!form || !parsed?.success) return;
    const r = await run(() => admin().settingsUpdate({ settings: form }), (d) => `Saved. Applies to new sessions only.${d.competitionRolled ? ' A new competition leaderboard started because scoring, timing or pack changed.' : ''}`);
    if (r) { loaded.setData(r.settings); setForm(r.settings); }
  };
  return { form, setForm, set: (p: Path, v: unknown) => form && setForm(setIn(form, p, v)), errors, dirty, save, busy, valid: !!parsed?.success, reload: loaded.reload };
}

function SaveBar({ f }: { f: ReturnType<typeof useSettingsForm> }) {
  return (
    <div className="sticky top-0 z-10 -mx-1 mb-4 flex items-center gap-3 rounded-[0.3rem] border border-line bg-page-2/95 p-3 backdrop-blur">
      <span className="text-sm text-ink-dim">{f.dirty ? 'Unsaved changes. Saved settings apply to new sessions only.' : 'All changes saved.'}</span>
      {!f.valid && <span className="text-sm font-bold text-bad">Fix the highlighted values.</span>}
      <div className="ml-auto flex gap-2">
        <Button variant="secondary" disabled={!f.dirty} onClick={() => f.reload()}>Revert</Button>
        <Button disabled={!f.dirty || !f.valid || f.busy} onClick={f.save} data-testid="save-settings">Save settings</Button>
      </div>
    </div>
  );
}

const sec = (ms: number) => ms / 1000;

export function GameSettingsSection() {
  const f = useSettingsForm();
  const { confirm, dialog } = useConfirm();
  const { run } = useRun();
  const [preview, setPreview] = useState(0);
  if (!f.form) return <p>Loading…</p>;
  const s = f.form;
  const g = s.gameplay;
  const num = (label: string, path: Path, value: number, opts: { min: number; max: number; step?: number; hint?: string; seconds?: boolean; testId?: string }) => (
    <Field label={label} hint={opts.hint ?? `${opts.seconds ? `${sec(opts.min)}–${sec(opts.max)} s` : `${opts.min}–${opts.max}`}`} error={f.errors.get(path.join('.'))}>
      <NumberInput value={opts.seconds ? sec(value) : value} min={opts.seconds ? sec(opts.min) : opts.min} max={opts.seconds ? sec(opts.max) : opts.max} step={opts.step ?? (opts.seconds ? 0.1 : 1)}
        onChange={(v) => f.set(path, opts.seconds ? Math.round(v * 1000) : Math.round(v))} data-testid={opts.testId} />
    </Field>
  );
  return (
    <div>
      {dialog}
      <SaveBar f={f} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Rounds & timers">
          <div className="grid gap-3 md:grid-cols-2">
            {num('Songs per session', ['gameplay', 'songsPerSession'], g.songsPerSession, { min: 1, max: 10, hint: 'The live pack must have exactly this many rounds.' })}
            {num('Warm-up', ['gameplay', 'warmupMs'], g.warmupMs, { min: 500, max: 10000, seconds: true })}
            {num('Countdown starts at', ['gameplay', 'countdownFrom'], g.countdownFrom, { min: 1, max: 5 })}
            {num('Countdown step', ['gameplay', 'countdownStepMs'], g.countdownStepMs, { min: 400, max: 2000, seconds: true })}
            {num('Answer time', ['gameplay', 'answerMs'], g.answerMs, { min: 2000, max: 30000, seconds: true, testId: 'answer-seconds' })}
            {num('Feedback hold after reveal', ['gameplay', 'feedbackMs'], g.feedbackMs, { min: 500, max: 10000, seconds: true })}
            {num('Results auto-reset', ['gameplay', 'resultsResetMs'], g.resultsResetMs, { min: 5000, max: 300000, seconds: true })}
            {num('Idle timeout (outside gameplay)', ['gameplay', 'idleTimeoutMs'], g.idleTimeoutMs, { min: 10000, max: 600000, seconds: true })}
            {num('Nickname max length', ['gameplay', 'nicknameMaxLength'], g.nicknameMaxLength, { min: 4, max: 24 })}
          </div>
          <Toggle label="Shuffle answer order per session (visible order is stored)" checked={g.shuffleOptions} onChange={(v) => f.set(['gameplay', 'shuffleOptions'], v)} />
        </Card>
        <Card title="Scoring">
          <div className="grid gap-3 md:grid-cols-2">
            {num('Correct answer points', ['gameplay', 'correctPoints'], g.correctPoints, { min: 0, max: 100000, testId: 'correct-points' })}
            {num('Maximum speed bonus', ['gameplay', 'maxSpeedBonus'], g.maxSpeedBonus, { min: 0, max: 100000 })}
          </div>
          <p className="mt-3 text-sm text-ink-dim">Maximum score per session: <b>{(g.songsPerSession * (g.correctPoints + g.maxSpeedBonus)).toLocaleString()}</b>. Wrong answers and timeouts score 0. Speed bonus = round(max bonus × time remaining ÷ answer time).</p>
          <p className="mt-2 text-xs text-brand">Changing scoring, answer time or the live pack starts a new competition leaderboard so results stay comparable.</p>
        </Card>
        <Card title="Sound">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label={`Music volume ${Math.round(s.audio.musicVolume * 100)}%`}><input type="range" min={0} max={1} step={0.05} value={s.audio.musicVolume} onChange={(e) => f.set(['audio', 'musicVolume'], Number(e.target.value))} /></Field>
            <Field label={`Interface sound volume ${Math.round(s.audio.uiVolume * 100)}%`}><input type="range" min={0} max={1} step={0.05} value={s.audio.uiVolume} onChange={(e) => f.set(['audio', 'uiVolume'], Number(e.target.value))} /></Field>
          </div>
          <Toggle label="Sound effects" checked={s.audio.sfxEnabled} onChange={(v) => f.set(['audio', 'sfxEnabled'], v)} />
          <Toggle label="Countdown sounds" checked={s.audio.countdownSounds} onChange={(v) => f.set(['audio', 'countdownSounds'], v)} />
          <AudioTest />
        </Card>
        <Card title="Confetti" actions={<Button variant="secondary" onClick={() => setPreview((p) => p + 1)} data-testid="confetti-preview">Preview</Button>}>
          <Toggle label="Confetti on correct answers" checked={s.confetti.enabled} onChange={(v) => f.set(['confetti', 'enabled'], v)} testId="confetti-enabled" />
          <div className="grid gap-3 md:grid-cols-2">
            {num('Duration', ['confetti', 'durationMs'], s.confetti.durationMs, { min: 300, max: 6000, seconds: true })}
            {num('Intensity', ['confetti', 'intensity'], s.confetti.intensity, { min: 1, max: 10 })}
            <Field label="Reduced-motion behaviour">
              <select className={inputCls} value={s.confetti.reducedMotion} onChange={(e) => f.set(['confetti', 'reducedMotion'], e.target.value)}>
                <option value="burst-small">Small gentle burst</option>
                <option value="off">No confetti</option>
              </select>
            </Field>
            <Toggle label="Celebration sound" checked={s.confetti.sound} onChange={(v) => f.set(['confetti', 'sound'], v)} />
          </div>
          <Field label="Colours" error={f.errors.get('confetti.colors') ?? [...f.errors.keys()].filter((k) => k.startsWith('confetti.colors.')).map((k) => f.errors.get(k)).at(0)}>
            <div className="flex flex-wrap gap-2">
              {s.confetti.colors.map((c, i) => (
                <span key={i} className="flex items-center gap-1">
                  <input type="color" value={/^#[0-9a-f]{6}$/i.test(c) ? c : '#ffffff'} onChange={(e) => f.set(['confetti', 'colors', i], e.target.value.toUpperCase())} className="h-10 w-12" aria-label={`Colour ${i + 1}`} />
                  <Button variant="ghost" disabled={s.confetti.colors.length <= 1} onClick={() => f.set(['confetti', 'colors'], s.confetti.colors.filter((_, n) => n !== i))} aria-label="Remove colour">×</Button>
                </span>
              ))}
              {s.confetti.colors.length < 8 && <Button variant="secondary" onClick={() => f.set(['confetti', 'colors'], [...s.confetti.colors, '#FFFFFF'])}>+ Colour</Button>}
            </div>
          </Field>
          <Confetti trigger={preview} durationMs={s.confetti.durationMs} intensity={s.confetti.intensity} colors={s.confetti.colors} reducedMotion={s.confetti.enabled ? 'full' : 'off'} />
        </Card>
        <Card title="Display">
          <Field label="Reduced motion">
            <select className={inputCls} value={s.display.reducedMotion} onChange={(e) => f.set(['display', 'reducedMotion'], e.target.value)}>
              <option value="system">Follow Windows setting</option><option value="on">Always reduce motion</option><option value="off">Full motion</option>
            </select>
          </Field>
          <Toggle label="Show leaderboard to players" checked={s.display.leaderboardVisible} onChange={(v) => f.set(['display', 'leaderboardVisible'], v)} />
          <Toggle label="Show performance titles on results" checked={s.display.performanceTitlesEnabled} onChange={(v) => f.set(['display', 'performanceTitlesEnabled'], v)} />
          {num('Leaderboard entries shown', ['display', 'leaderboardSize'], s.display.leaderboardSize, { min: 3, max: 25 })}
        </Card>
        <Card title="Captions">
          <p className="mb-3 text-sm text-ink-dim">
            Songs with a <code>.srt</code> file show the lyric along the bottom of the screen while the music plays.
            Captions always stop at the cut point, so they cannot reveal the missing lyric. Songs without a file are unaffected.
          </p>
          <div className="grid gap-4">
            <Toggle label="Show captions during play" checked={s.captions.enabled}
              onChange={(v) => f.set(['captions', 'enabled'], v)} testId="captions-enabled" />
            <Toggle label="Show the missing lyric on the reveal screen" checked={s.captions.showOnReveal}
              hint="The answer is already on screen at that point."
              onChange={(v) => f.set(['captions', 'showOnReveal'], v)} testId="captions-on-reveal" />
            <Slider label="Caption size" value={s.captions.fontScale} min={0.6} max={2} step={0.05}
              format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => f.set(['captions', 'fontScale'], v)} testId="captions-size" />
            <Slider label="Distance from the bottom" value={s.captions.bottomOffset} min={0} max={20} step={0.5}
              format={(v) => `${v}u`} onChange={(v) => f.set(['captions', 'bottomOffset'], v)} testId="captions-offset-bottom" />
          </div>
        </Card>
      </div>
      <div className="mt-4">
        <Button variant="danger" onClick={async () => { if (await confirm('Reset all settings?', 'Timers, scoring, copy and branding return to defaults for new sessions.', { confirmLabel: 'Reset' })) { if (await run(() => admin().settingsReset({ confirm: true }), 'Settings reset to defaults.')) void f.reload(); } }}>Reset all settings to defaults</Button>
      </div>
    </div>
  );
}

function AudioTest() {
  const [ok, setOk] = useState<string | null>(null);
  return (
    <div className="mt-2 flex items-center gap-3">
      <Button variant="secondary" data-testid="audio-test" onClick={async () => {
        try {
          const ctx = new AudioContext();
          await ctx.resume();
          const o = ctx.createOscillator();
          const gn = ctx.createGain();
          gn.gain.value = 0.2;
          o.frequency.value = 660;
          o.connect(gn).connect(ctx.destination);
          o.start();
          o.stop(ctx.currentTime + 0.6);
          o.onended = () => void ctx.close();
          setOk(ctx.state === 'running' ? 'Tone played. If you heard nothing, check speakers and Windows output device.' : `Audio state: ${ctx.state}`);
        } catch (e) { setOk(`Audio failed: ${(e as Error).message}`); }
      }}>Audio test</Button>
      {ok && <span className="text-sm text-ink-dim">{ok}</span>}
    </div>
  );
}

export function BrandingSection() {
  const f = useSettingsForm();
  const media = useLoad(() => admin().mediaList());
  const { run } = useRun();
  if (!f.form) return <p>Loading…</p>;
  const s = f.form;
  const c = s.copy;
  const img = (id: string | null) => media.data?.find((m) => m.id === id);
  const text = (label: string, path: Path, value: string, max: number) => (
    <Field label={label} hint={`${value.length}/${max}`} error={f.errors.get(path.join('.'))}>
      <TextInput value={value} maxLength={max} onChange={(e) => f.set(path, e.target.value)} />
    </Field>
  );
  const imagePicker = (label: string, purpose: 'logo' | 'background', key: 'logoAssetId' | 'backgroundAssetId') => (
    <Field label={label} hint="PNG, JPEG or WebP, up to 8 MB. Large images are scaled to fit; they never resize the layout.">
      <div className="flex items-center gap-3">
        {img(s.branding[key]) ? <img src={img(s.branding[key])!.url} alt="" className="h-16 max-w-48 rounded border border-line object-contain" /> : <span className="text-sm text-ink-faint">None</span>}
        <Button variant="secondary" onClick={async () => { const a = await run(() => admin().mediaImportImage({ purpose }), (x) => (x ? 'Image imported. Save settings to apply.' : 'Import cancelled.')); if (a) { await media.reload(); f.set(['branding', key], a.id); } }}>Choose…</Button>
        {s.branding[key] && <Button variant="ghost" onClick={() => f.set(['branding', key], null)}>Remove</Button>}
      </div>
    </Field>
  );
  return (
    <div>
      <SaveBar f={f} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Brand">
          <div className="grid gap-3">
            {imagePicker('Logo', 'logo', 'logoAssetId')}
            {imagePicker('Background artwork', 'background', 'backgroundAssetId')}
            <p className="rounded-[0.3rem] border border-line bg-page-2 p-3 text-xs text-ink-faint">
              Colours live in <b className="text-ink">Theme &amp; look</b>, which sets them for the booth screen,
              the leaderboard display and this dashboard at once. Your brand colours were carried over there.
            </p>
          </div>
        </Card>
        <Card title="Player copy">
          <div className="grid gap-3 md:grid-cols-2">
            {text('Attract heading', ['copy', 'attractHeading'], c.attractHeading, 28)}
            {text('Attract subheading', ['copy', 'attractSubheading'], c.attractSubheading, 40)}
            {text('Play button', ['copy', 'playLabel'], c.playLabel, 12)}
            {text('Results heading', ['copy', 'resultsHeading'], c.resultsHeading, 24)}
            {text('Correct feedback', ['copy', 'correct'], c.correct, 18)}
            {text('Incorrect feedback', ['copy', 'incorrect'], c.incorrect, 18)}
            {text('Timeout feedback', ['copy', 'timeout'], c.timeout, 18)}
          </div>
        </Card>
        <Card title="Default warm-up messages" >
          <p className="mb-2 text-xs text-ink-faint">Used when a pack slot has no warm-up text, and to prefill new packs.</p>
          <div className="grid gap-2">
            {c.warmupDefaults.map((w, i) => text(`Round ${i + 1}`, ['copy', 'warmupDefaults', i], w, 32))}
          </div>
        </Card>
        <Card title="Performance titles">
          <p className="mb-2 text-xs text-ink-faint">Shown on results when the player gets at least this many correct. Highest matching threshold wins.</p>
          {c.performanceTitles.map((t, i) => (
            <div key={i} className="mb-2 grid grid-cols-[8rem_1fr_auto] items-end gap-2">
              <Field label="Min correct"><NumberInput value={t.minCorrect} min={0} max={20} onChange={(v) => f.set(['copy', 'performanceTitles', i, 'minCorrect'], Math.round(v))} /></Field>
              {text('Title', ['copy', 'performanceTitles', i, 'title'], t.title, 24)}
              <Button variant="ghost" onClick={() => f.set(['copy', 'performanceTitles'], c.performanceTitles.filter((_, n) => n !== i))}>Remove</Button>
            </div>
          ))}
          {c.performanceTitles.length < 10 && <Button variant="secondary" onClick={() => f.set(['copy', 'performanceTitles'], [...c.performanceTitles, { minCorrect: 0, title: 'NICE TRY' }])}>+ Title</Button>}
        </Card>
      </div>
    </div>
  );
}
