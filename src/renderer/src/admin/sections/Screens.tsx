import { useEffect, useState } from 'react';
import { ArrowsClockwise } from '@phosphor-icons/react';
import type { Settings } from '@shared/settings';
import type { DisplayInfo } from '@shared/ipc';
import { Button, Card, Field, Select, Slider, Toggle, admin, cx, inputCls, useLoad, useRun, useSettingsChanged } from '../ui';

export function ScreensSection() {
  const loaded = useLoad(() => admin().settingsGet());
  const displays = useLoad(() => admin().displaysList());
  const [draft, setDraft] = useState<Settings | null>(null);
  const [dirty, setDirty] = useState(false);
  const { run, busy } = useRun();
  const settingsChanged = useSettingsChanged();

  useEffect(() => { if (loaded.data) { setDraft(loaded.data); setDirty(false); } }, [loaded.data]);

  if (loaded.error) return <p className="text-bad">{loaded.error}</p>;
  if (!draft) return <p className="text-ink-dim">Loading…</p>;

  const screens = draft.screens;
  const list = displays.data ?? [];
  const patch = (next: Partial<Settings['screens']>) => { setDraft({ ...draft, screens: { ...screens, ...next } }); setDirty(true); };
  const patchBoard = (next: Partial<Settings['screens']['leaderboard']>) => patch({ leaderboard: { ...screens.leaderboard, ...next } });

  const save = async () => {
    const saved = await run(() => admin().settingsUpdate({ settings: draft }), 'Screen layout saved and applied.');
    if (saved) { setDirty(false); settingsChanged(); void loaded.reload(); }
  };

  /*
   * A saved display id can outlive the monitor it referred to: Windows renumbers them when screens
   * are unplugged or the machine restarts with one switched off. The main process already falls back
   * to the primary display in that case, so the page has to show the same thing, or the operator
   * sees an empty selector and no badge and thinks the page is broken.
   */
  const known = (id: number | null) => id !== null && list.some((d) => d.id === id);
  const resolved = (id: number | null) => (known(id) ? String(id) : 'primary');
  const missing = list.length > 0 && (
    (screens.gameDisplayId !== null && !known(screens.gameDisplayId))
    || (screens.leaderboard.enabled && screens.leaderboard.displayId !== null && !known(screens.leaderboard.displayId))
  );
  const clash = screens.leaderboard.enabled && resolved(screens.leaderboard.displayId) === resolved(screens.gameDisplayId);
  const options = (also: string) => [
    { value: 'primary', label: `Primary display${also}` },
    ...list.filter((d) => !d.primary).map((d) => ({ value: String(d.id), label: d.label })),
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy || !dirty} onClick={save} data-testid="save-screens">Save layout</Button>
        <Button variant="secondary" disabled={busy}
          onClick={() => run(() => admin().screensApply(), (r) => `Game on ${r.gameDisplay}${r.leaderboardDisplay ? `, leaderboard on ${r.leaderboardDisplay}` : ''}.`)}
          data-testid="apply-screens">Put windows back</Button>
        <Button variant="ghost" onClick={() => void displays.reload()}><ArrowsClockwise size={16} /> Rescan</Button>
      </div>

      <Card title="Monitors" footnote="Windows numbers these, and the numbering can change when a monitor is unplugged or the machine restarts with a screen off. If a saved display is missing, that window opens on the primary one instead.">
        {displays.error && <p className="text-bad">{displays.error}</p>}
        <div className="flex flex-wrap items-start gap-4" data-testid="display-list">
          {list.map((d) => <DisplayCard key={d.id} d={d} screens={screens} resolved={resolved} />)}
        </div>
        {missing && (
          <p className="mt-4 border-l-4 border-brand bg-brand-soft p-3 text-sm" data-testid="display-missing">
            A monitor this booth was set to use is not connected, so that window is on the primary display
            instead. Pick the screen you want and save to settle it.
          </p>
        )}
        {list.length === 1 && (
          <p className="mt-4 max-w-[60ch] text-sm text-ink-dim">
            Only one monitor is connected. Plug in a second one to put the leaderboard on its own screen for the
            audience.
          </p>
        )}
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="The game">
          <div className="grid gap-4">
            <Field label="Show it on">
              <Select value={resolved(screens.gameDisplayId)} label="Show the game on" testId="game-display"
                onChange={(v) => patch({ gameDisplayId: v === 'primary' ? null : Number(v) })}
                items={options(' (follow Windows)')} />
            </Field>
            <Toggle label="Fill the screen" checked={screens.gameFullscreen} testId="game-fullscreen"
              hint="Full screen on the monitor above, with no window border."
              onChange={(v) => patch({ gameFullscreen: v })} />
            <Toggle label="Kiosk mode" checked={screens.kiosk} testId="game-kiosk"
              hint="The game owns the screen: no title bar, no window controls, and no ordinary way out. Press Ctrl+Shift+A to reach this dashboard again."
              onChange={(v) => patch({ kiosk: v })} />
            <p className="border-l-4 border-line bg-page-2 p-3 text-xs leading-relaxed text-ink-faint">
              Kiosk mode locks the <em>application</em>, not Windows. Someone at the keyboard can still reach the
              desktop. For an unattended booth, apply the operating-system lockdown in DEPLOYMENT.md as well.
              A run started with <code>--windowed</code> ignores both of these so it cannot take over your desktop.
            </p>
          </div>
        </Card>

        <Card title="The leaderboard screen">
          <div className="grid gap-4">
            <Toggle label="Run a leaderboard on its own monitor" checked={screens.leaderboard.enabled}
              hint="Opens a full-screen scoreboard for the audience and leaves it there. It updates the moment a player finishes, and it never takes focus from the booth."
              onChange={(v) => patchBoard({ enabled: v })} testId="board-enabled" />
            <Field label="Show it on">
              <Select value={resolved(screens.leaderboard.displayId)}
                disabled={!screens.leaderboard.enabled} label="Show the leaderboard on" testId="board-display"
                onChange={(v) => patchBoard({ displayId: v === 'primary' ? null : Number(v) })}
                items={options('')} />
            </Field>
            {clash && (
              <p className="border-l-4 border-brand bg-brand-soft p-3 text-xs font-medium" data-testid="same-display-warning">
                The game and the leaderboard are on the same monitor, so the leaderboard will cover the game. Give one
                of them a different screen.
              </p>
            )}
            <Slider label="Places shown" value={screens.leaderboard.size} min={3} max={50} step={1}
              format={(v) => `Top ${v}`} onChange={(v) => patchBoard({ size: v })} testId="board-size" />
            <Slider label="Check for new scores every" value={screens.leaderboard.refreshSeconds} min={5} max={300} step={5}
              format={(v) => `${v}s`} onChange={(v) => patchBoard({ refreshSeconds: v })} testId="board-refresh" />
          </div>
        </Card>
      </div>

      {/* A hidden native select keeps the saved values reachable for keyboard-only operation. */}
      <noscript><select className={inputCls} /></noscript>
    </div>
  );
}

