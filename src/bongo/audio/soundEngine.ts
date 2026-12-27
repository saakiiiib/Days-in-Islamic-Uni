/**
 * Web Audio mixer for existing CC0 Freesound .ogg clips in public/assets/audio/.
 * Scales playback volume & pitch dynamically by Rapier collision impulse force
 * and shatter intensity, with voice limiting to prevent clipping during collapses.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private loadingPromise: Promise<void> | null = null;
  private muted = false;

  private lastRubbleAt = 0;
  private lastBreakAt = 0;
  private activeRubbleVoices = 0;
  private whooshBuffer: AudioBuffer | null = null;

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.02);
    }
    return this.muted;
  }

  async unlockAndPreload(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.9;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    if (!this.loadingPromise) {
      this.loadingPromise = this.preloadAll();
    }
    await this.loadingPromise;
  }

  private async preloadAll(): Promise<void> {
    const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './';
    const resolveAssetUrl = (path: string) =>
      `${base.replace(/\/?$/, '/')}${path.replace(/^\/+/, '')}`;
    const entries: [string, string][] = [
      ['hit', resolveAssetUrl('assets/audio/sledgehammer-hit.ogg')],
      ['break', resolveAssetUrl('assets/audio/concrete-breaking.ogg')],
      ['rubble', resolveAssetUrl('assets/audio/stone-rubble.ogg')],
    ];
    await Promise.all(
      entries.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok || !this.ctx) return;
          const arr = await res.arrayBuffer();
          const decoded = await this.ctx.decodeAudioData(arr);
          this.buffers.set(key, decoded);
        } catch {
          // Audio gracefully stays silent if blocked/unavailable
        }
      })
    );
  }

  /** Procedural filtered-noise downswing whoosh (zero external asset download). */
  playSwingWhoosh(heavy = false): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const dur = heavy ? 0.24 : 0.17;
    if (!this.whooshBuffer) {
      const len = Math.floor(this.ctx.sampleRate * 0.28);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.sin((i / len) * Math.PI);
      }
      this.whooshBuffer = buf;
    }
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.whooshBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(heavy ? 320 : 480, now);
    filter.frequency.exponentialRampToValueAtTime(heavy ? 110 : 190, now + dur);
    filter.Q.value = heavy ? 1.4 : 1.8;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.005, now);
    gain.gain.linearRampToValueAtTime(heavy ? 0.36 : 0.24, now + dur * 0.45);
    gain.gain.exponentialRampToValueAtTime(0.005, now + dur);
    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  /** Play sledgehammer impact scaled by force/blocks shattered */
  playHammerHit(intensity = 1.0): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const buf = this.buffers.get('hit');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const clamped = Math.max(0.35, Math.min(1.4, intensity));
    src.playbackRate.value = 0.88 + Math.random() * 0.22 - (clamped - 1) * 0.08;
    const g = this.ctx.createGain();
    g.gain.value = 0.55 * clamped;
    src.connect(g).connect(this.masterGain);
    src.start();
  }

  /** Play a slice of concrete-breaking.ogg when multiple blocks fracture or collapse */
  playConcreteBreak(blocksBroken: number): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = performance.now();
    if (now - this.lastBreakAt < 140) return;
    this.lastBreakAt = now;

    const buf = this.buffers.get('break');
    if (!buf) return;
    const scale = Math.min(1.0, 0.28 + blocksBroken / 28);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.85 + Math.random() * 0.28;

    const g = this.ctx.createGain();
    const startOffset = Math.min(Math.max(0, buf.duration - 2.2), Math.random() * Math.max(0.1, buf.duration * 0.45));
    const dur = Math.min(buf.duration - startOffset, 0.75 + scale * 1.15);
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(0.01, t);
    g.gain.linearRampToValueAtTime(0.38 * scale, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.005, t + dur);

    src.connect(g).connect(this.masterGain);
    src.start(t, startOffset, dur);
  }

  /** Play stone-rubble.ogg scaled directly by Rapier collision contact force magnitude */
  playRubbleImpact(forceMagnitude: number): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = performance.now();
    if (now - this.lastRubbleAt < 58 || this.activeRubbleVoices >= 6) return;

    const norm = Math.max(0, Math.min(1, (forceMagnitude - 45) / 680));
    if (norm < 0.08) return;
    this.lastRubbleAt = now;

    const buf = this.buffers.get('rubble');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.82 + Math.random() * 0.42 + (1 - norm) * 0.16;

    const g = this.ctx.createGain();
    g.gain.value = 0.12 + norm * 0.48;
    this.activeRubbleVoices++;
    src.onended = () => {
      this.activeRubbleVoices = Math.max(0, this.activeRubbleVoices - 1);
    };

    src.connect(g).connect(this.masterGain);
    src.start();
  }
}
