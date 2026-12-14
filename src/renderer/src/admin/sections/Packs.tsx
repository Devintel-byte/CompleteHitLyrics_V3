import { useEffect, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, DownloadSimple, Plus, UploadSimple } from '@phosphor-icons/react';
import { DIFFICULTIES, DIFFICULTY_LABEL, WARMUP_MAX_CHARS, type PackRoundDraft } from '@shared/content';
import type { PackListItem, PackVersionDto } from '@shared/ipc';
import {
  Button, Card, Empty, Field, IssueList, Modal, Select, StatusBadge, TextInput,
  admin, cx, fmtDate, inputCls, useConfirm, useLoad, useRun,
} from '../ui';

export function PacksSection() {
  const packs = useLoad(() => admin().packsList());
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState('');
  const { run, busy } = useRun();

  if (open) return <PackEditor packId={open} onClose={() => { setOpen(null); void packs.reload(); }} />;

  const list = packs.data ?? [];
  const create = async () => {
    const pv = await run(() => admin().packsCreate({ name: name.trim() }), 'Pack created as a draft.');
    if (pv) { setName(''); setCreating(false); setOpen(pv.packId); }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setCreating(true)} data-testid="new-pack"><Plus size={16} /> New pack</Button>
        <Button variant="secondary" onClick={() => setImporting(true)} data-testid="import-pack"><UploadSimple size={16} /> Import pack…</Button>
      </div>

      <Card title="Packs" footnote="A pack is an ordered run of songs. Any number can be live: each round of a game is drawn from the same round of one live pack, picked at random, without repeating a song.">
        {list.length === 0 ? (
          <Empty title="No packs yet"
            action={<Button onClick={() => setCreating(true)}><Plus size={16} /> New pack</Button>}>
            Build one from songs in your library, or import a pack someone else prepared.
          </Empty>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="pack-list">
            {list.map((p) => <PackRow key={p.packId} pack={p} onOpen={() => setOpen(p.packId)} />)}
          </ul>
        )}
      </Card>

      <Modal open={creating} onOpenChange={setCreating} title="New pack"
        description="Name it after the event or the set, so you can tell them apart later.">
        <div className="flex flex-col gap-4">
          <Field label="Pack name">
            <TextInput autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="pack-name"
              onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) void create(); }} />
          </Field>
          <p className="text-xs leading-relaxed text-ink-faint">
            It starts with five empty slots running Easy, Easy, Medium, Hard, Hardest. The number of slots has
            to match “Songs per session” in Gameplay before it can go live.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreating(false)}>Cancel</Button>
            <Button disabled={busy || !name.trim()} onClick={create} data-testid="create-pack">Create pack</Button>
          </div>
        </div>
      </Modal>

      <ImportDialog open={importing} onOpenChange={setImporting} packs={list} onDone={() => void packs.reload()} />
    </div>
  );
}

