/**
 * Web Audio service. Segments are scheduled sample-accurately with AudioBufferSourceNode.start(when, offset, duration).
 * Decoded buffers are kept in a small LRU cache so memory stays bounded across long booth operation.
 */
export class AudioUnavailableError extends Error {}
export class AudioAssetError extends Error {}

export interface SegmentHandle {
  stop(): void;
  /** AudioContext time when the segment will end. */
  endsAt: number;
}

export interface AudioEngineLike {
  unlock(): void;
  ensureRunning(): Promise<void>;
  load(url: string): Promise<AudioBuffer>;
  preload(url: string): void;
  playSegment(url: string, startMs: number, endMs: number, onEnded: () => void, onError: (e: Error) => void): SegmentHandle;
  playCue(kind: 'tick' | 'go' | 'correct' | 'incorrect' | 'pop'): void;
  setVolumes(music: number, ui: number, sfxEnabled: boolean): void;
  onInterrupted(cb: (reason: string) => void): () => void;
  stopAll(): void;
  readonly state: string;
}

const MAX_CACHED = 4;

export class AudioEngine implements AudioEngineLike {
  private ctx: AudioContext | null = null;
  private music: GainNode | null = null;
  private ui: GainNode | null = null;
  private sfxEnabled = true;
  private cache = new Map<string, Promise<AudioBuffer>>();
  private active = new Set<AudioBufferSourceNode>();
  private interruptListeners = new Set<(reason: string) => void>();
  private volumes = { music: 0.9, ui: 0.6 };

  get state(): string {
    return this.ctx?.state ?? 'uninitialised';
  }

  /** Must be called synchronously inside a user gesture handler. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext;
      if (!Ctor) throw new AudioUnavailableError('Web Audio is not available.');
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      this.music = this.ctx.createGain();
      this.ui = this.ctx.createGain();
      this.music.connect(this.ctx.destination);
      this.ui.connect(this.ctx.destination);
      this.applyVolumes();
      this.ctx.addEventListener('statechange', () => {
        const s = this.ctx?.state as string | undefined;
        if (s === 'suspended' || s === 'interrupted' || s === 'closed') this.emitInterrupted(`audio_${s}`);
      });
      navigator.mediaDevices?.addEventListener?.('devicechange', () => this.emitInterrupted('audio_device_changed'));
    }
    void this.ctx.resume().catch(() => undefined);
  }

  async ensureRunning(): Promise<void> {
    if (!this.ctx) throw new AudioUnavailableError('Audio has not been started.');
    if (this.ctx.state !== 'running') {
      await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
    }
    if (this.ctx.state !== 'running') throw new AudioUnavailableError('Sound could not start. Check the speakers.');
  }

  private emitInterrupted(reason: string) {
    if (this.active.size === 0) return;
    for (const cb of this.interruptListeners) cb(reason);
  }

  onInterrupted(cb: (reason: string) => void): () => void {
    this.interruptListeners.add(cb);
    return () => this.interruptListeners.delete(cb);
  }

  load(url: string): Promise<AudioBuffer> {
    const hit = this.cache.get(url);
    if (hit) {
      this.cache.delete(url);
      this.cache.set(url, hit); // LRU refresh
      return hit;
    }
    const ctx = this.ctx;
    if (!ctx) return Promise.reject(new AudioUnavailableError('Audio has not been started.'));
    const p = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new AudioAssetError(`Audio file missing (${res.status}).`);
      const data = await res.arrayBuffer();
      try {
        return await ctx.decodeAudioData(data);
      } catch {
        throw new AudioAssetError('Audio file could not be decoded.');
      }
    })();
    p.catch(() => this.cache.delete(url));
    this.cache.set(url, p);
    while (this.cache.size > MAX_CACHED) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.delete(oldest);
    }
    return p;
  }

  preload(url: string): void {
    void this.load(url).catch(() => undefined);
  }

  playSegment(url: string, startMs: number, endMs: number, onEnded: () => void, onError: (e: Error) => void): SegmentHandle {
    const ctx = this.ctx;
    let stopped = false;
    let src: AudioBufferSourceNode | null = null;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    const handle: SegmentHandle = {
      endsAt: 0,
      stop: () => {
        stopped = true;
        if (watchdog) clearTimeout(watchdog);
        if (src) {
          src.onended = null;
          try { src.stop(); } catch { /* not started */ }
          src.disconnect();
          this.active.delete(src);
        }
      },
    };
    if (!ctx || !this.music) {
      queueMicrotask(() => !stopped && onError(new AudioUnavailableError('Audio has not been started.')));
      return handle;
    }
    this.load(url).then(
      (buffer) => {
        if (stopped) return;
        const offset = Math.max(0, startMs / 1000);
        const duration = Math.max(0.01, Math.min(buffer.duration - offset, (endMs - startMs) / 1000));
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(this.music!);
        const when = ctx.currentTime + 0.03;
        handle.endsAt = when + duration;
        node.onended = () => {
          this.active.delete(node);
          node.disconnect();
          if (watchdog) clearTimeout(watchdog);
          if (!stopped) onEnded();
        };
        src = node;
        this.active.add(node);
        node.start(when, offset, duration);
        // If the device stalls, onended never fires: fail explicitly instead of hanging the round.
        watchdog = setTimeout(() => {
          if (!stopped && this.active.has(node)) {
            handle.stop();
            onError(new AudioUnavailableError('Playback stalled.'));
          }
        }, duration * 1000 + 2500);
      },
      (e: Error) => !stopped && onError(e),
    );
    return handle;
  }

  /** Short synthesized interface cues (no external files needed). */
  playCue(kind: 'tick' | 'go' | 'correct' | 'incorrect' | 'pop'): void {
    const ctx = this.ctx;
    if (!ctx || !this.ui || !this.sfxEnabled || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const tone = (freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.3) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t + start);
      g.gain.setValueAtTime(0.0001, t + start);
      g.gain.exponentialRampToValueAtTime(gain, t + start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      o.connect(g).connect(this.ui!);
      o.start(t + start);
      o.stop(t + start + dur + 0.02);
      o.onended = () => { o.disconnect(); g.disconnect(); };
    };
    if (kind === 'tick') tone(880, 0, 0.12, 'triangle', 0.25);
    if (kind === 'go') tone(1320, 0, 0.2, 'triangle', 0.3);
    if (kind === 'correct') { tone(660, 0, 0.12, 'triangle'); tone(990, 0.1, 0.2, 'triangle'); }
    if (kind === 'incorrect') tone(220, 0, 0.25, 'sawtooth', 0.12);
    if (kind === 'pop') { tone(1200, 0, 0.06, 'square', 0.08); tone(1600, 0.05, 0.08, 'square', 0.06); }
  }

  setVolumes(music: number, ui: number, sfxEnabled: boolean): void {
    this.volumes = { music, ui };
    this.sfxEnabled = sfxEnabled;
    this.applyVolumes();
  }
  private applyVolumes() {
    if (this.music) this.music.gain.value = this.volumes.music;
    if (this.ui) this.ui.gain.value = this.volumes.ui;
  }

  stopAll(): void {
    for (const n of this.active) {
      n.onended = null;
      try { n.stop(); } catch { /* ignore */ }
      n.disconnect();
    }
    this.active.clear();
  }

  /** Drops decoded buffers between sessions. */
  releaseCache(): void {
    this.cache.clear();
  }
}
