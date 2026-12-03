import type { BitDepthOption, SampleRateOption } from '../types';

/**
 * Resamples an AudioBuffer to targetSampleRate using cubic Hermite interpolation
 * so high-resolution exports like 192kHz work consistently across all browsers.
 */
export function resampleAudioBufferData(
  buffer: AudioBuffer,
  targetSampleRate: SampleRateOption
): Float32Array[] {
  const numChannels = buffer.numberOfChannels;
  const srcRate = buffer.sampleRate;

  if (srcRate === targetSampleRate) {
    const out: Float32Array[] = [];
    for (let ch = 0; ch < numChannels; ch++) {
      out.push(new Float32Array(buffer.getChannelData(ch)));
    }
    return out;
  }

  const ratio = srcRate / targetSampleRate;
  const newLength = Math.max(1, Math.round(buffer.length / ratio));
  const channels: Float32Array[] = [];

  for (let ch = 0; ch < numChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const dst = new Float32Array(newLength);
    const maxIdx = src.length - 1;

    for (let i = 0; i < newLength; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;

      const xm1 = src[Math.max(0, idx - 1)];
      const x0 = src[Math.min(maxIdx, idx)];
      const x1 = src[Math.min(maxIdx, idx + 1)];
      const x2 = src[Math.min(maxIdx, idx + 2)];

      // 4-point Catmull-Rom / cubic Hermite interpolation
      const c0 = x0;
      const c1 = 0.5 * (x1 - xm1);
      const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
      const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);

      const sample = ((c3 * frac + c2) * frac + c1) * frac + c0;
      dst[i] = Math.max(-1, Math.min(1, sample));
    }

    channels.push(dst);
  }

  return channels;
}

/**
 * Encodes an AudioBuffer into a standard RIFF PCM WAV Blob at 16-bit or 24-bit
 * and the requested sample rate (44.1kHz - 192kHz).
 */
export function encodeAudioBufferToWav(
  buffer: AudioBuffer,
  targetSampleRate: SampleRateOption,
  bitDepth: BitDepthOption
): Blob {
  const channels = resampleAudioBufferData(buffer, targetSampleRate);
  const numChannels = channels.length;
  const numFrames = channels[0].length;
  const bytesPerSample = bitDepth === 24 ? 3 : 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = targetSampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const totalSize = 44 + dataSize;

  const arrayBuffer = new ArrayBuffer(totalSize);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  // RIFF chunk descriptor
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');

  // fmt sub-chunk
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);

  // data sub-chunk
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const clamped = Math.max(-1, Math.min(1, channels[ch][i]));
        const intVal = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
        view.setInt16(offset, Math.max(-32768, Math.min(32767, intVal)), true);
        offset += 2;
      }
    }
  } else {
    // 24-bit little-endian signed PCM
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const clamped = Math.max(-1, Math.min(1, channels[ch][i]));
        const intVal = clamped < 0 ? Math.round(clamped * 8388608) : Math.round(clamped * 8388607);
        const s = Math.max(-8388608, Math.min(8388607, intVal));
        view.setUint8(offset, s & 0xff);
        view.setUint8(offset + 1, (s >> 8) & 0xff);
        view.setUint8(offset + 2, (s >> 16) & 0xff);
        offset += 3;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function computeWaveformPeaks(buffer: AudioBuffer, numBars = 240): {
  peaks: number[];
  peakDb: number;
} {
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / numBars));
  const peaks: number[] = [];
  let globalMax = 0.00001;

  for (let i = 0; i < numBars; i++) {
    const start = i * step;
    const end = Math.min(data.length, start + step);
    let max = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(data[j]);
      if (abs > max) max = abs;
    }
    if (max > globalMax) globalMax = max;
    peaks.push(max);
  }

  const peakDb = 20 * Math.log10(Math.max(1e-5, globalMax));
  return { peaks, peakDb };
}

export function mergeFloat32Chunks(chunks: Float32Array[]): Float32Array<ArrayBuffer> {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const result = new Float32Array(new ArrayBuffer(total * 4));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
