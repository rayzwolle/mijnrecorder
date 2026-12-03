import type { DspSettings } from '../types';

export const DEFAULT_DSP_SETTINGS: DspSettings = {
  inputGainDb: 0,
  lowCutHz: 80,
  eqEnabled: true,
  eqBands: [
    { id: 'low', label: 'Low', type: 'lowshelf', freq: 110, gainDb: 0, q: 0.7 },
    { id: 'lowmid', label: 'Low-Mid', type: 'peaking', freq: 380, gainDb: -1.5, q: 1.2 },
    { id: 'highmid', label: 'Presence', type: 'peaking', freq: 3100, gainDb: 2.0, q: 1.1 },
    { id: 'high', label: 'Air', type: 'highshelf', freq: 9500, gainDb: 1.5, q: 0.7 },
  ],
  aiNoiseCancel: {
    enabled: true,
    mode: 'auto',
    thresholdOffsetDb: 8,
    reductionStrength: 72,
  },
  aiClarity: {
    enabled: true,
    amount: 65,
    presenceBoostDb: 3.5,
    deMudCutDb: -3.0,
    airBoostDb: 2.5,
  },
};

export interface LiveDspChain {
  inputNode: GainNode;
  lowCutNode: BiquadFilterNode;
  humNotch50: BiquadFilterNode;
  humNotch60: BiquadFilterNode;
  aiGateNode: GainNode;
  eqNodes: BiquadFilterNode[];
  deMudNode: BiquadFilterNode;
  presenceNode: BiquadFilterNode;
  airNode: BiquadFilterNode;
  clarityCompressor: DynamicsCompressorNode;
  outputGainNode: GainNode;
  preAnalyser: AnalyserNode;
  postAnalyser: AnalyserNode;
  updateSettings: (settings: DspSettings, bypass?: boolean) => void;
  applyAdaptiveNoiseGate: (rmsDb: number, noiseFloorDb: number, settings: DspSettings) => number;
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(lin: number): number {
  return 20 * Math.log10(Math.max(1e-5, lin));
}

/**
 * Creates a full Web Audio live DSP chain with Pre/Post FFT Analysers,
 * Low-Cut HPF, AI Noise Suppression (hum notches + adaptive gate),
 * 4-Band Parametric EQ, and AI Clarity ("Helderder Geluid") harmonics/dynamics.
 */
export function createLiveDspChain(ctx: BaseAudioContext, initialSettings: DspSettings): LiveDspChain {
  const inputNode = ctx.createGain();
  const preAnalyser = ctx.createAnalyser();
  preAnalyser.fftSize = 4096;
  preAnalyser.smoothingTimeConstant = 0.72;

  const lowCutNode = ctx.createBiquadFilter();
  lowCutNode.type = 'highpass';
  lowCutNode.Q.value = 0.707;

  const humNotch50 = ctx.createBiquadFilter();
  humNotch50.type = 'notch';
  humNotch50.frequency.value = 50;
  humNotch50.Q.value = 8;

  const humNotch60 = ctx.createBiquadFilter();
  humNotch60.type = 'notch';
  humNotch60.frequency.value = 60;
  humNotch60.Q.value = 8;

  const aiGateNode = ctx.createGain();
  aiGateNode.gain.value = 1;

  const eqNodes = initialSettings.eqBands.map((band) => {
    const node = ctx.createBiquadFilter();
    node.type = band.type;
    node.frequency.value = band.freq;
    node.Q.value = band.q;
    node.gain.value = band.gainDb;
    return node;
  });

  // AI Clarity nodes: De-mud (280Hz), Presence (3.2kHz), Air (11kHz) + Soft-knee leveler
  const deMudNode = ctx.createBiquadFilter();
  deMudNode.type = 'peaking';
  deMudNode.frequency.value = 280;
  deMudNode.Q.value = 1.4;

  const presenceNode = ctx.createBiquadFilter();
  presenceNode.type = 'peaking';
  presenceNode.frequency.value = 3200;
  presenceNode.Q.value = 1.0;

  const airNode = ctx.createBiquadFilter();
  airNode.type = 'highshelf';
  airNode.frequency.value = 10500;
  airNode.Q.value = 0.7;

  const clarityCompressor = ctx.createDynamicsCompressor();
  clarityCompressor.threshold.value = -24;
  clarityCompressor.knee.value = 16;
  clarityCompressor.ratio.value = 2.6;
  clarityCompressor.attack.value = 0.008;
  clarityCompressor.release.value = 0.14;

  const outputGainNode = ctx.createGain();
  outputGainNode.gain.value = 1;

  const postAnalyser = ctx.createAnalyser();
  postAnalyser.fftSize = 4096;
  postAnalyser.smoothingTimeConstant = 0.72;

  // Wire graph
  inputNode.connect(preAnalyser);
  inputNode.connect(lowCutNode);
  lowCutNode.connect(humNotch50);
  humNotch50.connect(humNotch60);
  humNotch60.connect(aiGateNode);

  let prev: AudioNode = aiGateNode;
  for (const eq of eqNodes) {
    prev.connect(eq);
    prev = eq;
  }

  prev.connect(deMudNode);
  deMudNode.connect(presenceNode);
  presenceNode.connect(airNode);
  airNode.connect(clarityCompressor);
  clarityCompressor.connect(outputGainNode);
  outputGainNode.connect(postAnalyser);

  const updateSettings = (settings: DspSettings, bypass = false) => {
    const now = ctx.currentTime;
    inputNode.gain.setTargetAtTime(dbToLinear(settings.inputGainDb), now, 0.015);

    if (bypass) {
      lowCutNode.frequency.setTargetAtTime(10, now, 0.015);
      humNotch50.Q.setTargetAtTime(0.01, now, 0.015);
      humNotch60.Q.setTargetAtTime(0.01, now, 0.015);
      eqNodes.forEach((n) => n.gain.setTargetAtTime(0, now, 0.015));
      deMudNode.gain.setTargetAtTime(0, now, 0.015);
      presenceNode.gain.setTargetAtTime(0, now, 0.015);
      airNode.gain.setTargetAtTime(0, now, 0.015);
      clarityCompressor.ratio.setTargetAtTime(1, now, 0.015);
      outputGainNode.gain.setTargetAtTime(1, now, 0.015);
      aiGateNode.gain.setTargetAtTime(1, now, 0.015);
      return;
    }

    // Low-cut + AI rumble removal
    const effectiveLowCut =
      settings.aiNoiseCancel.enabled && settings.lowCutHz < 75
        ? settings.aiNoiseCancel.mode === 'aggressive'
          ? 110
          : 75
        : Math.max(10, settings.lowCutHz);
    lowCutNode.frequency.setTargetAtTime(effectiveLowCut, now, 0.02);

    // Hum notches active when AI Noise Canceling is on
    const notchQ = settings.aiNoiseCancel.enabled
      ? settings.aiNoiseCancel.mode === 'light'
        ? 14
        : 8
      : 0.01;
    humNotch50.Q.setTargetAtTime(notchQ, now, 0.02);
    humNotch60.Q.setTargetAtTime(notchQ, now, 0.02);

    // Parametric EQ
    settings.eqBands.forEach((band, idx) => {
      const node = eqNodes[idx];
      if (!node) return;
      node.frequency.setTargetAtTime(band.freq, now, 0.02);
      node.Q.setTargetAtTime(band.q, now, 0.02);
      node.gain.setTargetAtTime(settings.eqEnabled ? band.gainDb : 0, now, 0.02);
    });

    // AI Clarity ("Helderder Geluid")
    if (settings.aiClarity.enabled) {
      const scale = settings.aiClarity.amount / 100;
      deMudNode.gain.setTargetAtTime(settings.aiClarity.deMudCutDb * scale, now, 0.02);
      presenceNode.gain.setTargetAtTime(settings.aiClarity.presenceBoostDb * scale, now, 0.02);
      airNode.gain.setTargetAtTime(settings.aiClarity.airBoostDb * scale, now, 0.02);
      clarityCompressor.ratio.setTargetAtTime(1.5 + scale * 1.8, now, 0.02);
      outputGainNode.gain.setTargetAtTime(1 + scale * 0.28, now, 0.02);
    } else {
      deMudNode.gain.setTargetAtTime(0, now, 0.02);
      presenceNode.gain.setTargetAtTime(0, now, 0.02);
      airNode.gain.setTargetAtTime(0, now, 0.02);
      clarityCompressor.ratio.setTargetAtTime(1, now, 0.02);
      outputGainNode.gain.setTargetAtTime(1, now, 0.02);
    }
  };

  updateSettings(initialSettings);

  let currentGateDb = 0;
  const applyAdaptiveNoiseGate = (
    rmsDb: number,
    noiseFloorDb: number,
    settings: DspSettings
  ): number => {
    if (!settings.aiNoiseCancel.enabled) {
      aiGateNode.gain.setTargetAtTime(1, ctx.currentTime, 0.015);
      currentGateDb = 0;
      return 0;
    }

    const strengthRatio = settings.aiNoiseCancel.reductionStrength / 100;
    const modeMultiplier =
      settings.aiNoiseCancel.mode === 'aggressive'
        ? 1.25
        : settings.aiNoiseCancel.mode === 'studio'
          ? 1.0
          : settings.aiNoiseCancel.mode === 'light'
            ? 0.65
            : 0.95;

    const gateOpenDb = noiseFloorDb + settings.aiNoiseCancel.thresholdOffsetDb;
    const maxAttenDb = -26 * strengthRatio * modeMultiplier;

    let targetAttenDb = 0;
    if (rmsDb < gateOpenDb) {
      const deficit = Math.min(18, gateOpenDb - rmsDb);
      targetAttenDb = Math.max(maxAttenDb, -deficit * 1.6 * strengthRatio);
    }

    // Smooth downward expander attack/release
    const coeff = targetAttenDb > currentGateDb ? 0.35 : 0.12;
    currentGateDb = currentGateDb + (targetAttenDb - currentGateDb) * coeff;

    aiGateNode.gain.setTargetAtTime(dbToLinear(currentGateDb), ctx.currentTime, 0.012);
    return Math.abs(currentGateDb);
  };

  return {
    inputNode,
    lowCutNode,
    humNotch50,
    humNotch60,
    aiGateNode,
    eqNodes,
    deMudNode,
    presenceNode,
    airNode,
    clarityCompressor,
    outputGainNode,
    preAnalyser,
    postAnalyser,
    updateSettings,
    applyAdaptiveNoiseGate,
  };
}

/**
 * Offline AI Noise Cancellation + Clarity/Brightness Renderer.
 * Estimates the quietest 10% frames as noise floor, performs adaptive multi-band
 * downward noise reduction + Biquad Clarity & Parametric EQ + peak-safe normalization.
 */
export async function renderAiEnhancedBuffer(
  rawBuffer: AudioBuffer,
  settings: DspSettings
): Promise<{
  enhancedBuffer: AudioBuffer;
  estimatedReductionDb: number;
}> {
  const sampleRate = rawBuffer.sampleRate;
  const length = rawBuffer.length;
  const numChannels = rawBuffer.numberOfChannels;

  // Step 1: Adaptive noise floor estimation & frame-level soft spectral/envelope suppression
  const workingBuffer = new AudioBuffer({
    length,
    numberOfChannels: numChannels,
    sampleRate,
  });

  const frameSize = Math.max(256, Math.round(sampleRate * 0.02)); // 20ms frames
  let totalReductionAcc = 0;
  let reducedFrames = 0;

  for (let ch = 0; ch < numChannels; ch++) {
    const src = rawBuffer.getChannelData(ch);
    const dst = new Float32Array(src.length);
    dst.set(src);

    if (settings.aiNoiseCancel.enabled) {
      const frameRmsList: number[] = [];
      for (let i = 0; i < src.length; i += frameSize) {
        const end = Math.min(src.length, i + frameSize);
        let sumSq = 0;
        for (let j = i; j < end; j++) {
          sumSq += src[j] * src[j];
        }
        frameRmsList.push(Math.sqrt(sumSq / Math.max(1, end - i)));
      }

      const sorted = [...frameRmsList].sort((a, b) => a - b);
      const percentile15 = sorted[Math.floor(sorted.length * 0.15)] || 1e-4;
      const noiseFloorDb = linearToDb(percentile15);
      const gateThreshDb = noiseFloorDb + settings.aiNoiseCancel.thresholdOffsetDb;
      const strength = settings.aiNoiseCancel.reductionStrength / 100;
      const modeMult =
        settings.aiNoiseCancel.mode === 'aggressive'
          ? 1.25
          : settings.aiNoiseCancel.mode === 'light'
            ? 0.65
            : 1.0;

      // Compute smooth gain envelope per frame
      const frameGains = new Float32Array(frameRmsList.length);
      let smoothedGain = 1;
      for (let f = 0; f < frameRmsList.length; f++) {
        const rmsDb = linearToDb(frameRmsList[f]);
        let targetDb = 0;
        if (rmsDb < gateThreshDb) {
          const deficit = Math.min(20, gateThreshDb - rmsDb);
          targetDb = Math.max(-24 * strength * modeMult, -deficit * 1.45 * strength);
          totalReductionAcc += Math.abs(targetDb);
          reducedFrames++;
        }
        const targetLin = dbToLinear(targetDb);
        smoothedGain = targetLin > smoothedGain
          ? smoothedGain * 0.55 + targetLin * 0.45
          : smoothedGain * 0.78 + targetLin * 0.22;
        frameGains[f] = smoothedGain;
      }

      // Apply interpolated frame gain to avoid clicks
      for (let f = 0; f < frameRmsList.length; f++) {
        const start = f * frameSize;
        const end = Math.min(src.length, start + frameSize);
        const g0 = frameGains[f];
        const g1 = frameGains[Math.min(frameGains.length - 1, f + 1)];
        const span = Math.max(1, end - start);
        for (let j = start; j < end; j++) {
          const t = (j - start) / span;
          dst[j] = src[j] * (g0 + (g1 - g0) * t);
        }
      }
    }

    workingBuffer.copyToChannel(dst, ch);
  }

  // Step 2: Run through OfflineAudioContext for exact Parametric EQ, Low-Cut & AI Clarity
  const offlineCtx = new OfflineAudioContext(numChannels, length, sampleRate);
  const source = offlineCtx.createBufferSource();
  source.buffer = workingBuffer;

  const dsp = createLiveDspChain(offlineCtx, settings);
  source.connect(dsp.inputNode);
  dsp.postAnalyser.connect(offlineCtx.destination);
  source.start(0);

  const rendered = await offlineCtx.startRendering();

  // Step 3: Gentle peak-safe loudness normalization when AI Clarity is active
  if (settings.aiClarity.enabled) {
    let peak = 0;
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const data = rendered.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        const abs = Math.abs(data[i]);
        if (abs > peak) peak = abs;
      }
    }
    if (peak > 0.01) {
      const targetPeak = dbToLinear(-1.2); // -1.2 dBFS broadcast ceiling
      const normGain = Math.min(2.4, targetPeak / peak);
      if (normGain > 1.05 || peak > 0.98) {
        for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
          const data = rendered.getChannelData(ch);
          for (let i = 0; i < data.length; i++) {
            data[i] = Math.max(-0.98, Math.min(0.98, data[i] * normGain));
          }
        }
      }
    }
  }

  const estimatedReductionDb =
    reducedFrames > 0 ? Number((totalReductionAcc / reducedFrames).toFixed(1)) : 0;

  return {
    enhancedBuffer: rendered,
    estimatedReductionDb,
  };
}

