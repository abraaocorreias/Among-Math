/**
 * Motor de Áudio 100% original via Web Audio API (osciladores, filtros e envelopes).
 * - Zero arquivos externos com direitos autorais e zero sons copiados.
 * - Peso quase zero; desbloqueado somente após a primeira interação do usuário.
 * - Independente da opção "Sem movimento" (reduceMotion).
 */

export interface SoundSettings {
  muted: boolean;
  volume: number; // 0..1
}

const SOUND_STORAGE_KEY = 'skeld_sound_settings_v1';

function loadSettings(): SoundSettings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SOUND_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SoundSettings>;
      return {
        muted: Boolean(parsed.muted),
        volume:
          typeof parsed.volume === 'number' && parsed.volume >= 0 && parsed.volume <= 1
            ? parsed.volume
            : 0.25,
      };
    }
  } catch {
    // ignora storage
  }
  return { muted: false, volume: 0.25 };
}

function saveSettings(next: SoundSettings): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SOUND_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignora storage
  }
}

class SkeldSoundEngine {
  private settings: SoundSettings = loadSettings();
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private ambientStop: (() => void) | null = null;
  private listeners = new Set<() => void>();

  getSettings(): SoundSettings {
    return { ...this.settings };
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  setMuted(muted: boolean): void {
    this.settings = { ...this.settings, muted };
    saveSettings(this.settings);
    if (muted) this.stopTelaoAmbient();
    this.notify();
  }

  toggleMuted(): boolean {
    const next = !this.settings.muted;
    this.setMuted(next);
    return next;
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Number(volume.toFixed(2))));
    this.settings = { ...this.settings, volume: clamped };
    saveSettings(this.settings);
    this.notify();
  }

  unlockAudio(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.unlocked = true;
  }

  private canPlay(): boolean {
    if (this.settings.muted || this.settings.volume <= 0.005) return false;
    if (!this.unlocked) this.unlockAudio();
    return Boolean(this.ctx && this.unlocked);
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    gainScale = 0.25,
    delaySec = 0,
  ): void {
    if (!this.canPlay() || !this.ctx) return;
    const now = this.ctx.currentTime + delaySec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const peak = Math.max(0.002, this.settings.volume * gainScale);

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playTaskSuccess(): void {
    this.tone(523.25, 523.25, 0.11, 'triangle', 0.28, 0);
    this.tone(659.25, 659.25, 0.11, 'triangle', 0.28, 0.09);
    this.tone(783.99, 1046.5, 0.18, 'sine', 0.3, 0.18);
  }

  playTaskFail(): void {
    this.tone(240, 130, 0.18, 'sawtooth', 0.22, 0);
    this.tone(160, 105, 0.22, 'square', 0.18, 0.12);
  }

  playElimination(): void {
    this.tone(190, 52, 0.32, 'sawtooth', 0.34, 0);
    this.tone(95, 42, 0.36, 'triangle', 0.3, 0.05);
  }

  playBodyReported(): void {
    this.tone(370, 554, 0.15, 'triangle', 0.32, 0);
    this.tone(554, 740, 0.28, 'sine', 0.3, 0.12);
  }

  playVoteCast(): void {
    this.tone(440, 620, 0.09, 'sine', 0.2, 0);
  }

  playSabotageAlarm(): void {
    this.tone(580, 410, 0.2, 'sawtooth', 0.22, 0);
    this.tone(580, 410, 0.2, 'sawtooth', 0.22, 0.26);
  }

  playMeetingCall(): void {
    this.tone(330, 660, 0.16, 'triangle', 0.3, 0);
    this.tone(495, 880, 0.24, 'triangle', 0.3, 0.14);
  }

  playFootstep(): void {
    this.tone(140, 95, 0.045, 'sine', 0.06, 0);
  }

  playVictorySting(): void {
    this.tone(392, 392, 0.12, 'triangle', 0.28, 0);
    this.tone(523.25, 523.25, 0.12, 'triangle', 0.28, 0.12);
    this.tone(659.25, 783.99, 0.32, 'sine', 0.32, 0.24);
  }

  playDefeatSting(): void {
    this.tone(311, 277, 0.2, 'sawtooth', 0.22, 0);
    this.tone(246, 175, 0.35, 'triangle', 0.24, 0.18);
  }

  isTelaoAmbientActive(): boolean {
    return Boolean(this.ambientStop);
  }

  startTelaoAmbient(): void {
    if (this.ambientStop || !this.canPlay() || !this.ctx) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.value = 110; // Lá grave suave
    osc2.type = 'triangle';
    osc2.frequency.value = 164.81; // Quinta espacial sutil

    filter.type = 'lowpass';
    filter.frequency.value = 340;

    gain.gain.value = Math.max(0.002, this.settings.volume * 0.09);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);

    osc1.start();
    osc2.start();

    this.ambientStop = () => {
      try {
        osc1.stop();
        osc2.stop();
        osc1.disconnect();
        osc2.disconnect();
        gain.disconnect();
      } catch {
        // já parado
      }
      this.ambientStop = null;
      this.notify();
    };
    this.notify();
  }

  stopTelaoAmbient(): void {
    this.ambientStop?.();
  }
}

export const soundEngine = new SkeldSoundEngine();