/** A proportional sketch of the monitor, so a portrait or ultrawide screen is obvious at a glance. */
function DisplayCard({ d, screens, resolved }: { d: DisplayInfo; screens: Settings['screens']; resolved(id: number | null): string }) {
  const on = (id: number | null) => (resolved(id) === 'primary' ? d.primary : resolved(id) === String(d.id));
  const isGame = on(screens.gameDisplayId);
  const isBoard = screens.leaderboard.enabled && on(screens.leaderboard.displayId);
  const ratio = d.bounds.width / Math.max(1, d.bounds.height);
  return (
    <div className="flex w-44 flex-col gap-2" data-testid="display-card">
      <div className={cx('grid place-items-center border-2 bg-page p-2', isGame || isBoard ? 'border-brand' : 'border-line')}
        style={{ aspectRatio: String(ratio) }}>
        <div className="flex flex-col items-center gap-1">
          {isGame && <span className="bg-brand px-1.5 py-0.5 text-[0.6rem] font-bold text-brand-ink">GAME</span>}
          {isBoard && <span className="bg-accent px-1.5 py-0.5 text-[0.6rem] font-bold text-accent-ink">BOARD</span>}
          {!isGame && !isBoard && <span className="text-[0.65rem] font-semibold text-ink-faint">Unused</span>}
        </div>
      </div>
      <div className="leading-tight">
        <p className="truncate text-sm font-semibold text-ink">{d.label.split(' — ')[0]}</p>
        <p className="tabular text-xs text-ink-faint">{d.bounds.width}×{d.bounds.height}{d.internal ? ' · built in' : ''}</p>
      </div>
    </div>
  );
}