/**
 * Generates a realistic acoustic test signal (formant speech-like pulses + 60Hz hum + noise floor)
 * so users can test FFT, AI Noise Canceling, AI Clarity, Auto-Start/Stop, and Threshold Alerts
 * without needing a physical USB microphone connected.
 */
export function createAcousticDemoSource(ctx: AudioContext): {
  output: GainNode;
  stop: () => void;
} {
  const output = ctx.createGain();
  output.gain.value = 0.7;

  // 1. Speech-like modulated oscillator cluster
  const carrier = ctx.createOscillator();
  carrier.type = 'sawtooth';
  carrier.frequency.value = 145;

  const formant1 = ctx.createBiquadFilter();
  formant1.type = 'bandpass';
  formant1.frequency.value = 680;
  formant1.Q.value = 4.5;

  const formant2 = ctx.createBiquadFilter();
  formant2.type = 'bandpass';
  formant2.frequency.value = 2400;
  formant2.Q.value = 5.0;

  const speechEnv = ctx.createGain();
  speechEnv.gain.value = 0.35;

  // 2. 60Hz electrical hum + 120Hz harmonic
  const hum = ctx.createOscillator();
  hum.type = 'sine';
  hum.frequency.value = 60;
  const humGain = ctx.createGain();
  humGain.gain.value = 0.08;

  // 3. Ambient room noise (white/pink noise buffer)
  const noiseLen = ctx.sampleRate * 2;
  const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
  const noiseData = noiseBuf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < noiseLen; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    noiseData[i] = (b0 + b1 + b2 + white * 0.1848) * 0.06;
  }
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = noiseBuf;
  noiseSrc.loop = true;
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.45;

  carrier.connect(formant1);
  formant1.connect(formant2);
  formant2.connect(speechEnv);
  speechEnv.connect(output);

  hum.connect(humGain);
  humGain.connect(output);

  noiseSrc.connect(noiseGain);
  noiseGain.connect(output);

  carrier.start();
  hum.start();
  noiseSrc.start();

  // Rhythmic cadence simulating spoken phrases with pauses
  const timer = window.setInterval(() => {
    const now = ctx.currentTime;
    const phase = Math.floor(Date.now() / 650) % 6;
    const isSpeaking = phase !== 4 && phase !== 5;
    speechEnv.gain.setTargetAtTime(isSpeaking ? 0.55 : 0.02, now, 0.04);
    carrier.frequency.setTargetAtTime(
      isSpeaking ? 130 + ((phase * 37) % 70) : 110,
      now,
      0.06
    );
    formant1.frequency.setTargetAtTime(isSpeaking ? 520 + phase * 140 : 400, now, 0.05);
  }, 320);

  return {
    output,
    stop: () => {
      window.clearInterval(timer);
      try {
        carrier.stop();
        hum.stop();
        noiseSrc.stop();
      } catch {
        // Ignore if already stopped
      }
      output.disconnect();
    },
  };
}
