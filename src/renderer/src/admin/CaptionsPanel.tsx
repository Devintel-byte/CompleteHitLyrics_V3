import { useMemo } from 'react';
import { Trash, UploadSimple, Warning, XCircle } from '@phosphor-icons/react';
import type { QuestionDraft } from '@shared/content';
import { buildSongCaptions, formatTimestamp, parseSrt, validateCaptions } from '@shared/srt';
import { Button, Card, Slider, admin, useRun } from './ui';

/**
 * Caption import and sync for one song version.
 *
 * The preview deliberately shows the split the player will see, because the important thing for the
 * operator to check is that the missing lyric sits in the "after the cut" list and not in the
 * "during listening" one.
 */
export function CaptionsPanel({ draft, editable, durationMs, onChange }: {
  draft: QuestionDraft;
  editable: boolean;
  durationMs: number | null;
  onChange(patch: Partial<QuestionDraft>): void;
}) {
  const { run, busy } = useRun();

  const parsed = useMemo(() => (draft.captionsSrt ? parseSrt(draft.captionsSrt) : null), [draft.captionsSrt]);
  const check = useMemo(
    () => (parsed ? validateCaptions(parsed.cues, draft, durationMs) : null),
    [parsed, draft.listeningStartMs, draft.cutMs, draft.revealEndMs, durationMs], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const split = useMemo(() => {
    if (!parsed || draft.listeningStartMs === null || draft.cutMs === null || draft.revealEndMs === null) return null;
    return buildSongCaptions(parsed.cues, {
      listeningStartMs: draft.listeningStartMs,
      cutMs: draft.cutMs,
      revealEndMs: draft.revealEndMs,
      offsetMs: draft.captionsOffsetMs,
    });
  }, [parsed, draft.listeningStartMs, draft.cutMs, draft.revealEndMs, draft.captionsOffsetMs]);

  const importFile = async () => {
    const result = await run(() => admin().captionsImport(), (r) => (r ? `Loaded ${r.cueCount} cue(s) from "${r.name}".` : 'Import cancelled.'));
    if (result) onChange({ captionsSrt: result.srt, captionsName: result.name, captionsOffsetMs: 0 });
  };

  return (
    <Card
      title="Captions (optional)"
      actions={editable && (
        <>
          <Button variant="secondary" disabled={busy} onClick={importFile} data-testid="import-captions">
            <UploadSimple size={16} /> {draft.captionsSrt ? 'Replace .srt…' : 'Import .srt…'}
          </Button>
          {draft.captionsSrt && (
            <Button variant="ghost" className="text-bad" data-testid="remove-captions"
              onClick={() => onChange({ captionsSrt: null, captionsName: null, captionsOffsetMs: 0 })}>
              <Trash size={16} /> Remove
            </Button>
          )}
        </>
      )}
    >
      {!draft.captionsSrt ? (
        <p className="text-sm text-ink-dim">
          Add a SubRip (<code>.srt</code>) file to show the lyric along the bottom of the screen while the song plays.
          Captions stop at the cut point, so they can never give the answer away. Songs without a file simply show nothing.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm">
            <span className="font-bold text-ink">{draft.captionsName ?? 'captions.srt'}</span>
            <span className="text-ink-faint"> · {parsed?.cues.length ?? 0} cue(s)</span>
          </p>

          {editable && (
            <Slider label="Sync offset" value={draft.captionsOffsetMs} min={-5000} max={5000} step={50}
              format={(v) => `${v > 0 ? '+' : ''}${(v / 1000).toFixed(2)}s`}
              onChange={(v) => onChange({ captionsOffsetMs: v })} testId="captions-offset" />
          )}
          <p className="-mt-2 text-xs text-ink-faint">
            Positive values show each line later. Use this when a caption file was timed against a different edit
            of the track.
          </p>

          {parsed && parsed.warnings.length > 0 && (
            <ul className="space-y-1 rounded-[0.3rem] border border-brand bg-brand-soft p-3 text-xs font-semibold text-ink" data-testid="caption-file-warnings">
              {parsed.warnings.map((w) => <li key={w} className="flex items-start gap-1.5"><Warning size={14} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />{w}</li>)}
            </ul>
          )}
          {check?.errors.map((e) => (
            <p key={e} className="rounded-[0.3rem] border border-bad bg-bad-soft p-3 text-xs font-bold text-ink" data-testid="caption-errors"><XCircle size={14} weight="fill" className="mr-1.5 inline align-[-2px]" aria-hidden="true" />{e}</p>
          ))}
          {check?.warnings.map((w) => (
            <p key={w} className="rounded-[0.3rem] border border-brand bg-brand-soft p-3 text-xs font-semibold text-ink" data-testid="caption-warnings"><Warning size={14} weight="fill" className="mr-1.5 inline align-[-2px]" aria-hidden="true" />{w}</p>
          ))}

          {!split ? (
            <p className="text-sm text-ink-faint">Set the timing markers above to preview how the captions will be split.</p>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2" data-testid="caption-preview">
              <CueList
                title="During listening"
                note="What the player reads while the song plays. Clamped at the cut point."
                cues={split.listening}
                tone="good"
              />
              <CueList
                title="After the cut"
                note="The missing lyric. Only shown on the reveal screen, and only if captions on reveal are enabled."
                cues={split.reveal}
                tone="hot"
              />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function CueList({ title, note, cues, tone }: { title: string; note: string; cues: { startMs: number; endMs: number; text: string }[]; tone: 'good' | 'hot' }) {
  return (
    <div className={`rounded-[0.3rem] border p-3 ${tone === 'good' ? 'border-good' : 'border-hot'}`}>
      <h4 className={`text-xs font-black uppercase tracking-wide ${tone === 'good' ? 'text-good' : 'text-hot'}`}>{title}</h4>
      <p className="mb-2 text-xs text-ink-faint">{note}</p>
      {cues.length === 0 ? (
        <p className="text-xs text-ink-faint">— nothing in this window —</p>
      ) : (
        <ol className="max-h-48 space-y-1 overflow-auto text-xs">
          {cues.map((c, i) => (
            <li key={i} className="flex gap-2">
              <span className="tabular flex-none text-ink-faint">{formatTimestamp(c.startMs).slice(3, 12)}</span>
              <span className="whitespace-pre-line text-ink">{c.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
