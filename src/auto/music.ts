// Tự sáng tác nhạc nền ngay trên trình duyệt (Web Audio), nên không lo bản quyền và không cần máy chủ.
// Mỗi "tâm trạng" có nhịp độ, vòng hợp âm và bộ nhạc cụ riêng.

export type Mood = "vui" | "nhe_nhang" | "soi_dong";

export const MOODS: Record<Mood, { label: string; bpm: number; desc: string }> = {
  vui: { label: "Vui tươi", bpm: 110, desc: "vlog, du lịch, ăn uống" },
  nhe_nhang: { label: "Nhẹ nhàng", bpm: 82, desc: "kỷ niệm, phong cảnh, gia đình" },
  soi_dong: { label: "Sôi động", bpm: 126, desc: "thể thao, tiệc tùng, nhảy" },
};

// Tần số nốt theo số MIDI
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// Hợp âm (số MIDI), mỗi hợp âm kéo dài 1 ô nhịp
const PROGRESSIONS: Record<Mood, number[][]> = {
  vui: [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]], // C G Am F
  nhe_nhang: [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]], // Fmaj7 Em7 Dm7 Cmaj7
  soi_dong: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], // Am F C G
};

function noiseBuffer(ctx: BaseAudioContext) {
  const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < d.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    d[i] = (seed / 0x7fffffff) * 2 - 1;
  }
  return buf;
}

export async function renderMusic(mood: Mood, seconds: number, sampleRate = 44100): Promise<AudioBuffer> {
  const { bpm } = MOODS[mood];
  const beat = 60 / bpm;
  const bar = beat * 4;
  const length = Math.ceil((seconds + 0.5) * sampleRate);
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  const noise = noiseBuffer(ctx);

  const master = ctx.createGain();
  master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);
  // mờ dần đầu và cuối bài
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(0.9, 1);
  master.gain.setValueAtTime(0.9, Math.max(1, seconds - 2));
  master.gain.linearRampToValueAtTime(0, seconds);

  const kick = (t: number, vol = 1) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.9 * vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + 0.45);
  };
  const noiseHit = (t: number, type: BiquadFilterType, freq: number, decay: number, vol: number) => {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    s.connect(f).connect(g).connect(master);
    s.start(t, Math.random() * 0.5);
    s.stop(t + decay + 0.02);
  };
  const tone = (t: number, midi: number, dur: number, type: OscillatorType, vol: number, cutoff: number, attack = 0.005) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz(midi);
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(f).connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.05);
  };

  const prog = PROGRESSIONS[mood];
  const bars = Math.ceil(seconds / bar) + 1;
  for (let b = 0; b < bars; b++) {
    const t0 = b * bar;
    const chord = prog[b % prog.length];
    const intro = b < 2;

    // Pad hợp âm
    for (const n of chord) {
      const vol = mood === "nhe_nhang" ? 0.07 : 0.045;
      tone(t0, n, bar * 1.05, mood === "soi_dong" ? "sawtooth" : "triangle", vol, mood === "nhe_nhang" ? 1400 : 1800, 0.25);
      if (mood === "nhe_nhang") tone(t0, n + 0.08, bar * 1.05, "sine", 0.04, 2000, 0.4); // hơi lệch tông cho dày
    }

    for (let i = 0; i < 16; i++) {
      const t = t0 + (i * beat) / 4;
      const isBeat = i % 4 === 0;
      const beatIdx = i / 4;

      if (mood === "soi_dong") {
        if (!intro && isBeat) kick(t);
        if (!intro && (beatIdx === 1 || beatIdx === 3)) noiseHit(t, "bandpass", 1500, 0.18, 0.35);
        if (i % 4 === 2) noiseHit(t, "highpass", 8000, 0.05, 0.18);
        if (!intro && i % 2 === 0) tone(t, chord[0] - 24, beat / 2.2, "sawtooth", 0.16, 500);
        tone(t, chord[(i % chord.length)] + 12, beat / 4, "square", 0.035, 3000);
      } else if (mood === "vui") {
        if (!intro && (beatIdx === 0 || beatIdx === 2 || i === 10)) kick(t, 0.9);
        if (!intro && (beatIdx === 1 || beatIdx === 3)) noiseHit(t, "bandpass", 1800, 0.14, 0.28);
        if (i % 2 === 0) noiseHit(t, "highpass", 7500, 0.04, i % 4 === 2 ? 0.14 : 0.08);
        if (!intro && (beatIdx === 0 || beatIdx === 2 || i === 7)) tone(t, chord[0] - 24, beat * 0.9, "triangle", 0.25, 700);
        if (i % 2 === 0) tone(t, chord[(i / 2) % chord.length] + 12, beat / 2, "triangle", 0.07, 4000);
      } else {
        if (!intro && i === 0) kick(t, 0.6);
        if (i % 2 === 1) noiseHit(t, "highpass", 9000, 0.06, 0.05);
        if (!intro && i === 0) tone(t, chord[0] - 24, bar * 0.9, "sine", 0.22, 400, 0.05);
        if (i % 4 === 0) tone(t, chord[beatIdx % chord.length] + 12, beat * 1.8, "sine", 0.09, 3000, 0.01);
      }
    }
  }
  return ctx.startRendering();
}

/** Chuyển AudioBuffer thành file WAV 16-bit. */
export function toWav(buf: AudioBuffer): Uint8Array {
  const ch = buf.numberOfChannels;
  const len = buf.length;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  out.setUint32(4, 36 + len * ch * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, "data");
  out.setUint32(40, len * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(out.buffer);
}
