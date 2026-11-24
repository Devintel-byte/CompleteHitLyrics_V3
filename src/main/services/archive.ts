import { createWriteStream, mkdirSync, createReadStream } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import yazl from 'yazl';
import yauzl from 'yauzl';
import { AppError } from './core';

export interface ZipInput { absPath?: string; buffer?: Buffer; zipPath: string }

export async function writeZip(entries: ZipInput[], outFile: string): Promise<void> {
  mkdirSync(dirname(outFile), { recursive: true });
  const zip = new yazl.ZipFile();
  for (const e of entries) {
    if (e.buffer) zip.addBuffer(e.buffer, e.zipPath, { compress: true });
    else if (e.absPath) zip.addReadStream(createReadStream(e.absPath), e.zipPath, { compress: !/\.(mp3|ogg|flac|png|jpg|webp)$/i.test(e.zipPath) });
  }
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(outFile));
}

export interface ExtractLimits {
  maxEntries: number;
  maxTotalBytes: number;
  maxFileBytes: number;
  /** Return false to reject an entry name. */
  allow: (name: string) => boolean;
}

/** A safe entry name: relative, forward slashes, no traversal, no drive letters, no control chars. */
export function isSafeEntryName(name: string): boolean {
  if (!name || name.length > 240) return false;
  // eslint-disable-next-line no-control-regex -- intentionally rejecting control characters in archive names
  if (name.includes('\\') || name.includes('\0') || /[\x00-\x1f]/.test(name)) return false;
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return false;
  return name.split('/').every((seg) => seg !== '..' && seg !== '.' && seg !== '' );
}

/** Extracts with zip-slip protection, symlink rejection and size/entry limits enforced while streaming. */
export function extractZipSafely(zipFile: string, destDir: string, limits: ExtractLimits): Promise<string[]> {
  const root = resolve(destDir);
  mkdirSync(root, { recursive: true });
  return new Promise((resolvePromise, reject) => {
    yauzl.open(zipFile, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (err, zip) => {
      if (err || !zip) return reject(new AppError('ARCHIVE_INVALID', 'The file is not a valid archive.'));
      const written: string[] = [];
      let total = 0;
      let count = 0;
      const fail = (e: unknown) => {
        zip.close();
        reject(e instanceof AppError ? e : new AppError('ARCHIVE_INVALID', `Archive could not be read: ${(e as Error)?.message ?? e}`));
      };
      zip.on('error', fail);
      zip.on('end', () => resolvePromise(written));
      zip.on('entry', (entry: yauzl.Entry) => {
        count++;
        if (count > limits.maxEntries) return fail(new AppError('ARCHIVE_LIMIT', 'Archive has too many files.'));
        const name = entry.fileName;
        if (name.endsWith('/')) return zip.readEntry();
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (mode === 0o120000) return fail(new AppError('ARCHIVE_INVALID', 'Archive contains a symbolic link.'));
        if (!isSafeEntryName(name) || !limits.allow(name)) return fail(new AppError('ARCHIVE_INVALID', `Unexpected file in archive: ${name.slice(0, 80)}`));
        if (entry.uncompressedSize > limits.maxFileBytes) return fail(new AppError('ARCHIVE_LIMIT', `File too large in archive: ${name}`));
        total += entry.uncompressedSize;
        if (total > limits.maxTotalBytes) return fail(new AppError('ARCHIVE_LIMIT', 'Archive is too large.'));
        const target = resolve(root, name);
        if (!target.startsWith(root + sep)) return fail(new AppError('ARCHIVE_INVALID', 'Archive path escapes the extraction folder.'));
        mkdirSync(dirname(target), { recursive: true });
        zip.openReadStream(entry, (e2, stream) => {
          if (e2 || !stream) return fail(e2);
          let seen = 0;
          const guard = new Transform({
            transform(chunk: Buffer, _enc, cb) {
              seen += chunk.length;
              if (seen > limits.maxFileBytes) cb(new AppError('ARCHIVE_LIMIT', 'Archive entry exceeds its declared size.'));
              else cb(null, chunk);
            },
          });
          pipeline(stream, guard, createWriteStream(target)).then(() => {
            written.push(name);
            zip.readEntry();
          }, fail);
        });
      });
      zip.readEntry();
    });
  });
}

