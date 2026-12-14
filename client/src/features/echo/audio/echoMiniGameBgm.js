// Musik latar prosedural Web Audio untuk Mini-Game ECHO:
// 1. EchoRunnerBgm ("Garden Hop Arcade", 128 BPM ceria)
// 2. EchoRaceBgm ("Turbo Echo Grand Prix", 142 BPM energik)
import { createSynth, makeImpulse, midi } from '../../../shared/audio/synth';

const LOOKAHEAD = 0.15;

// ==========================================
// 1. LOMPAT TAMAN ECHO ("Garden Hop Arcade" - 128 BPM)
// ==========================================
const RUNNER_BPM = 128;
const RUNNER_STEP = 60 / RUNNER_BPM / 4;
const RUNNER_LEN = 128; // 8 bar

// Progresi akor ceria: C - G - Am - F
const RUNNER_CHORDS = [
  [60, 64, 67], // C
  [59, 62, 67], // G/B
  [57, 60, 64], // Am
  [57, 60, 65]  // F
];
const RUNNER_ROOTS = [36, 43, 45, 41];

const RUNNER_MELODY = new Map(
  [
    [0, 76, 2], [2, 79, 2], [4, 84, 2], [6, 81, 2], [8, 79, 2], [10, 76, 2], [12, 79, 4],
    [16, 74, 2], [18, 79, 2], [20, 83, 2], [22, 79, 2], [24, 77, 2], [26, 74, 2], [28, 71, 4],
    [32, 72, 2], [34, 76, 2], [36, 81, 2], [38, 84, 2], [40, 83, 2], [42, 81, 2], [44, 79, 4],
    [48, 77, 2], [50, 81, 2], [52, 84, 2], [54, 86, 2], [56, 84, 3], [60, 79, 4]
  ].map(([step, note, len]) => [step, [note, len]])
);

export class EchoRunnerBgm {
  constructor() {
    this.ctx = null;
    this.timer = null;
    this.step = 0;
    this.volume = 0;
  }

  get playing() {
    return this.timer !== null;
  }

  attach(ctx) {
    if (this.ctx === ctx) return;
    this.ctx = ctx;
    this.synth = createSynth(ctx);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3.5;
    comp.connect(ctx.destination);

    this.out = ctx.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(comp);

    this.bus = ctx.createGain();
    this.bus.connect(this.out);

    this.dry = ctx.createGain();
    this.dry.connect(this.out);

    const verb = ctx.createConvolver();
    verb.buffer = makeImpulse(ctx, 1.4, 2.6);
    const send = ctx.createGain();
    send.gain.value = 0.24;
    this.bus.connect(send);
    send.connect(verb);
    verb.connect(this.out);
  }

  setVolume(volume) {
    this.volume = volume;
    if (this.out && this.ctx) {
      this.out.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.05);
    }
  }

  start(ctx) {
    this.attach(ctx);
    if (this.timer) return;
    this.next = ctx.currentTime + 0.06;
    this.timer = setInterval(() => this.tick(), 25);
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    const now = this.ctx.currentTime;
    if (this.next < now - 0.05) this.next = now + 0.05;
    while (this.next < now + LOOKAHEAD) {
      this.playStep(this.step % RUNNER_LEN, this.next);
      this.next += RUNNER_STEP;
      this.step += 1;
    }
  }

  playStep(step, t) {
    const { tone, noise } = this.synth;
    const bar = Math.floor(step / 16) % 4;
    const b = step % 16;
    const secondHalf = step >= 64;

    // Kick & hi-hat arcade ringan
    if (b === 0 || b === 8 || b === 10) {
      tone({ t, f: 135, f2: 46, dur: 0.2, gain: 0.56, out: this.dry });
    }
    if (b === 4 || b === 12) {
      noise({ t, dur: 0.075, gain: 0.14, type: 'bandpass', f: 1850, q: 1.2, out: this.bus });
      tone({ t, f: 220, f2: 120, dur: 0.06, type: 'triangle', gain: 0.12, out: this.dry });
    }
    if (b % 2 === 1) {
      noise({ t, dur: 0.025, gain: 0.045, type: 'highpass', f: 6500, out: this.bus });
    }

    // Bass memantul oktaf
    if (b % 4 === 0 || b % 4 === 2) {
      const oct = b % 4 === 2 ? 12 : 0;
      tone({
        t,
        f: midi(RUNNER_ROOTS[bar] + oct),
        dur: RUNNER_STEP * 1.7,
        type: 'triangle',
        gain: 0.34,
        attack: 0.003,
        filter: { f: 780, f2: 260, q: 1.5 },
        out: this.dry
      });
    }

    // Pad akor ceria
    if (b === 0) {
      RUNNER_CHORDS[bar].forEach(n => {
        tone({ t, f: midi(n), dur: RUNNER_STEP * 13, type: 'sine', gain: 0.038, attack: 0.04, out: this.bus });
      });
    }

    // Melodi utama kalimba/chiptune
    const note = RUNNER_MELODY.get(step % 64);
    if (note) {
      const f = midi(note[0]);
      const dur = Math.max(note[1] * RUNNER_STEP * 1.08, 0.15);
      tone({ t, f, dur, type: 'triangle', gain: 0.17, attack: 0.002, out: this.bus });
      tone({ t, f: f * 2, dur: dur * 0.45, type: 'sine', gain: 0.055, attack: 0.001, out: this.bus });
      if (secondHalf) {
        tone({ t, f: midi(note[0] + 12), dur: dur * 0.65, type: 'sine', gain: 0.065, attack: 0.002, out: this.bus });
      }
    } else if (b % 4 === 2) {
      const arpNote = RUNNER_CHORDS[bar][(b / 2) % 3] + 12;
      tone({ t, f: midi(arpNote), dur: 0.12, type: 'sine', gain: 0.05, attack: 0.001, out: this.bus });
    }
  }
}

