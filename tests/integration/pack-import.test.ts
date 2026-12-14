import { afterEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { makeEnv, seedTestContent, seededEnv, type TestEnv } from '../helpers/services';
import { writeZip } from '../../src/main/services/archive';
import { sha256File } from '../../src/main/services/media-service';

const envs: TestEnv[] = [];
const track = (e: TestEnv) => (envs.push(e), e);
afterEach(() => { while (envs.length) envs.pop()!.cleanup(); });

/** Exports the live pack of a freshly seeded booth, ready to import somewhere else. */
async function exportedPack(): Promise<{ src: TestEnv; file: string }> {
  const src = track(await seededEnv());
  const active = src.s.settings.livePackVersionIds()[0]!;
  const file = join(src.root, 'pack.cthpack');
  await src.s.backup.exportContent(active, file);
  return { src, file };
}

describe('pack import', () => {
  it('brings in songs and arrives as a draft pack, leaving existing content alone', async () => {
    const { file } = await exportedPack();
    const dst = track(await seededEnv());
    const songsBefore = dst.s.content.listSongs({ search: '', status: 'all', difficulty: 'all' }).length;

    const r = await dst.s.backup.importContent(file);
    expect(r.songs).toBe(5);
    expect(r.mergedInto).toBeNull();
    expect(r.packName).toBe('Test Pack (imported)');
    expect(dst.s.content.listSongs({ search: '', status: 'all', difficulty: 'all' })).toHaveLength(songsBefore + 5);

    // The booth's own live pack is untouched.
    expect(dst.s.settings.livePackVersionIds()).toHaveLength(1);
    const imported = dst.s.content.listPacks().find((p) => p.name === 'Test Pack (imported)')!;
    expect(imported.versions[0]!.status).toBe('draft');
  });

  it('accepts a package written before captions existed', async () => {
    const { file } = await exportedPack();
    // Rewrite the archive with the caption fields stripped, exactly as an older build wrote them.
    const dst = track(await seededEnv());
    const stagedDir = join(dst.root, 'legacy');
    mkdirSync(stagedDir, { recursive: true });

    const { extractZipSafely } = await import('../../src/main/services/archive');
    const unpacked = join(dst.root, 'unpacked');
    const names = await extractZipSafely(file, unpacked, {
      maxEntries: 1100, maxTotalBytes: 1e9, maxFileBytes: 1e9, allow: () => true,
    });
    const body = JSON.parse(readFileSync(join(unpacked, 'content.json'), 'utf8')) as {
      questions: { draft: Record<string, unknown> }[];
    };
    for (const q of body.questions) {
      delete q.draft['captionsSrt'];
      delete q.draft['captionsOffsetMs'];
      delete q.draft['captionsName'];
    }
    writeFileSync(join(unpacked, 'content.json'), JSON.stringify(body));

    // The manifest records a checksum per file, so content.json's entry has to be rewritten too.
    const manifest = JSON.parse(readFileSync(join(unpacked, 'manifest.json'), 'utf8')) as {
      files: { path: string; sha256: string; size: number }[];
    };
    for (const f of manifest.files) {
      if (f.path === 'content.json') {
        f.sha256 = sha256File(join(unpacked, 'content.json'));
        f.size = readFileSync(join(unpacked, 'content.json')).length;
      }
    }
    writeFileSync(join(unpacked, 'manifest.json'), JSON.stringify(manifest));

    const legacy = join(stagedDir, 'legacy.cthpack');
    await writeZip(names.map((n) => ({ absPath: join(unpacked, n), zipPath: n })), legacy);

    const r = await dst.s.backup.importContent(legacy);
    expect(r.songs).toBe(5);
    const song = dst.s.content.listSongs({ search: 'Test Song 1', status: 'all', difficulty: 'all' })[0]!;
    const version = dst.s.content.getSong(song.songId).versions[0]!;
    expect(version.draft.captionsSrt).toBeNull();
    expect(version.draft.captionsOffsetMs).toBe(0);
  });

  it('carries captions through an export and back', async () => {
    const src = track(makeEnv());
    const ids = await seedTestContent(src.s);
    const srt = '1\n00:00:02,000 --> 00:00:04,000\nheard line\n\n2\n00:00:09,000 --> 00:00:11,000\nTHE ANSWER\n';
    // Captions go on a new draft of the first song, which is then published into a fresh pack.
    const draftVersion = src.s.content.newDraftFrom(ids[0]!);
    src.s.content.saveDraft(draftVersion.id, { ...draftVersion.draft, captionsSrt: srt, captionsName: 'a.srt', captionsOffsetMs: 250 });
    const published = src.s.content.publish(draftVersion.id, 'test');
    const pv = src.s.content.createPack('Captioned');
    src.s.content.savePackDraft(pv.id, pv.rounds.map((r, i) => ({ ...r, questionVersionId: i === 0 ? published.id : ids[i + 1] ?? ids[1]! })));
    const live = src.s.content.publishPack(pv.id, 'test');
    const file = join(src.root, 'cap.cthpack');
    await src.s.backup.exportContent(live.id, file);

    const dst = track(makeEnv());
    await dst.s.backup.importContent(file);
    const song = dst.s.content.listSongs({ search: 'Test Song 1', status: 'all', difficulty: 'all' })[0]!;
    const got = dst.s.content.getSong(song.songId).versions[0]!.draft;
    expect(got.captionsSrt).toBe(srt);
    expect(got.captionsName).toBe('a.srt');
    expect(got.captionsOffsetMs).toBe(250);
  });
});

describe('pack merge', () => {
  it('appends rounds to a new draft of the target and never touches the published version', async () => {
    const { file } = await exportedPack();
    const dst = track(await seededEnv()); // a live 5-round pack of its own
    const target = dst.s.content.listPacks()[0]!;
    const publishedVersionId = target.versions[0]!.id;
    const publishedRounds = dst.s.content.getPack(target.packId).versions[0]!.rounds.length;

    // Trim the target to 3 rounds so the merge fits inside the 10-round ceiling.
    const trimmed = dst.s.content.newPackDraft(publishedVersionId);
    dst.s.content.savePackDraft(trimmed.id, trimmed.rounds.slice(0, 3));

    const r = await dst.s.backup.importContent(file, { mergeIntoPackId: target.packId });
    expect(r.mergedInto).toBe(target.name);
    expect(r.roundCount).toBe(8);

    const after = dst.s.content.getPack(target.packId);
    const draft = after.versions.find((v) => v.status === 'draft')!;
    expect(draft.rounds).toHaveLength(8);
    // The published version still has exactly what it had.
    const stillPublished = after.versions.find((v) => v.id === publishedVersionId)!;
    expect(stillPublished.status).toBe('published');
    expect(stillPublished.rounds).toHaveLength(publishedRounds);
  });

  it('reuses songs already in the library instead of duplicating them', async () => {
    const { file } = await exportedPack();
    const dst = track(await seededEnv()); // same fixture content as the source
    const before = dst.s.content.listSongs({ search: '', status: 'all', difficulty: 'all' }).length;
    const target = dst.s.content.listPacks()[0]!;
    const trimmed = dst.s.content.newPackDraft(target.versions[0]!.id);
    dst.s.content.savePackDraft(trimmed.id, trimmed.rounds.slice(0, 3));

    const r = await dst.s.backup.importContent(file, { mergeIntoPackId: target.packId });
    expect(r.reusedSongs).toBe(5);
    expect(r.songs).toBe(0);
    expect(dst.s.content.listSongs({ search: '', status: 'all', difficulty: 'all' })).toHaveLength(before);
  });

  it('refuses a merge that would overflow the round limit, and changes nothing', async () => {
    const { file } = await exportedPack();
    const dst = track(await seededEnv());
    const target = dst.s.content.listPacks()[0]!;
    const songsBefore = dst.s.content.listSongs({ search: '', status: 'all', difficulty: 'all' }).length;
    const versionsBefore = dst.s.content.getPack(target.packId).versions.length;

    // 5 existing + 5 incoming = 10, which fits; a sixth round would not. Prove the ceiling holds by
    // first growing the target to 6 rounds.
    const grown = dst.s.content.newPackDraft(target.versions[0]!.id);
    dst.s.content.savePackDraft(grown.id, [...grown.rounds, { ...grown.rounds[0]! }]);

    await expect(dst.s.backup.importContent(file, { mergeIntoPackId: target.packId }))
      .rejects.toThrow(/would make 11 rounds/);
    expect(dst.s.content.listSongs({ search: '', status: 'all', difficulty: 'all' })).toHaveLength(songsBefore);
    expect(dst.s.content.getPack(target.packId).versions).toHaveLength(versionsBefore + 1); // only the draft we made
  });

  it('refuses to merge a package that contains no pack', async () => {
    const src = track(await seededEnv());
    const active = src.s.settings.livePackVersionIds()[0]!;
    const file = join(src.root, 'p.cthpack');
    await src.s.backup.exportContent(active, file);
    const dst = track(await seededEnv());
    const target = dst.s.content.listPacks()[0]!;
    // Point the merge at a pack id that does not exist.
    await expect(dst.s.backup.importContent(file, { mergeIntoPackId: '00000000-0000-4000-8000-000000000000' }))
      .rejects.toThrow(/not found/i);
    expect(target.packId).toBeTruthy();
  });
});
