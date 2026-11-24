import { useState } from 'react';
import { Check } from '@phosphor-icons/react';
import { formatMs } from '@shared/timing';
import type { SessionFilter } from '@shared/ipc';
import { Button, Card, Field, StatusBadge, TextInput, admin, cx, fmtDate, inputCls, useConfirm, useLoad, useRun } from '../ui';

export function OverviewSection({ onLaunch }: { onLaunch(): void }) {
  const o = useLoad(() => admin().overview());
  if (o.error) return <p className="text-bad">{o.error}</p>;
  if (!o.data) return <p className="text-ink-dim">Loading…</p>;
  const d = o.data;
  const problems = d.missingMedia.length + d.invalidContent.length;

  return (
    <div className="flex flex-col gap-5">
      {/*
        The hero answers the only question that matters before doors open: can the next person play?
        Status is the headline, the reason is right under it, and the action is beside it.
      */}
      <section className={cx('stub relative overflow-hidden border-2 p-7', d.ready ? 'border-good' : 'border-bad')}
        style={{ background: 'var(--surface)' }} data-testid="readiness">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="min-w-0">
            <p className={cx('h-display text-[3.2rem] leading-none', d.ready ? 'text-good' : 'text-bad')}>
              {d.ready ? 'Ready' : 'Not ready'}
            </p>
            <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-dim">
              {d.ready
                ? `Playing ${d.activePack ? `“${d.activePack.packName}”` : 'the live pack'}. Press Launch game and hand over the screen.`
                : 'The booth will show an operator screen instead of letting someone play.'}
            </p>
            {d.notReadyReasons.map((r) => (
              <p key={r} className="mt-2 text-sm font-semibold text-bad">{r}</p>
            ))}
          </div>
          <div className="flex shrink-0 flex-col items-stretch gap-2">
            <Button className="px-7 py-3.5 text-base" onClick={onLaunch} data-testid="launch-game">Launch game</Button>
            <Button variant="ghost" onClick={() => o.reload()}>Check again</Button>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
        <Card title="Tonight">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 text-sm">
            <Stat label="Live pack" testId="live-pack" value={d.activePack ? `${d.activePack.packName} · v${d.activePack.version}` : 'None chosen'} muted={!d.activePack} />
            <Stat label="Scoreboard" value={d.activeCompetition?.name ?? 'Starts with the next player'} muted={!d.activeCompetition} />
            <Stat label="Games played" testId="completed-count" value={String(d.completedSessions)} />
            <Stat label="Last backup" value={d.lastBackupAt ? fmtDate(d.lastBackupAt) : 'Never'} warn={!d.lastBackupAt} />
          </dl>
        </Card>

        <Card title={problems === 0 ? 'Content check' : `Content check · ${problems}`}>
          {problems === 0 ? (
            <p className="text-sm text-ink-dim">Every song in the live pack has its audio and passes its checks.</p>
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              {d.missingMedia.length > 0 && (
                <div>
                  <p className="font-semibold text-bad">Audio files that have gone missing</p>
                  <ul className="mt-1 text-ink-dim">{d.missingMedia.map((m) => <li key={m.assetId}>{m.originalName}</li>)}</ul>
                </div>
              )}
              {d.invalidContent.map((c) => (
                <div key={c.label}>
                  <p className="font-semibold text-ink">{c.label}</p>
                  <ul className="mt-1 text-bad">{c.issues.map((i) => <li key={i}>{i}</li>)}</ul>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <p className="text-xs leading-relaxed text-ink-faint">
        Version {d.appVersion}<br />Data kept in <span className="break-all">{d.dataPath}</span>
      </p>
    </div>
  );
}

function Stat({ label, value, testId, muted, warn }: { label: string; value: string; testId?: string; muted?: boolean; warn?: boolean }) {
  return (
    <div>
      <dt className="text-xs font-medium text-ink-faint">{label}</dt>
      <dd className={cx('mt-0.5 font-semibold', warn ? 'text-brand' : muted ? 'text-ink-dim' : 'text-ink')} data-testid={testId}>{value}</dd>
    </div>
  );
}

export function SessionsSection() {
  const [filter, setFilter] = useState<Required<Pick<SessionFilter, 'search' | 'status'>> & { from: string; to: string }>({ search: '', status: 'all', from: '', to: '' });
  const query = { search: filter.search, status: filter.status, from: filter.from || null, to: filter.to || null };
  const list = useLoad(() => admin().sessionsList(query), [JSON.stringify(query)]);
  const [open, setOpen] = useState<string | null>(null);
  const { run, busy } = useRun();
  return (
    <div className="grid gap-4 2xl:grid-cols-[1.2fr_1fr]">
      <Card title="Sessions" actions={<Button variant="secondary" disabled={busy} onClick={() => run(() => admin().sessionsExportCsv(query), (r) => r.message)} data-testid="export-csv">Export CSV…</Button>}>
        <div className="mb-3 grid gap-2 md:grid-cols-4">
          <TextInput placeholder="Nickname or session ID" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} aria-label="Search sessions" />
          <select className={inputCls} value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value as typeof filter.status })} aria-label="Status">
            {['all', 'active', 'completed', 'abandoned', 'interrupted'].map((s) => <option key={s} value={s}>{s === 'all' ? 'All statuses' : s}</option>)}
          </select>
          <TextInput type="date" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} aria-label="From date" />
          <TextInput type="date" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} aria-label="To date" />
        </div>
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-surface text-xs uppercase text-ink-faint"><tr><th className="py-2">Started</th><th>Nickname</th><th>Status</th><th>Score</th><th>Correct</th><th>Competition</th></tr></thead>
            <tbody>
              {list.data?.map((s) => (
                <tr key={s.sessionId} className={cx('cursor-pointer border-t border-line hover:bg-surface-2/60', open === s.sessionId && 'bg-surface-2')} onClick={() => setOpen(s.sessionId)} data-testid="session-row">
                  <td className="py-2 text-ink-dim">{fmtDate(s.startedAt)}</td>
                  <td className="max-w-48 truncate font-bold">{s.nickname}</td>
                  <td><StatusBadge status={s.status} /> {s.excluded && <span className="text-xs text-bad">excluded</span>}</td>
                  <td>{s.finalScore ?? '—'}</td>
                  <td>{s.correctCount ?? '—'}/{s.roundCount}</td>
                  <td className="max-w-40 truncate text-xs text-ink-faint">{s.competitionName ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data?.length === 0 && <p className="py-6 text-center text-ink-faint">No sessions.</p>}
        </div>
      </Card>
      {open && <SessionDetailCard id={open} onChanged={() => list.reload()} />}
    </div>
  );
}

function SessionDetailCard({ id, onChanged }: { id: string; onChanged(): void }) {
  const d = useLoad(() => admin().sessionsGet({ id }), [id]);
  const { run } = useRun();
  const [reason, setReason] = useState('');
  if (!d.data) return <Card title="Session">Loading…</Card>;
  const s = d.data;
  return (
    <Card title={<span className="break-all">{s.nickname}</span>}>
      <dl className="mb-3 grid grid-cols-2 gap-2 text-sm">
        <div><dt className="text-ink-faint">Status</dt><dd><StatusBadge status={s.status} /></dd></div>
        <div><dt className="text-ink-faint">Final score</dt><dd className="font-bold">{s.finalScore ?? '—'}</dd></div>
        <div><dt className="text-ink-faint">Started</dt><dd>{fmtDate(s.startedAt)}</dd></div>
        <div><dt className="text-ink-faint">Finished</dt><dd>{fmtDate(s.finishedAt)}</dd></div>
        <div><dt className="text-ink-faint">Total answer time</dt><dd>{s.totalAnswerMs === null ? '—' : formatMs(s.totalAnswerMs)}</dd></div>
        <div><dt className="text-ink-faint">Rules</dt><dd className="text-xs">{s.settings.gameplay.answerMs / 1000}s · {s.settings.gameplay.correctPoints}+{s.settings.gameplay.maxSpeedBonus}</dd></div>
        <div className="col-span-2"><dt className="text-ink-faint">Session ID</dt><dd className="break-all font-mono text-xs">{s.sessionId}</dd></div>
        {s.interruption != null && <div className="col-span-2"><dt className="text-ink-faint">Interruption</dt><dd className="font-mono text-xs">{JSON.stringify(s.interruption)}</dd></div>}
      </dl>
      <h3 className="mb-2 font-extrabold">Rounds</h3>
      <ol className="space-y-2 text-sm" data-testid="round-review">
        {s.rounds.map((r) => (
          <li key={r.roundIndex} className="rounded-[0.3rem] border border-line p-2">
            <div className="flex justify-between"><b>{r.roundIndex + 1}. {r.questionLabel}</b><span>{r.outcome ? <StatusBadge status={r.outcome} /> : <i className="text-ink-faint">not played</i>}</span></div>
            <ul className="mt-1">
              {r.options.map((o, i) => (
                <li key={o.id} className={cx(o.correct && 'text-good', o.id === r.selectedOptionId && !o.correct && 'text-bad')}>
                  {i + 1}. {o.text} {o.correct && <Check size={13} weight="bold" className="inline align-[-1px]" aria-hidden="true" />} {o.id === r.selectedOptionId && <span className="text-xs">picked</span>}
                </li>
              ))}
            </ul>
            {r.outcome && r.outcome !== 'interrupted' && <p className="text-xs text-ink-faint">{r.responseMs !== null ? `${(r.responseMs / 1000).toFixed(3)}s` : ''} · base {r.basePoints} · speed {r.speedBonus} · = {r.roundScore}</p>}
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-3">
        {s.excluded ? (
          <><p className="text-sm text-bad">Excluded: {s.exclusionReason}</p><Button variant="secondary" onClick={async () => { if (await run(() => admin().sessionsSetExcluded({ sessionId: s.sessionId, excluded: false, reason: '' }), 'Session included in rankings again.')) { void d.reload(); onChanged(); } }}>Include again</Button></>
        ) : (
          <><Field label="Exclude from rankings (reason)" className="flex-1"><TextInput value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button variant="danger" onClick={async () => { if (await run(() => admin().sessionsSetExcluded({ sessionId: s.sessionId, excluded: true, reason }), 'Session excluded from rankings.')) { void d.reload(); onChanged(); } }}>Exclude</Button></>
        )}
      </div>
    </Card>
  );
}

export function CompetitionsSection() {
  const list = useLoad(() => admin().competitionsList());
  const [sel, setSel] = useState<string | null>(null);
  const current = sel ?? list.data?.find((c) => c.status === 'active')?.id ?? list.data?.[0]?.id ?? null;
  const board = useLoad(() => (current ? admin().competitionsLeaderboard({ id: current }) : Promise.resolve({ ok: true as const, data: { competitionName: null, entries: [] } })), [current]);
  const [name, setName] = useState('');
  const { run, busy } = useRun();
  const { confirm, dialog } = useConfirm();
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_1.2fr]">
      {dialog}
      <div className="flex flex-col gap-4">
        <Card title="Start a new competition">
          <p className="mb-3 text-sm text-ink-faint">A competition freezes the pack version, scoring and answer time. New sessions join the active competition; older leaderboards are kept. A new competition also starts automatically when those settings change. Each booth machine has its own independent leaderboard.</p>
          <div className="flex items-end gap-2">
            <Field label="Name" className="flex-1"><TextInput value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="competition-name" /></Field>
            <Button disabled={busy || !name.trim()} data-testid="start-competition" onClick={async () => {
              if (!(await confirm('Start new competition?', 'The current leaderboard closes (kept for history) and players start from an empty leaderboard.', { confirmLabel: 'Start', requireTyping: 'START' }))) return;
              const c = await run(() => admin().competitionsStart({ name: name.trim() }), 'New competition started.');
              if (c) { setName(''); setSel(c.id); void list.reload(); }
            }}>Start</Button>
          </div>
        </Card>
        <Card title="Competitions">
          <ul className="space-y-2">
            {list.data?.map((c) => (
              <li key={c.id}>
                <button className={cx('w-full rounded-[0.3rem] border p-3 text-left', current === c.id ? 'border-brand bg-surface-2' : 'border-line')} onClick={() => setSel(c.id)} data-testid="competition-row">
                  <div className="flex items-center justify-between"><b>{c.name}</b><StatusBadge status={c.status} /></div>
                  <p className="text-xs text-ink-faint">{fmtDate(c.startedAt)} – {c.closedAt ? fmtDate(c.closedAt) : 'now'} · {c.sessionCount} sessions · {String(c.config['answerMs'] ?? '?')}ms · {String(c.config['correctPoints'] ?? '?')}+{String(c.config['maxSpeedBonus'] ?? '?')}</p>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card title={`Leaderboard${board.data?.competitionName ? ` — ${board.data.competitionName}` : ''}`}>
        <p className="mb-2 text-xs text-ink-faint">Ranking: score, then correct answers, then lower total answer time (timeouts count as full time). Exact ties share a rank. Only completed, non-excluded sessions appear.</p>
        <table className="w-full text-left text-sm" data-testid="admin-leaderboard">
          <thead className="text-xs uppercase text-ink-faint"><tr><th className="py-2">Rank</th><th>Nickname</th><th>Score</th><th>Correct</th><th>Total time</th></tr></thead>
          <tbody>
            {board.data?.entries.map((e) => (
              <tr key={e.sessionId} className="border-t border-line"><td className="py-1.5 font-black text-brand">#{e.rank}</td><td className="max-w-56 truncate">{e.nickname}</td><td>{e.score}</td><td>{e.correctCount}</td><td>{formatMs(e.totalAnswerMs)}</td></tr>
            ))}
          </tbody>
        </table>
        {board.data?.entries.length === 0 && <p className="py-4 text-center text-ink-faint">No ranked sessions yet.</p>}
      </Card>
    </div>
  );
}

export function MaintenanceSection() {
  const { run, busy } = useRun();
  const { confirm, dialog } = useConfirm();
  const [cleanup, setCleanup] = useState<string[] | null>(null);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {dialog}
      <Card title="Full backup">
        <p className="mb-3 text-sm text-ink-faint">Saves the database (consistent snapshot), settings and all managed media to one .cthbackup file, then verifies it. Store backups on a separate drive.</p>
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => run(() => admin().backupCreate(), (r) => (r.ok ? `${r.message}\n${r.path}` : r.message))} data-testid="backup-create">Create backup…</Button>
          <Button variant="danger" disabled={busy} data-testid="backup-restore" onClick={async () => {
            if (!(await confirm('Restore from backup?', 'All current content, settings, sessions and leaderboards are replaced by the backup. A safety backup of the current data is taken first. Only possible while no player session is running.', { confirmLabel: 'Choose backup…', requireTyping: 'RESTORE' }))) return;
            await run(() => admin().backupRestore({ confirm: true }), (r) => (r.ok ? `${r.message}\nSafety backup: ${r.path}` : r.message));
          }}>Restore backup…</Button>
        </div>
      </Card>
      <Card title="Content packages">
        <p className="mb-3 text-sm text-ink-faint">Move songs and packs between booths. Export from a published pack on the Packs page. Imports are validated completely before anything is changed; imported songs are added as new songs and the pack arrives as a draft for review.</p>
        <Button disabled={busy} onClick={() => run(() => admin().contentImport({ mergeIntoPackId: null }), (r) => [r.message, ...(r.details ?? [])].join('\n'))} data-testid="content-import">Import content package…</Button>
      </Card>
      <Card title="Media cleanup">
        <p className="mb-3 text-sm text-ink-faint">Removes audio and images that no song version (draft, published or archived) or branding setting references. Referenced media are never removed.</p>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={busy} onClick={async () => { const r = await run(() => admin().mediaCleanup({ dryRun: true })); if (r) setCleanup(r.details ?? []); }}>Scan</Button>
          <Button variant="danger" disabled={busy || !cleanup?.length} onClick={async () => {
            if (await confirm('Delete unreferenced media?', `${cleanup?.length} file(s) will be permanently deleted.`, { confirmLabel: 'Delete' })) { if (await run(() => admin().mediaCleanup({ dryRun: false }), (r) => r.message)) setCleanup(null); }
          }}>Delete {cleanup?.length ?? 0} item(s)</Button>
        </div>
        {cleanup && <ul className="mt-2 max-h-40 overflow-auto text-xs text-ink-dim">{cleanup.length ? cleanup.map((c) => <li key={c}>{c}</li>) : <li>Nothing to clean up.</li>}</ul>}
      </Card>
      <Card title="System">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => run(() => admin().openLogs())}>Open logs folder</Button>
          <Button variant="danger" data-testid="quit-app" onClick={async () => { if (await confirm('Exit Complete the Hit?', 'The booth app will close. Players will see the desktop unless the OS kiosk setup relaunches it.', { confirmLabel: 'Exit app' })) await run(() => admin().quitApp({ confirm: true })); }}>Exit application</Button>
        </div>
      </Card>
    </div>
  );
}
