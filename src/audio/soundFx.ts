/**
 * Lightweight zero-asset Web Audio synthesizer for crisp tactile fishing feedback.
 * Unlocks lazily on the first user interaction.
 */
export class SoundFx {
  private ctx: AudioContext | null = null;
  private _muted = false;
  private lastReelTickMs = 0;

  get muted(): boolean {
    return this._muted;
  }

  set muted(val: boolean) {
    this._muted = val;
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      this.ctx = new AudioCtx();
    }
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    volume: number
  ): void {
    if (this._muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  private noiseBurst(duration: number, filterFreq: number, volume: number): void {
    if (this._muted || !this.ctx || this.ctx.state !== 'running') return;
    const sampleCount = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, sampleCount, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / sampleCount, 1.8);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    filter.Q.value = 0.85;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }

  playCast(): void {
    this.tone(460, 140, 0.19, 'sine', 0.1);
    this.noiseBurst(0.16, 1200, 0.08);
  }

  playSplash(intensity = 1): void {
    this.noiseBurst(0.22 * intensity, 760, Math.min(0.2, 0.1 * intensity));
    this.tone(320, 95, 0.18, 'sine', Math.min(0.14, 0.08 * intensity));
  }

  playNibble(): void {
    this.tone(540, 720, 0.08, 'sine', 0.08);
  }

  playBite(): void {
    this.tone(660, 980, 0.12, 'triangle', 0.14);
    this.playSplash(1.1);
  }

  playHookSet(): void {
    this.tone(240, 520, 0.14, 'triangle', 0.15);
    this.noiseBurst(0.12, 1600, 0.12);
  }

  playReelTick(tensionRatio: number): void {
    const now = performance.now();
    const minInterval = 68 - tensionRatio * 24;
    if (now - this.lastReelTickMs < minInterval) return;
    this.lastReelTickMs = now;
    const freq = 620 + tensionRatio * 480;
    this.tone(freq, freq * 0.72, 0.032, 'square', 0.028);
  }

  playSurgeSplash(): void {
    this.noiseBurst(0.18, 950, 0.075);
  }

  playSnap(): void {
    this.tone(820, 110, 0.22, 'sawtooth', 0.18);
    this.noiseBurst(0.15, 2100, 0.14);
  }

  playLanded(): void {
    this.tone(440, 440, 0.14, 'triangle', 0.12);
    setTimeout(() => this.tone(554.37, 554.37, 0.15, 'triangle', 0.12), 95);
    setTimeout(() => this.tone(659.25, 659.25, 0.28, 'triangle', 0.14), 195);
  }

  playCash(): void {
    this.tone(987.77, 987.77, 0.11, 'sine', 0.12);
    setTimeout(() => this.tone(1318.51, 1318.51, 0.24, 'sine', 0.14), 70);
  }
}
