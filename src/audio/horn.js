/**
 * Vehicle Horn and Emergency Ambulance Siren Audio System using Web Audio API.
 * Supports:
 * - Red Double Decker Bus: Deep dual-tone pneumatic air horn (174.6 Hz / 220.0 Hz)
 * - Electric Van: Dual-tone city horn (392.0 Hz / 440.0 Hz)
 * - IU Ambulance: Emergency wailing siren with distance attenuation and auto-timeout
 */

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function setParamSmooth(param, target, durationSec, now) {
  if (!param) return;
  const safeTarget = Number.isFinite(target) ? target : 0;
  const dur = Math.max(0.005, Number.isFinite(durationSec) ? durationSec : 0.05);
  const t = Number.isFinite(now) ? now : 0;
  try {
    if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(t);
    if (typeof param.setValueAtTime === 'function') {
      const current = Number.isFinite(param.value) ? param.value : safeTarget;
      param.setValueAtTime(current, t);
    }
    if (typeof param.linearRampToValueAtTime === 'function') {
      param.linearRampToValueAtTime(safeTarget, t + dur);
    } else {
      param.value = safeTarget;
    }
  } catch {
    try { param.value = safeTarget; } catch { /* Optional on partial audio contexts. */ }
  }
}

export class VehicleHornAudio {
  constructor({ host = globalThis, volume = 0.55 } = {}) {
    this.host = host;
    this.volume = Number.isFinite(Number(volume)) ? clamp(Number(volume), 0, 1) : 0.55;
    this.muted = false;
    this.suspended = false;
    this.unlocked = false;
    this.disposed = false;
    this.context = null;
    this.masterGain = null;
    this.activeHonks = new Set();
    this.sirenActive = false;
    this.sirenNodes = null;
    this.lastHonkAt = -Infinity;
    this.sirenTimeout = null;
  }

  _effectiveVolume() {
    return (this.muted || this.suspended || this.disposed) ? 0 : this.volume;
  }

