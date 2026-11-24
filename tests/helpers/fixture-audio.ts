import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Test-only audio fixtures. The app ships with NO bundled content, so tests synthesise their own
 * audio instead of depending on files in the repository. Each file is a distinct 16-bit PCM WAV,
 * so content hashing, deduplication and duration probing all behave like they do with real imports.
 */
const SAMPLE_RATE = 8000;
/**
 * Long enough that a song's timing markers (listening start, cut, reveal end) all fit comfortably,
 * which is what the content tests exercise.
 */
export const FIXTURE_DURATION_MS = 14000;

/** A valid mono 16-bit PCM WAV of `durationMs`, as a sine tone at `freq` Hz. */
export function wavBuffer(durationMs = FIXTURE_DURATION_MS, freq = 440): Buffer {
  const frames = Math.round((SAMPLE_RATE * durationMs) / 1000);
  const data = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) {
    // Fade in/out keeps the tone free of clicks; amplitude stays well below clipping.
    const env = Math.min(1, i / 400, (frames - i) / 400);
    data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE) * 12000 * env), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // format: PCM
  header.writeUInt16LE(1, 22); // channels
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Fixture file names, one per round of a full five-round pack plus a spare. */
export const FIXTURE_WAVS = ['fx-01.wav', 'fx-02.wav', 'fx-03.wav', 'fx-04.wav', 'fx-05.wav', 'fx-06.wav'] as const;

let cached: string | null = null;

/** A temp folder holding the fixture WAVs plus `notes.txt`, a deliberately unsupported file. */
export function fixtureAudioDir(): string {
  if (cached && existsSync(cached)) return cached;
  const dir = mkdtempSync(join(tmpdir(), 'cth-fixture-audio-'));
  FIXTURE_WAVS.forEach((name, i) => writeFileSync(join(dir, name), wavBuffer(FIXTURE_DURATION_MS, 330 + i * 55)));
  writeFileSync(join(dir, 'notes.txt'), 'Not audio. Used to assert that unsupported files are rejected.\n');
  cached = dir;
  return dir;
}

/** Absolute path of one fixture file. */
export function fixtureAudio(name: (typeof FIXTURE_WAVS)[number] | 'notes.txt'): string {
  return join(fixtureAudioDir(), name);
}