function PackRow({ pack, onOpen }: { pack: PackListItem; onOpen(): void }) {
  const live = pack.versions.find((v) => v.isActive);
  const draft = pack.versions.find((v) => v.status === 'draft');
  return (
    <li>
      <button onClick={onOpen} data-testid="pack-row"
        className={cx('panel-flat flex w-full items-center gap-4 px-4 py-3 text-left transition-colors hover:bg-surface-2',
          live && 'border-brand')}>
        {/* The live pack is the one thing an operator looks for, so it gets the only strong mark. */}
        <span className={cx('h-section w-[4.5rem] shrink-0 text-xs', live ? 'text-brand' : 'text-ink-faint')}>
          {live ? `Live · v${live.version}` : 'Not live'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold text-ink">{pack.name}</span>
          <span className="text-xs text-ink-faint">
            {pack.versions.length} version{pack.versions.length === 1 ? '' : 's'}
            {draft ? ` · draft v${draft.version} in progress` : ''}
          </span>
        </span>
        {pack.archived && <StatusBadge status="archived" />}
      </button>
    </li>
  );
}

/**
 * Import, with the one real decision up front: does this become its own pack, or join one you
 * already have? Merging appends the package's rounds to a new draft of the target, so the live
 * version keeps running until the operator publishes.
 */
function ImportDialog({ open, onOpenChange, packs, onDone }: {
  open: boolean; onOpenChange(v: boolean): void; packs: PackListItem[]; onDone(): void;
}) {
  const [mode, setMode] = useState<'new' | 'merge'>('new');
  const [target, setTarget] = useState<string>('');
  const { run, busy } = useRun();

  const mergeable = packs.filter((p) => !p.archived);
  useEffect(() => { if (!target && mergeable[0]) setTarget(mergeable[0].packId); }, [mergeable, target]);

  const go = async () => {
    const mergeIntoPackId = mode === 'merge' ? target : null;
    const r = await run(() => admin().contentImport({ mergeIntoPackId }), (x) => [x.message, ...(x.details ?? [])].join('\n'));
    if (r?.ok) { onOpenChange(false); onDone(); }
  };

  const targetPack = mergeable.find((p) => p.packId === target);
  const targetRounds = targetPack?.versions[0]?.roundCount ?? null;

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Import pack"
      description="Choose what happens to the songs and rounds inside the package, then pick the .cthpack file.">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <ModeOption checked={mode === 'new'} onPick={() => setMode('new')} testId="import-mode-new"
            title="Add as a new pack"
            detail="Songs are added to your library and the pack arrives as a draft. Nothing you already have changes." />
          <ModeOption checked={mode === 'merge'} onPick={() => setMode('merge')} testId="import-mode-merge"
            disabled={mergeable.length === 0}
            title="Merge into a pack I already have"
            detail={mergeable.length === 0
              ? 'You need an existing pack to merge into.'
              : 'Rounds are appended to a new draft of that pack. Songs already in your library are reused, not duplicated.'} />
        </div>

        {mode === 'merge' && mergeable.length > 0 && (
          <Field label="Merge into" hint={targetRounds !== null ? `This pack has ${targetRounds} round${targetRounds === 1 ? '' : 's'} today. A pack can hold 10.` : undefined}>
            <Select value={target} onChange={setTarget} label="Merge into" testId="merge-target"
              items={mergeable.map((p) => ({ value: p.packId, label: p.name, note: p.versions.find((v) => v.isActive) ? 'live' : undefined }))} />
          </Field>
        )}

        <p className="text-xs leading-relaxed text-ink-faint">
          Everything in the package is checked before anything is written. If any part of it is invalid, nothing is
          imported.
        </p>

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={busy || (mode === 'merge' && !target)} onClick={go} data-testid="choose-package">
            <UploadSimple size={16} /> Choose package…
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function ModeOption({ checked, onPick, title, detail, testId, disabled }: {
  checked: boolean; onPick(): void; title: string; detail: string; testId: string; disabled?: boolean;
}) {
  return (
    <button type="button" onClick={onPick} disabled={disabled} data-testid={testId}
      className={cx('panel-flat px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'border-brand bg-surface-2' : 'hover:bg-surface-2')}>
      <span className="flex items-center gap-2 font-semibold text-ink">
        <span aria-hidden="true" className={cx('grid h-4 w-4 place-items-center rounded-full border-2', checked ? 'border-brand' : 'border-line-strong')}>
          {checked && <span className="h-2 w-2 rounded-full bg-brand" />}
        </span>
        {title}
      </span>
      <span className="mt-1 block pl-6 text-xs leading-relaxed text-ink-faint">{detail}</span>
    </button>
  );
}

function PackEditor({ packId, onClose }: { packId: string; onClose(): void }) {
  const pack = useLoad(() => admin().packsGet({ id: packId }), [packId]);
  const questions = useLoad(() => admin().publishedQuestions());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const version: PackVersionDto | null = pack.data?.versions.find((v) => v.id === selectedId) ?? pack.data?.versions[0] ?? null;
  const [rounds, setRounds] = useState<PackRoundDraft[]>([]);
  const [dirty, setDirty] = useState(false);
  const { run, busy } = useRun();
  const { confirm, dialog } = useConfirm();
  const editable = version?.status === 'draft';

  useEffect(() => {
    if (version) { setRounds(version.rounds.map(({ questionVersionId, warmupText, difficulty, revealMetadata }) => ({ questionVersionId, warmupText, difficulty, revealMetadata }))); setDirty(false); }
  }, [version?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (i: number, p: Partial<PackRoundDraft>) => { setRounds((r) => r.map((x, n) => (n === i ? { ...x, ...p } : x))); setDirty(true); };
  const move = (i: number, d: -1 | 1) => { setRounds((r) => { const a = [...r]; const j = i + d; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j]!, a[i]!]; return a; }); setDirty(true); };
  const save = async () => {
    if (!version) return;
    const r = await run(() => admin().packsSaveDraft({ packVersionId: version.id, rounds }), 'Pack draft saved.');
    if (r) { setDirty(false); await pack.reload(); setSelectedId(r.id); }
  };

  if (!pack.data || !version) return <p className="text-ink-dim">Loading…</p>;
  const usedSongs = new Map<string, number>();

  return (
    <div className="flex flex-col gap-5">
      {dialog}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={onClose}><ArrowLeft size={16} aria-hidden="true" /> Packs</Button>
        <h2 className="h-section text-xl">{pack.data.name}</h2>
        <StatusBadge status={version.status} />
        {version.isActive && <span className="h-section text-sm text-brand">Live</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {pack.data.versions.length > 1 && (
            <select className={inputCls} style={{ width: 'auto' }} value={version.id} onChange={(e) => setSelectedId(e.target.value)} aria-label="Pack version">
              {pack.data.versions.map((v) => <option key={v.id} value={v.id}>v{v.version} — {v.status}{v.isActive ? ' (live)' : ''}</option>)}
            </select>
          )}
          {editable && <Button onClick={save} disabled={busy || !dirty} data-testid="save-pack">Save draft</Button>}
          {editable && (
            <Button disabled={busy || dirty || version.issues.some((i) => i.severity === 'error')} data-testid="publish-pack"
              onClick={async () => { const r = await run(() => admin().packsPublish({ id: version.id }), 'Pack published.'); if (r) await pack.reload(); }}>Publish</Button>
          )}
          {version.status === 'published' && !version.isActive && (
            <Button data-testid="activate-pack" onClick={async () => {
              if (await confirm('Make this pack live?', 'New players get songs drawn from this pack alongside any other live packs: each round comes from the same round of one of them. If an older version of this pack is live, this one replaces it. A game already running is not affected.', { confirmLabel: 'Go live', danger: false })) {
                if (await run(() => admin().packsActivate({ id: version.id }), 'This pack is now live for new players.')) await pack.reload();
              }
            }}>Make live</Button>
          )}
          {version.isActive && (
            <Button variant="secondary" data-testid="deactivate-pack" onClick={async () => {
              if (await confirm('Take this pack off live?', 'New players stop getting songs from this pack. If it is the only live pack, the booth stops taking players until another pack is live.', { confirmLabel: 'Take off live' })) {
                if (await run(() => admin().packsDeactivate({ id: version.id }), 'Pack taken off live.')) await pack.reload();
              }
            }}>Take off live</Button>
          )}
          {version.status !== 'draft' && <Button variant="secondary" onClick={async () => { const d = await run(() => admin().packsNewDraft({ id: version.id }), 'New draft created from this version.'); if (d) { await pack.reload(); setSelectedId(d.id); } }}>Edit as new draft</Button>}
          {version.status !== 'draft' && <Button variant="secondary" onClick={() => run(() => admin().contentExport({ packVersionId: version.id }), (r) => r.message)} data-testid="export-pack"><DownloadSimple size={16} /> Export…</Button>}
          {!version.isActive && <Button variant="danger" onClick={async () => { if (await confirm('Archive pack?', 'An archived pack cannot be made live. Games already played with it are kept.', { confirmLabel: 'Archive' })) { if (await run(() => admin().packsArchive({ id: packId }), 'Pack archived.')) onClose(); } }}>Archive</Button>}
        </div>
      </div>

      <Card title="Rounds" footnote={`${rounds.length} round${rounds.length === 1 ? '' : 's'}. Players meet them in this order.`}>
        <div className="flex flex-col gap-2">
          {rounds.map((r, i) => {
            const q = questions.data?.find((x) => x.id === r.questionVersionId);
            const dupe = q ? usedSongs.has(q.songId) : false;
            if (q) usedSongs.set(q.songId, i);
            return (
              <div key={i} className="panel-flat grid items-end gap-3 p-3 lg:grid-cols-[2.2rem_2fr_1fr_1.4fr_1fr_auto]" data-testid="pack-slot">
                {/* The rounds really are a sequence, so they really are numbered. */}
                <span className="h-display self-center text-2xl text-brand" aria-hidden="true">{i + 1}</span>
                <Field label="Song" error={dupe ? 'Already used in this pack' : null}>
                  <select className={inputCls} disabled={!editable} value={r.questionVersionId ?? ''} onChange={(e) => patch(i, { questionVersionId: e.target.value || null })} data-testid={`slot-song-${i}`}>
                    <option value="">Choose a song</option>
                    {r.questionVersionId && !q && <option value={r.questionVersionId}>(this version is no longer published)</option>}
                    {questions.data?.map((x) => <option key={x.id} value={x.id}>{x.label} — v{x.version}, {DIFFICULTY_LABEL[x.difficulty]}</option>)}
                  </select>
                </Field>
                <Field label="Difficulty">
                  <select className={inputCls} disabled={!editable} value={r.difficulty} onChange={(e) => patch(i, { difficulty: e.target.value as PackRoundDraft['difficulty'] })}>
                    {DIFFICULTIES.map((d) => <option key={d} value={d}>{DIFFICULTY_LABEL[d]}</option>)}
                  </select>
                </Field>
                <Field label="Warm-up message" hint={`${r.warmupText.length}/${WARMUP_MAX_CHARS}`}>
                  <TextInput disabled={!editable} value={r.warmupText} maxLength={WARMUP_MAX_CHARS} onChange={(e) => patch(i, { warmupText: e.target.value })} />
                </Field>
                <Field label="At the reveal">
                  <select className={inputCls} disabled={!editable} value={r.revealMetadata} onChange={(e) => patch(i, { revealMetadata: e.target.value as 'hide' | 'show' })}>
                    <option value="show">Show title and artist</option>
                    <option value="hide">Keep hidden</option>
                  </select>
                </Field>
                <div className="flex gap-1">
                  <Button variant="ghost" disabled={!editable || i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp size={16} /></Button>
                  <Button variant="ghost" disabled={!editable || i === rounds.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown size={16} /></Button>
                </div>
              </div>
            );
          })}
        </div>
        {editable && (
          <div className="mt-3 flex gap-2">
            <Button variant="secondary" disabled={rounds.length >= 10} onClick={() => { setRounds((r) => [...r, { questionVersionId: null, warmupText: '', difficulty: 'hardest', revealMetadata: 'show' }]); setDirty(true); }}>Add a round</Button>
            <Button variant="secondary" disabled={rounds.length <= 1} onClick={() => { setRounds((r) => r.slice(0, -1)); setDirty(true); }}>Remove the last round</Button>
          </div>
        )}
      </Card>

      <Card title="Before it can go live">
        {dirty && <p className="mb-2 text-sm font-semibold text-brand">Save the draft to check it again.</p>}
        <IssueList issues={version.issues} testId="pack-issues" />
        {version.publishedAt && <p className="mt-2 text-xs text-ink-faint">Published {fmtDate(version.publishedAt)}</p>}
      </Card>
    </div>
  );
}
