const targetSr = 16000;
const frame = 320; // 20 ms

// Inspect only the edges. A quiet pause between verses is part of the recitation.
function trimEdges(samples: Float32Array) {
  const levels: number[] = [];
  let peak = 0;
  for (let i = 0; i < samples.length; i += frame) {
    const end = Math.min(i + frame, samples.length);
    let energy = 0;
    for (let j = i; j < end; j++) energy += samples[j] ** 2;
    const rms = Math.sqrt(energy / (end - i));
    levels.push(rms);
    peak = Math.max(peak, rms);
  }
  if (peak < 0.003) return samples;
  const threshold = Math.min(0.006, peak * 0.035);
  const first = levels.findIndex(level => level >= threshold);
  let last = levels.length - 1;
  while (last > first && levels[last] < threshold) last--;
  if (first < 0 || last - first < 4) return samples;

  // Require 800 ms of silence, retaining 240 ms before and 360 ms after speech.
  const start = first >= 40 ? (first - 12) * frame : 0;
  const end = (last + 1) * frame;
  const stop = samples.length - end >= 40 * frame ? end + 18 * frame : samples.length;
  return samples.subarray(start, stop);
}

export function encode(samples: Float32Array) {
  const wavBuffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(wavBuffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetSr, true);
  view.setUint32(28, targetSr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return new Blob([wavBuffer], { type: 'audio/wav' });
}

export async function prepareAudio(audio: Blob, mode: 'trim' | 'align' | 'trim-wav' = 'trim') {
  // Decode directly at the target rate to limit memory use for long sessions.
  const decoder = new OfflineAudioContext(1, 1, targetSr);
  const decoded = await decoder.decodeAudioData(await audio.arrayBuffer());
  const mono = decoded.getChannelData(0);
  if (!mono.length) throw new Error('Empty recording');
  if (decoded.numberOfChannels > 1) {
    for (let channel = 1; channel < decoded.numberOfChannels; channel++) {
      const other = decoded.getChannelData(channel);
      for (let i = 0; i < mono.length; i++) mono[i] += other[i];
    }
    for (let i = 0; i < mono.length; i++) mono[i] /= decoded.numberOfChannels;
  }
  const samples = mode === 'align' ? mono : trimEdges(mono);
  return {
    audio: mode === 'trim' && samples.length === mono.length ? audio : encode(samples),
    seconds: Math.max(1, Math.ceil(samples.length / targetSr)),
  };
}
