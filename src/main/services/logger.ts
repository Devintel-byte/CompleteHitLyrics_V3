import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export interface Logger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const SECRET_KEYS = /pin|password|hash|salt|token|secret/i;

function scrub(meta?: Record<string, unknown>): string {
  if (!meta) return '';
  try {
    return ' ' + JSON.stringify(meta, (k, v) => (SECRET_KEYS.test(k) ? '[redacted]' : v instanceof Error ? { message: v.message, stack: v.stack } : v));
  } catch {
    return ' [unserialisable meta]';
  }
}

/** Local rotating file logger. Never transmits anything. Write failures never crash the app. */
export class RotatingLogger implements Logger {
  private readonly file: string;
  constructor(private readonly dir: string, private readonly maxBytes = 1_000_000, private readonly keep = 5, private readonly echo = false) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'app.log');
  }
  private rotate(): void {
    if (!existsSync(this.file) || statSync(this.file).size < this.maxBytes) return;
    const oldest = join(this.dir, `app.${this.keep}.log`);
    if (existsSync(oldest)) unlinkSync(oldest);
    for (let i = this.keep - 1; i >= 1; i--) {
      const from = join(this.dir, `app.${i}.log`);
      if (existsSync(from)) renameSync(from, join(this.dir, `app.${i + 1}.log`));
    }
    renameSync(this.file, join(this.dir, 'app.1.log'));
  }
  private write(level: string, message: string, meta?: Record<string, unknown>): void {
    const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}${scrub(meta)}\n`;
    if (this.echo) process.stdout.write(line);
    try {
      this.rotate();
      appendFileSync(this.file, line, 'utf8');
    } catch {
      /* disk full or read-only: logging must never break gameplay */
    }
  }
  info(m: string, meta?: Record<string, unknown>) { this.write('info', m, meta); }
  warn(m: string, meta?: Record<string, unknown>) { this.write('warn', m, meta); }
  error(m: string, meta?: Record<string, unknown>) { this.write('error', m, meta); }
}

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
