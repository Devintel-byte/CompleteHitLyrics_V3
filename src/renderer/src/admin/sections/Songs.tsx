import { useEffect, useMemo, useState } from 'react';
import { ArrowCounterClockwise, ArrowLeft, Copy, EyeSlash, FileAudio, Plus, Trash } from '@phosphor-icons/react';
import { DIFFICULTIES, DIFFICULTY_LABEL, EMPTY_DRAFT, validateQuestionForPublish, type QuestionDraft } from '@shared/content';
import type { MediaAssetDto, QuestionVersionDto, SongListItem } from '@shared/ipc';
import { Timeline } from '../Timeline';
import { CaptionsPanel } from '../CaptionsPanel';
import { Button, Card, Field, IssueList, StatusBadge, TextInput, admin, cx, fmtDate, inputCls, useConfirm, useLoad, useRun } from '../ui';

export function SongsSection() {
  const [filter, setFilter] = useState({ search: '', status: 'all' as const as 'all' | 'draft' | 'published' | 'archived', difficulty: 'all' as 'all' | (typeof DIFFICULTIES)[number] });
  const list = useLoad(() => admin().songsList(filter), [filter]);
  const [openSong, setOpenSong] = useState<string | 'new' | null>(null);
  const { run } = useRun();
  const { confirm, dialog } = useConfirm();

  if (openSong) return <SongEditor songId={openSong === 'new' ? null : openSong} onClose={() => { setOpenSong(null); void list.reload(); }} onOpen={setOpenSong} />;

  return (
    <Card title="Song library" actions={<Button onClick={() => setOpenSong('new')} data-testid="new-song"><Plus size={16} /> New song</Button>}>
      {dialog}
      <div className="mb-4 grid gap-3 md:grid-cols-[1fr_auto_auto]">
        <TextInput placeholder="Search title, artist, genre, tag…" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} aria-label="Search songs" data-testid="song-search" />
        <select className={inputCls} value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value as typeof filter.status })} aria-label="Status filter">
          {['all', 'draft', 'published', 'archived'].map((s) => <option key={s} value={s}>{s === 'all' ? 'All statuses' : s}</option>)}
        </select>
        <select className={inputCls} value={filter.difficulty} onChange={(e) => setFilter({ ...filter, difficulty: e.target.value as typeof filter.difficulty })} aria-label="Difficulty filter">
          <option value="all">All difficulties</option>
          {DIFFICULTIES.map((d) => <option key={d} value={d}>{DIFFICULTY_LABEL[d]}</option>)}
        </select>
      </div>
      {list.error && <p className="text-bad">{list.error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-ink-faint"><tr><th className="py-2">Internal title</th><th>Artist</th><th>Difficulty</th><th>Status</th><th>Version</th><th>Problems</th><th>Updated</th><th /></tr></thead>
          <tbody>
            {list.data?.map((s: SongListItem) => (
              <tr key={s.songId} className="border-t border-line hover:bg-surface-2/50" data-testid="song-row">
                <td className="py-2 font-bold"><button className="text-left underline-offset-2 hover:underline" onClick={() => setOpenSong(s.songId)}>{s.internalTitle}</button></td>
                <td>{s.artist}</td>
                <td>{DIFFICULTY_LABEL[s.difficulty]}</td>
                <td><StatusBadge status={s.latestStatus} /> {s.hasDraft && s.latestStatus !== 'draft' && <span className="text-xs text-accent">+ draft</span>}</td>
                <td>v{s.latestVersion}</td>
                <td>{s.issueCount ? <span className="font-bold text-bad">{s.issueCount}</span> : <span className="text-good">—</span>}</td>
                <td className="text-ink-faint">{fmtDate(s.updatedAt)}</td>
                <td className="text-right whitespace-nowrap">
                  <Button variant="ghost" aria-label="Duplicate" title="Duplicate" onClick={async () => { if (await run(() => admin().songsDuplicate({ id: s.songId }), 'Song duplicated as a new draft.')) void list.reload(); }}><Copy size={16} /></Button>
                  {s.archived ? (
                    <Button variant="ghost" aria-label="Enable song" title="Enable" data-testid="row-enable" onClick={async () => { if (await run(() => admin().songsUnarchive({ id: s.songId }), 'Song enabled.')) void list.reload(); }}><ArrowCounterClockwise size={16} /></Button>
                  ) : (
                    <Button variant="ghost" aria-label="Disable song" title="Disable" data-testid="row-disable" onClick={async () => {
                      if (!(await confirm('Disable song?', 'Disabled songs cannot be added to new packs. Published packs and past sessions are unaffected, and you can enable it again at any time.', { confirmLabel: 'Disable' }))) return;
                      if (await run(() => admin().songsArchive({ id: s.songId }), 'Song disabled.')) void list.reload();
                    }}><EyeSlash size={16} /></Button>
                  )}
                  <Button variant="ghost" className="text-bad hover:bg-bad-soft" aria-label="Delete song" title="Delete permanently" data-testid="row-delete" onClick={async () => {
                    if (!(await confirm('Delete song permanently?', `"${s.internalTitle}" and all of its versions will be permanently deleted. This cannot be undone. Songs used by a pack or already played are protected and cannot be deleted — disable those instead.`, { confirmLabel: 'Delete permanently', requireTyping: 'DELETE' }))) return;
                    if (await run(() => admin().songsDelete({ id: s.songId }), 'Song deleted.')) void list.reload();
                  }}><Trash size={16} /></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data?.length === 0 && <p className="py-6 text-center text-ink-faint">No songs match.</p>}
      </div>
    </Card>
  );
}

function SongEditor({ songId, onClose, onOpen }: { songId: string | null; onClose(): void; onOpen(id: string): void }) {
  const song = useLoad(() => (songId ? admin().songsGet({ id: songId }) : Promise.resolve({ ok: true as const, data: null })), [songId]);
  const versions = song.data?.versions ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const version: QuestionVersionDto | null = versions.find((v) => v.id === selectedId) ?? versions.find((v) => v.status === 'draft') ?? versions[0] ?? null;
  const [draft, setDraft] = useState<QuestionDraft>(EMPTY_DRAFT);
  const [audio, setAudio] = useState<MediaAssetDto | null>(null);
  const [dirty, setDirty] = useState(false);
  const { run, busy } = useRun();
  const { confirm, dialog } = useConfirm();
  const editable = !version || version.status === 'draft';

  useEffect(() => {
    if (version) { setDraft(version.draft); setAudio(version.audio); setDirty(false); }
    else if (!songId) { setDraft(EMPTY_DRAFT); setAudio(null); }
  }, [version?.id, version?.updatedAt, songId]); // eslint-disable-line react-hooks/exhaustive-deps

  const issues = useMemo(() => validateQuestionForPublish(draft, audio ? { exists: audio.fileExists, readable: audio.fileExists && (audio.durationMs ?? 0) > 0, durationMs: audio.durationMs } : null), [draft, audio]);
  const update = (patch: Partial<QuestionDraft>) => { setDraft((d) => ({ ...d, ...patch })); setDirty(true); };

  const save = async () => {
    if (!draft.internalTitle.trim()) return run(async () => ({ ok: false, error: { code: 'VALIDATION', message: 'Internal title is required to save.' } }));
    if (!songId) {
      const created = await run(() => admin().songsCreate({ draft }), 'Draft created.');
      if (created) onOpen(created.songId);
      return created;
    }
    const saved = await run(() => admin().songsSaveDraft({ versionId: version!.id, draft }), 'Draft saved.');
    if (saved) { setDirty(false); await song.reload(); setSelectedId(saved.id); }
    return saved;
  };

  const importAudio = async () => {
    const asset = await run(() => admin().mediaImportAudio(), (a) => (a ? `Imported "${a.originalName}" into managed storage.` : 'Import cancelled.'));
    if (asset) {
      setAudio(asset);
      update({ audioAssetId: asset.id, listeningStartMs: draft.listeningStartMs ?? 0, cutMs: draft.cutMs ?? Math.min(asset.durationMs ?? 0, 10000), revealEndMs: draft.revealEndMs ?? Math.min(asset.durationMs ?? 0, 14000) });
    }
  };

  const fieldError = (f: string) => issues.find((i) => i.field === f && i.severity === 'error')?.message ?? null;

  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={async () => { if (!dirty || (await confirm('Discard changes?', 'You have unsaved changes.', { confirmLabel: 'Discard' }))) onClose(); }}><ArrowLeft size={16} aria-hidden="true" /> Library</Button>
        <h2 className="text-xl font-extrabold">{songId ? song.data?.internalTitle : 'New song'}</h2>
        {version && <StatusBadge status={version.status} />}
        {version && <span className="text-sm text-ink-faint">v{version.version}</span>}
        <div className="ml-auto flex flex-wrap gap-2">
          {versions.length > 1 && (
            <select className={inputCls} value={version?.id} onChange={(e) => setSelectedId(e.target.value)} aria-label="Version">
              {versions.map((v) => <option key={v.id} value={v.id}>v{v.version} — {v.status}</option>)}
            </select>
          )}
          {editable && <Button onClick={save} disabled={busy || !dirty} data-testid="save-draft">Save draft</Button>}
          {editable && songId && (
            <Button variant="primary" className="bg-good border-good" disabled={busy || dirty || issues.some((i) => i.severity === 'error')} data-testid="publish-song"
              title={dirty ? 'Save first' : undefined}
              onClick={async () => { if (await run(() => admin().songsPublish({ id: version!.id }), 'Published. Packs use exact versions: update packs to use this version.')) await song.reload(); }}>Publish</Button>
          )}
          {!editable && version?.status === 'published' && (
            <Button onClick={async () => { const d = await run(() => admin().songsNewDraft({ id: version.id }), 'New draft version created. The published version is unchanged.'); if (d) { await song.reload(); setSelectedId(d.id); } }} data-testid="edit-as-draft">Edit as new draft</Button>
          )}
          {editable && version && (
            <Button variant="ghost" onClick={async () => { if (await confirm('Delete draft?', 'This draft version will be deleted. Published versions are not affected.', { confirmLabel: 'Delete draft' })) { if (await run(() => admin().songsDeleteDraft({ id: version.id }), 'Draft deleted.')) { if (versions.length > 1) { await song.reload(); setSelectedId(null); } else onClose(); } } }}>Delete draft</Button>
          )}
          {songId && (song.data?.archived
            ? <Button variant="secondary" data-testid="enable-song" onClick={async () => { if (await run(() => admin().songsUnarchive({ id: songId }), 'Song enabled.')) await song.reload(); }}>Enable</Button>
            : <Button variant="danger" data-testid="disable-song" onClick={async () => { if (await confirm('Disable song?', 'Disabled songs cannot be added to new packs. Published packs and past sessions are unaffected, and you can enable it again at any time.', { confirmLabel: 'Disable' })) { if (await run(() => admin().songsArchive({ id: songId }), 'Song disabled.')) onClose(); } }}>Disable</Button>
          )}
          {songId && (
            <Button variant="danger" data-testid="delete-song" onClick={async () => {
              if (!(await confirm('Delete song permanently?', 'This song and all of its versions will be permanently deleted. This cannot be undone. Songs used by a pack or already played are protected and cannot be deleted — disable those instead.', { confirmLabel: 'Delete permanently', requireTyping: 'DELETE' }))) return;
              if (await run(() => admin().songsDelete({ id: songId }), 'Song deleted.')) onClose();
            }}>Delete song</Button>
          )}
        </div>
      </div>
      {!editable && <p className="rounded-[0.3rem] border border-accent bg-accent-soft p-3 text-sm text-ink">This version is {version?.status} and cannot be changed. Use “Edit as new draft”: history and past sessions keep this exact version.</p>}

      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card title="Audio & timing">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <FileAudio size={18} />
            <span className="text-sm">{audio ? <>{audio.originalName} · {((audio.durationMs ?? 0) / 1000).toFixed(2)}s{!audio.fileExists && <b className="text-bad"> · FILE MISSING</b>}</> : <i className="text-ink-faint">No audio selected</i>}</span>
            {editable && <Button variant="secondary" onClick={importAudio} disabled={busy} data-testid="import-audio">{audio ? 'Replace audio…' : 'Import audio…'}</Button>}
          </div>
          {audio && audio.durationMs ? (
            <Timeline url={audio.url} durationMs={audio.durationMs} disabled={!editable}
              markers={{ listeningStartMs: draft.listeningStartMs, cutMs: draft.cutMs, revealEndMs: draft.revealEndMs }}
              onChange={(m) => update(m)} />
          ) : <p className="text-sm text-ink-faint">Imported audio is copied into the app’s managed storage, so the original file or USB drive is not needed afterwards. Importing audio does not grant permission to use it: record rights review below.</p>}
          {['listeningStartMs', 'cutMs', 'revealEndMs'].map((f) => fieldError(f) && <p key={f} className="mt-1 text-sm font-bold text-bad">{fieldError(f)}</p>)}
        </Card>

        <Card title="Answers">
          <fieldset disabled={!editable} className="flex flex-col gap-3">
            <legend className="mb-2 text-xs text-ink-faint">Exactly one answer must be correct. The CORRECT tag is only visible here, never to players before the reveal.</legend>
            {[0, 1, 2].map((i) => (
              <div key={i} className={cx('rounded-[0.3rem] border-2 p-3', draft.correctIndex === i ? 'border-good bg-good-soft/60' : 'border-line')}>
                <div className="mb-2 flex items-center justify-between">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-bold">
                    <input type="radio" name="correct" className="h-5 w-5 accent-[var(--correct)]" checked={draft.correctIndex === i} onChange={() => update({ correctIndex: i })} data-testid={`correct-${i}`} />
                    Answer {'ABC'[i]}
                  </label>
                  {draft.correctIndex === i && <span className="rounded-full bg-good px-2 py-0.5 text-xs font-black text-brand-ink" data-testid="correct-tag">CORRECT</span>}
                </div>
                <TextInput className="w-full" value={draft.answers[i]} maxLength={80} data-testid={`answer-input-${i}`}
                  onChange={(e) => { const a = [...draft.answers] as QuestionDraft['answers']; a[i] = e.target.value; update({ answers: a }); }} />
                {issues.filter((x) => x.field === `answers.${i}`).map((x, n) => <p key={n} className={cx('mt-1 text-xs font-bold', x.severity === 'error' ? 'text-bad' : 'text-brand')}>{x.message}</p>)}
              </div>
            ))}
            {fieldError('correctIndex') && <p className="text-sm font-bold text-bad">{fieldError('correctIndex')}</p>}
            <AnswerPreview answers={draft.answers} />
          </fieldset>
        </Card>
      </div>

      <CaptionsPanel draft={draft} editable={editable} durationMs={audio?.durationMs ?? null} onChange={update} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Details">
          <fieldset disabled={!editable} className="grid gap-3 md:grid-cols-2">
            <Field label="Internal title" error={fieldError('internalTitle')}><TextInput value={draft.internalTitle} maxLength={120} onChange={(e) => update({ internalTitle: e.target.value })} data-testid="internal-title" /></Field>
            <Field label="Difficulty">
              <select className={inputCls} value={draft.difficulty} onChange={(e) => update({ difficulty: e.target.value as QuestionDraft['difficulty'] })}>
                {DIFFICULTIES.map((d) => <option key={d} value={d}>{DIFFICULTY_LABEL[d]}</option>)}
              </select>
            </Field>
            <Field label="Song title" error={fieldError('songTitle')}><TextInput value={draft.songTitle} maxLength={120} onChange={(e) => update({ songTitle: e.target.value })} data-testid="song-title" /></Field>
            <Field label="Artist" error={fieldError('artist')}><TextInput value={draft.artist} maxLength={120} onChange={(e) => update({ artist: e.target.value })} data-testid="artist" /></Field>
            <Field label="Genre"><TextInput value={draft.genre} maxLength={60} onChange={(e) => update({ genre: e.target.value })} /></Field>
            <Field label="Era / custom tags" hint="Comma separated"><TextInput value={draft.tags.join(', ')} onChange={(e) => update({ tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 20) })} /></Field>
          </fieldset>
        </Card>
        <Card title="Approval & rights review">
          <fieldset disabled={!editable} className="grid gap-3">
            <Field label="Approval notes"><textarea className={inputCls} rows={3} maxLength={2000} value={draft.approvalNotes} onChange={(e) => update({ approvalNotes: e.target.value })} /></Field>
            <Field label="Rights review notes" hint="Record who approved use of this audio and lyric excerpt. Importing a file does not grant usage rights."><textarea className={inputCls} rows={3} maxLength={2000} value={draft.rightsNotes} onChange={(e) => update({ rightsNotes: e.target.value })} /></Field>
          </fieldset>
          <h3 className="mb-2 mt-4 text-sm font-extrabold uppercase text-ink-faint">Publish check</h3>
          <IssueList issues={issues} testId="song-issues" />
          {version?.publishedAt && <p className="mt-3 text-xs text-ink-faint">Published {fmtDate(version.publishedAt)}</p>}
        </Card>
      </div>
    </div>
  );
}

/** Shows answers at booth proportions so long text that won't fit is obvious. */
function AnswerPreview({ answers }: { answers: readonly string[] }) {
  return (
    <div className="mt-2 rounded-[0.3rem] bg-[#0b0614] p-3">
      <p className="mb-2 text-xs font-bold uppercase text-ink-faint">Player preview (smallest supported screen)</p>
      <div className="flex w-[420px] max-w-full flex-col gap-2">
        {answers.map((a, i) => (
          <div key={i} className="grid grid-cols-[28px_1fr] items-center gap-2 rounded-md border-2 border-black bg-[#fff8ec] px-2 py-1.5 text-[15px] font-black leading-tight text-[#0b0614]">
            <span className="grid h-6 w-6 place-items-center rounded bg-black text-brand">{i + 1}</span>
            <span className="line-clamp-2 break-words">{a || '—'}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