  _ensureContext() {
    if (this.disposed) return null;
    const AudioCtx = this.host?.AudioContext ?? this.host?.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.context) {
      try {
        this.context = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (!this.masterGain && this.context?.createGain) {
      this.masterGain = this.context.createGain();
      this.masterGain.gain.value = this._effectiveVolume();
      this.masterGain.connect(this.context.destination);
    }
    if (!this.muted && !this.suspended && this.context.state === 'suspended') {
      try { this.context.resume?.().catch?.(() => {}); } catch { /* Gesture may be required. */ }
    }
    return this.context;
  }

  _syncMasterGain(durationSec = 0.05) {
    if (!this.context || !this.masterGain) return;
    setParamSmooth(this.masterGain.gain, this._effectiveVolume(), durationSec, this.context.currentTime ?? 0);
  }

  async unlock() {
    if (this.disposed || this.muted || this.suspended) return false;
    const ctx = this._ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try { await ctx.resume?.(); } catch { /* Resume can reject without gesture. */ }
    }
    this.unlocked = ctx.state === 'running';
    this._syncMasterGain(0.05);
    return this.unlocked;
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.disposed) return;
    if (this.muted) {
      this.stopHonks();
      try { this.context?.suspend?.(); } catch { /* Optional. */ }
    } else if (!this.suspended && this.context?.state === 'suspended') {
      try { this.context.resume?.().catch?.(() => {}); } catch { /* Optional. */ }
    }
    this._syncMasterGain(0.04);
  }

  setVolume(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    this.volume = clamp(parsed, 0, 1);
    if (this.disposed) return;
    if (this.volume === 0) this.stopHonks();
    this._syncMasterGain(0.04);
  }

  setSuspended(suspended) {
    this.suspended = !!suspended;
    if (this.disposed) return;
    if (this.suspended) {
      this.stopHonks();
      try { this.context?.suspend?.(); } catch { /* Optional. */ }
    } else if (!this.muted && this.context?.state === 'suspended') {
      try { this.context.resume?.().catch?.(() => {}); } catch { /* Optional. */ }
    }
    this._syncMasterGain(0.04);
  }

  stopHonks() {
    for (const honk of [...this.activeHonks]) {
      honk.cleanup(true);
    }
  }

  /**
   * Sound vehicle horn.
   * @param {boolean} isBus Whether sounding for the Red Bus or a smaller van
   */
  honk(isBus = false) {
    if (this.disposed || this.muted || this.suspended || this.volume <= 0) return;
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime ?? 0;
    if (now - this.lastHonkAt < 0.22) return;
    this.lastHonkAt = now;

    const duration = isBus ? 0.45 : 0.3;
    const freqs = isBus ? [174.61, 220.00] : [392.00, 440.00];

    try {
      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.001, now);
      envGain.gain.linearRampToValueAtTime(isBus ? 0.35 : 0.24, now + 0.03);
      envGain.gain.setValueAtTime(isBus ? 0.35 : 0.24, now + duration - 0.06);
      envGain.gain.linearRampToValueAtTime(0.001, now + duration);

      const filter = ctx.createBiquadFilter();
      filter.type = isBus ? 'lowpass' : 'bandpass';
      filter.frequency.setValueAtTime(isBus ? 1400 : 1800, now);

      envGain.connect(filter);
      filter.connect(this.masterGain ?? ctx.destination);

      const oscs = [];
      for (const freq of freqs) {
        const osc = ctx.createOscillator();
        osc.type = isBus ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(freq, now);
        osc.detune?.setValueAtTime?.((Math.random() - 0.5) * 8, now);

        osc.connect(envGain);
        osc.start(now);
        osc.stop(now + duration + 0.04);
        oscs.push(osc);
      }

      let cleaned = false;
      const entry = {
        cleanup: (forceStop = false) => {
          if (cleaned) return;
          cleaned = true;
          this.activeHonks.delete(entry);
          for (const osc of oscs) {
            try { osc.onended = null; } catch {}
            if (forceStop) { try { osc.stop(); } catch {} }
            try { osc.disconnect(); } catch {}
          }
          try { envGain.disconnect(); } catch {}
          try { filter.disconnect(); } catch {}
        },
      };
      this.activeHonks.add(entry);
      const lastOsc = oscs[oscs.length - 1];
      if (lastOsc) lastOsc.onended = () => entry.cleanup(false);
    } catch {}
  }

  /**
   * Starts emergency ambulance siren with auto-timeout.
   */
  startSiren() {
    if (this.disposed) return;
    if (this.sirenActive && this.sirenNodes) return;
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.stopSiren(); // Clear any existing instance
    this.sirenActive = true;

    try {
      const now = ctx.currentTime ?? 0;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.2);

      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(700, now);

      const lfo = ctx.createOscillator();
      lfo.frequency.setValueAtTime(0.75, now); // ~1.3s wail cycle

      const lfoGain = ctx.createGain();
      lfoGain.gain.setValueAtTime(160, now); // ±160 Hz sweep (540 to 860 Hz)

      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(850, now);
      filter.Q.setValueAtTime(1.6, now);

      osc.connect(gain);
      gain.connect(filter);
      filter.connect(this.masterGain ?? ctx.destination);

      osc.start(now);
      lfo.start(now);

      this.sirenNodes = { osc, lfo, lfoGain, gain, filter };
      if (this.muted || this.suspended) {
        this._syncMasterGain(0.01);
        try { ctx.suspend?.(); } catch {}
      }

      // Safety timeout: Siren automatically shuts off after 10 seconds max
      this.sirenTimeout = setTimeout(() => {
        if (this.sirenActive) this.stopSiren();
      }, 10000);
    } catch {
      this.sirenActive = false;
    }
  }

  /**
   * Distance-based acoustic attenuation so siren fades smoothly away from player.
   */
  updateSiren(ambulancePos, playerPos) {
    if (this.disposed || this.muted || this.suspended || !this.sirenActive || !this.sirenNodes?.gain || !ambulancePos || !playerPos) return;
    const ctx = this.context;
    if (!ctx) return;

    try {
      const dist = Math.hypot(ambulancePos.x - playerPos.x, ambulancePos.z - playerPos.z);
      // Full volume within 12m, fades to inaudible beyond 65m
      const factor = Math.max(0, Math.min(1, 1 - (dist - 12) / 53));
      const targetGain = 0.22 * factor * factor;
      setParamSmooth(this.sirenNodes.gain.gain, Math.max(0.0001, targetGain), 0.1, ctx.currentTime ?? 0);
    } catch {}
  }

  /**
   * Stops emergency ambulance siren immediately with a clean ramp.
   */
  stopSiren() {
    this.sirenActive = false;
    if (this.sirenTimeout) {
      clearTimeout(this.sirenTimeout);
      this.sirenTimeout = null;
    }

    if (!this.sirenNodes) return;
    const nodes = this.sirenNodes;
    this.sirenNodes = null;

    const cleanup = () => {
      try { nodes.osc.stop(); nodes.osc.disconnect(); } catch {}
      try { nodes.lfo.stop(); nodes.lfo.disconnect(); } catch {}
      try { nodes.lfoGain?.disconnect(); } catch {}
      try { nodes.gain.disconnect(); } catch {}
      try { nodes.filter.disconnect(); } catch {}
    };

    const ctx = this.context;
    if (ctx && !this.disposed && nodes.gain) {
      setParamSmooth(nodes.gain.gain, 0.0001, 0.2, ctx.currentTime ?? 0);
      setTimeout(cleanup, 250);
    } else {
      cleanup();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unlocked = false;
    this.stopHonks();
    this.stopSiren();
    try { this.masterGain?.disconnect(); } catch {}
    this.masterGain = null;
    const ctx = this.context;
    this.context = null;
    if (ctx) {
      try { ctx.close?.(); } catch {}
    }
  }
}

export const hornAudio = new VehicleHornAudio();