// ==========================================
// 2. BALAP MOBIL ECHO ("Turbo Echo Grand Prix" - 142 BPM)
// ==========================================
const RACE_BPM = 142;
const RACE_STEP = 60 / RACE_BPM / 4;
const RACE_LEN = 128; // 8 bar

// Progresi balap energik: Am - F - C - G
const RACE_CHORDS = [
  [57, 60, 64], // Am
  [53, 57, 60], // F
  [60, 64, 67], // C
  [55, 59, 62]  // G
];
const RACE_ROOTS = [33, 29, 36, 31]; // A1, F1, C2, G1

const RACE_MELODY = new Map(
  [
    [0, 69, 2], [2, 72, 2], [4, 76, 2], [6, 79, 2], [8, 81, 3], [12, 79, 2], [14, 76, 2],
    [16, 77, 2], [18, 76, 2], [20, 72, 2], [22, 69, 2], [24, 72, 3], [28, 76, 3],
    [32, 79, 2], [34, 81, 2], [36, 84, 3], [40, 83, 2], [42, 81, 2], [44, 79, 4],
    [48, 79, 2], [50, 76, 2], [52, 74, 2], [54, 79, 2], [56, 83, 3], [60, 81, 4]
  ].map(([step, note, len]) => [step, [note, len]])
);

export class EchoRaceBgm {
  constructor() {
    this.ctx = null;
    this.timer = null;
    this.step = 0;
    this.volume = 0;
  }

  get playing() {
    return this.timer !== null;
  }

  attach(ctx) {
    if (this.ctx === ctx) return;
    this.ctx = ctx;
    this.synth = createSynth(ctx);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -13;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);

    this.out = ctx.createGain();
    this.out.gain.value = this.volume * 1.05;
    this.out.connect(comp);

    this.bus = ctx.createGain();
    this.bus.connect(this.out);

    this.dry = ctx.createGain();
    this.dry.connect(this.out);

    const verb = ctx.createConvolver();
    verb.buffer = makeImpulse(ctx, 1.5, 2.8);
    const send = ctx.createGain();
    send.gain.value = 0.26;
    this.bus.connect(send);
    send.connect(verb);
    verb.connect(this.out);
  }

  setVolume(volume) {
    this.volume = volume;
    if (this.out && this.ctx) {
      this.out.gain.setTargetAtTime(volume * 1.05, this.ctx.currentTime, 0.05);
    }
  }

  start(ctx) {
    this.attach(ctx);
    if (this.timer) return;
    this.next = ctx.currentTime + 0.06;
    this.timer = setInterval(() => this.tick(), 25);
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    const now = this.ctx.currentTime;
    if (this.next < now - 0.05) this.next = now + 0.05;
    while (this.next < now + LOOKAHEAD) {
      this.playStep(this.step % RACE_LEN, this.next);
      this.next += RACE_STEP;
      this.step += 1;
    }
  }

  playStep(step, t) {
    const { tone, noise } = this.synth;
    const bar = Math.floor(step / 16) % 4;
    const b = step % 16;
    const secondHalf = step >= 64;

    // Kick four-on-the-floor bertenaga + snare di ketukan 2 & 4
    if (b % 4 === 0) {
      tone({ t, f: 165, f2: 42, dur: 0.22, gain: 0.72, out: this.dry });
      noise({ t, dur: 0.014, gain: 0.14, f: 4200, out: this.dry });
    }
    if (b === 4 || b === 12) {
      noise({ t, dur: 0.1, gain: 0.2, type: 'bandpass', f: 2100, q: 1.1, out: this.bus });
      tone({ t, f: 240, f2: 115, dur: 0.07, type: 'triangle', gain: 0.16, out: this.dry });
    }
    if (b % 2 === 1) {
      noise({ t, dur: 0.028, gain: 0.06, type: 'highpass', f: 7400, out: this.bus });
    }

    // Bass 1/16 rolling synthwave oktaf
    if (b % 2 === 0) {
      const oct = b % 4 === 2 ? 12 : 0;
      tone({
        t,
        f: midi(RACE_ROOTS[bar] + oct),
        dur: RACE_STEP * 1.45,
        type: 'sawtooth',
        gain: 0.28,
        attack: 0.002,
        filter: { f: 950, f2: 320, q: 2 },
        out: this.dry
      });
    }

    // Arpeggio 1/16 turbo shimmer
    const arpIdx = b % 3;
    const arpNote = RACE_CHORDS[bar][arpIdx] + (secondHalf ? 12 : 0);
    tone({
      t,
      f: midi(arpNote),
      dur: RACE_STEP * 1.15,
      type: 'triangle',
      gain: b % 4 === 0 ? 0.06 : 0.048,
      attack: 0.002,
      out: this.bus
    });

    // Lead balap saw+square cerah
    const note = RACE_MELODY.get(step % 64);
    if (note) {
      const nMidi = note[0] + (secondHalf ? 12 : 0);
      const dur = Math.max(note[1] * RACE_STEP * 1.05, 0.13);
      tone({
        t,
        f: midi(nMidi),
        dur,
        type: 'sawtooth',
        gain: 0.13,
        attack: 0.004,
        filter: { f: 2400, f2: 1200, q: 1.4 },
        out: this.bus
      });
      tone({ t, f: midi(nMidi), dur: dur * 0.7, type: 'square', gain: 0.045, attack: 0.002, out: this.bus });
    }
  }
}
