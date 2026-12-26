import type { DynamicScoreRuntime } from "./dynamic-score-runtime";

export type TacticalSfxKind =
  | "sam-launch"
  | "lock-on"
  | "sea-skimmer"
  | "chaff"
  | "intercept"
  | "impact"
  | "ciws-burst"
  | "thunder"
  | "ui-click";

const SFX_COOLDOWN_MS: Record<TacticalSfxKind, number> = {
  "sam-launch": 180,
  "lock-on": 450,
  "sea-skimmer": 1400,
  chaff: 250,
  intercept: 220,
  impact: 220,
  "ciws-burst": 320,
  thunder: 4200,
  "ui-click": 60,
};

export class TacticalAudioBus {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private masterVolume = 0.8;
  private musicVolume = 0.72;
  private sfxVolume = 0.75;
  private muted = false;
  private unlocked = false;
  private readonly lastPlayedAt = new Map<TacticalSfxKind, number>();
  private readonly dynamicScore: DynamicScoreRuntime | null;
  private unlockController: AbortController | null = null;

  constructor(dynamicScore?: DynamicScoreRuntime | null) {
    this.dynamicScore = dynamicScore ?? null;
  }

  attachGestureUnlock(target: Window | Document = window): void {
    if (this.unlockController) return;
    this.unlockController = new AbortController();
    const { signal } = this.unlockController;
    const unlock = () => {
      void this.unlock();
    };
    target.addEventListener("pointerdown", unlock, { passive: true, signal });
    target.addEventListener("keydown", unlock, { passive: true, signal });
    target.addEventListener("click", unlock, { passive: true, signal });
  }

  async unlock(): Promise<void> {
    this.ensureContext();
    if (this.ctx && this.ctx.state === "suspended" && !this.muted) {
      try {
        await this.ctx.resume();
      } catch {
        /* ignore autoplay restrictions */
      }
    }
    this.unlocked = true;
    await this.dynamicScore?.resumeFromGesture();
    this.syncDynamicScore();
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AudioCtx =
      typeof window !== "undefined"
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext
        : undefined;
    if (!AudioCtx) return null;
    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.applyGains();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private applyGains(): void {
    if (!this.ctx || !this.masterGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(
      this.muted ? 0 : this.masterVolume,
      now,
      0.02,
    );
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume, now, 0.02);
  }

  private syncDynamicScore(): void {
    if (!this.dynamicScore) return;
    this.dynamicScore.setVolume(this.masterVolume * this.musicVolume);
    this.dynamicScore.setPreviewMuted(this.muted);
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    this.applyGains();
    this.syncDynamicScore();
  }

  setMusicVolume(volume: number): void {
    this.musicVolume = Math.max(0, Math.min(1, volume));
    this.syncDynamicScore();
  }

  setSfxVolume(volume: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, volume));
    this.applyGains();
  }

  async setMuted(muted: boolean): Promise<void> {
    this.muted = muted;
    this.applyGains();
    this.syncDynamicScore();
    if (this.ctx) {
      try {
        if (muted && this.ctx.state === "running") {
          await this.ctx.suspend();
        } else if (!muted && this.ctx.state === "suspended" && this.unlocked) {
          await this.ctx.resume();
        }
      } catch {
        /* ignore */
      }
    }
  }

  getState() {
    return {
      masterVolume: this.masterVolume,
      musicVolume: this.musicVolume,
      sfxVolume: this.sfxVolume,
      muted: this.muted,
    };
  }

  playSfx(kind: TacticalSfxKind): void {
    if (this.muted || this.masterVolume <= 0.001 || this.sfxVolume <= 0.001) {
      return;
    }
    if (!this.unlocked) return;
    const nowMs = performance.now();
    const last = this.lastPlayedAt.get(kind) ?? -Infinity;
    if (nowMs - last < SFX_COOLDOWN_MS[kind]) return;
    this.lastPlayedAt.set(kind, nowMs);

    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || ctx.state !== "running") return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(this.sfxGain);

    switch (kind) {
      case "ui-click":
        osc.type = "triangle";
        osc.frequency.setValueAtTime(640, t);
        osc.frequency.exponentialRampToValueAtTime(320, t + 0.045);
        gain.gain.setValueAtTime(0.08, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
        osc.start(t);
        osc.stop(t + 0.055);
        break;
      case "lock-on":
        osc.type = "sine";
        osc.frequency.setValueAtTime(880, t);
        osc.frequency.setValueAtTime(1174, t + 0.07);
        gain.gain.setValueAtTime(0.11, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        osc.start(t);
        osc.stop(t + 0.17);
        break;
      case "sam-launch":
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(210, t);
        osc.frequency.exponentialRampToValueAtTime(95, t + 0.28);
        gain.gain.setValueAtTime(0.16, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        osc.start(t);
        osc.stop(t + 0.31);
        break;
      case "sea-skimmer":
        osc.type = "square";
        osc.frequency.setValueAtTime(740, t);
        osc.frequency.setValueAtTime(520, t + 0.12);
        osc.frequency.setValueAtTime(740, t + 0.24);
        gain.gain.setValueAtTime(0.12, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
        osc.start(t);
        osc.stop(t + 0.37);
        break;
      case "chaff":
        osc.type = "triangle";
        osc.frequency.setValueAtTime(1400, t);
        osc.frequency.exponentialRampToValueAtTime(420, t + 0.12);
        gain.gain.setValueAtTime(0.09, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
        osc.start(t);
        osc.stop(t + 0.14);
        break;
      case "intercept":
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(340, t);
        osc.frequency.exponentialRampToValueAtTime(72, t + 0.22);
        gain.gain.setValueAtTime(0.18, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.start(t);
        osc.stop(t + 0.25);
        break;
      case "impact":
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(125, t);
        osc.frequency.exponentialRampToValueAtTime(38, t + 0.36);
        gain.gain.setValueAtTime(0.24, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
        osc.start(t);
        osc.stop(t + 0.39);
        break;
      case "ciws-burst": {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(78, t);
        osc.frequency.setValueAtTime(86, t + 0.08);
        osc.frequency.setValueAtTime(74, t + 0.16);
        gain.gain.setValueAtTime(0.11, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.start(t);
        osc.stop(t + 0.25);
        break;
      }
      case "thunder": {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(62, t);
        osc.frequency.exponentialRampToValueAtTime(28, t + 1.35);
        gain.gain.setValueAtTime(0.01, t);
        gain.gain.linearRampToValueAtTime(0.14, t + 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 1.45);
        osc.start(t);
        osc.stop(t + 1.5);
        break;
      }
    }
  }

  dispose(): void {
    this.unlockController?.abort();
    this.unlockController = null;
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
    this.sfxGain = null;
  }
}
