import { PitchDetector } from 'pitchy';
import { chromaFromSpectrum, dbToMags, type Chroma } from './analysis';
import { renderPluck } from './pluck';
import { midiToFreq } from '../music/theory';
import { settings } from '../settings';

export interface Onset {
  time: number; // AudioContext time the attack reached the mic
  strength: number;
}

type OnsetListener = (o: Onset) => void;

const FFT_SIZE = 8192;
const PITCH_SIZE = 2048;

class AudioEngine {
  ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private stream: MediaStream | null = null;
  private onsetListeners = new Set<OnsetListener>();
  private db = new Float32Array(FFT_SIZE / 2);
  private mags = new Float32Array(FFT_SIZE / 2);
  private timeBuf = new Float32Array(PITCH_SIZE);
  private detector = PitchDetector.forFloat32Array(PITCH_SIZE);
  private pluckCache = new Map<number, AudioBuffer>();
  private moduleLoaded = false;
  level = 0;

  /** Must be called from a user gesture (tap) the first time. */
  context(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  get listening() {
    return !!this.stream;
  }

  async startMic(): Promise<void> {
    const ctx = this.context();
    if (this.stream) return;
    if (!navigator.mediaDevices?.getUserMedia)
      throw new Error('Microphone needs HTTPS. Open the https:// address (accept the certificate warning).');
    this.stream = await navigator.mediaDevices.getUserMedia({
      // Voice processing wrecks music: turn it all off.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const src = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = FFT_SIZE;
    this.analyser.smoothingTimeConstant = 0;
    src.connect(this.analyser);
    if (!this.moduleLoaded) {
      await ctx.audioWorklet.addModule(new URL('onset-worklet.js', document.baseURI).href);
      this.moduleLoaded = true;
    }
    this.worklet = new AudioWorkletNode(ctx, 'onset-processor');
    this.worklet.port.postMessage({ sensitivity: settings.get().sensitivity });
    this.worklet.port.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'onset') for (const l of this.onsetListeners) l({ time: d.time, strength: d.strength });
      else if (d.type === 'level') this.level = d.rms;
    };
    src.connect(this.worklet);
    // Worklets only run when connected to the graph; route through a silent gain.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    this.worklet.connect(mute).connect(ctx.destination);
  }

  stopMic() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.worklet?.disconnect();
    this.worklet = null;
    this.analyser = null;
  }

  setSensitivity(s: number) {
    this.worklet?.port.postMessage({ sensitivity: s });
  }

  onOnset(l: OnsetListener): () => void {
    this.onsetListeners.add(l);
    return () => this.onsetListeners.delete(l);
  }

  chroma(): Chroma | null {
    if (!this.analyser || !this.ctx) return null;
    this.analyser.getFloatFrequencyData(this.db);
    return chromaFromSpectrum(dbToMags(this.db, this.mags), this.ctx.sampleRate, FFT_SIZE);
  }

  pitch(): { hz: number | null; clarity: number } {
    if (!this.analyser || !this.ctx) return { hz: null, clarity: 0 };
    this.analyser.getFloatTimeDomainData(this.timeBuf);
    let rms = 0;
    for (const v of this.timeBuf) rms += v * v;
    if (Math.sqrt(rms / this.timeBuf.length) < 0.004) return { hz: null, clarity: 0 };
    const [hz, clarity] = this.detector.findPitch(this.timeBuf, this.ctx.sampleRate);
    return { hz: hz > 60 && hz < 2000 ? hz : null, clarity };
  }

  /** Seconds between the user hearing/playing something and us timestamping it. */
  latency(): number {
    const cal = settings.get().latencyMs;
    if (cal !== null) return cal / 1000;
    const ctx = this.ctx;
    return ctx ? (ctx.outputLatency || 0) + ctx.baseLatency + 0.02 : 0.08;
  }

  // ---------- output ----------

  private pluckBuffer(midi: number): AudioBuffer {
    const ctx = this.context();
    let buf = this.pluckCache.get(midi);
    if (!buf) {
      const len = Math.round(ctx.sampleRate * 2.2);
      const data = new Float32Array(len);
      renderPluck(data, 0, midiToFreq(midi), ctx.sampleRate, 0.35, midi);
      buf = ctx.createBuffer(1, len, ctx.sampleRate);
      buf.copyToChannel(data, 0);
      this.pluckCache.set(midi, buf);
    }
    return buf;
  }

  playNote(midi: number, when = 0, gain = 0.8) {
    const ctx = this.context();
    const src = ctx.createBufferSource();
    src.buffer = this.pluckBuffer(midi);
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(ctx.destination);
    src.start(when || ctx.currentTime);
  }

  /** Strum notes given in string order G C E A. Down = G→A. */
  strum(midis: number[], when = 0, direction: 'D' | 'U' = 'D') {
    const ctx = this.context();
    const t0 = when || ctx.currentTime + 0.01;
    const order = direction === 'D' ? midis : [...midis].reverse();
    order.forEach((m, i) => this.playNote(m, t0 + i * 0.014, 0.55));
  }

  click(when: number, accent: boolean) {
    const ctx = this.context();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = accent ? 1600 : 1100;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    osc.connect(g).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.06);
  }
}

export const audio = new AudioEngine();
