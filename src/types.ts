export type Language = 'nl' | 'en';

export type SampleRateOption = 44100 | 48000 | 96000 | 192000;
export type BitDepthOption = 16 | 24;
export type NoiseCancelMode = 'auto' | 'light' | 'studio' | 'aggressive';
export type LowCutOption = 0 | 40 | 80 | 120 | 180 | 240;

export interface EqBand {
  id: string;
  label: string;
  type: 'lowshelf' | 'peaking' | 'highshelf';
  freq: number;
  gainDb: number;
  q: number;
}

export interface DspSettings {
  inputGainDb: number;
  lowCutHz: LowCutOption;
  eqEnabled: boolean;
  eqBands: EqBand[];
  aiNoiseCancel: {
    enabled: boolean;
    mode: NoiseCancelMode;
    thresholdOffsetDb: number;
    reductionStrength: number; // 0 to 100
  };
  aiClarity: {
    enabled: boolean;
    amount: number; // 0 to 100
    presenceBoostDb: number; // 0 to 10
    deMudCutDb: number; // -8 to 0
    airBoostDb: number; // 0 to 8
  };
}

export interface TranscriptData {
  text: string;
  summary?: string;
  keyPoints?: string[];
  language: string;
  generatedAt: string;
  model: string;
}

export interface RecordedClip {
  id: string;
  name: string;
  groupId: string;
  segmentIndex: number;
  createdAt: string;
  durationSec: number;
  sampleRate: SampleRateOption;
  bitDepth: BitDepthOption;
  channels: number;
  rawBuffer: AudioBuffer;
  enhancedBuffer: AudioBuffer | null;
  useEnhanced: boolean;
  waveformPeaks: number[];
  enhancedWaveformPeaks: number[] | null;
  peakDb: number;
  noiseReductionAppliedDb?: number;
  clarityAppliedPct?: number;
  transcript?: TranscriptData;
  loopStartRatio: number;
  loopEndRatio: number;
  loopEnabled: boolean;
}

export interface AutoRecordConfig {
  armed: boolean;
  noiseFloorDb: number;
  startThresholdDb: number;
  stopThresholdDb: number;
  holdSeconds: number;
  isLearning: boolean;
}

export interface ThresholdAlertConfig {
  enabled: boolean;
  thresholdDb: number;
  email: string;
  cooldownSec: number;
}

export interface AlertLogEntry {
  id: string;
  recipient: string;
  peakDb: number;
  thresholdDb: number;
  clipName: string;
  timestamp: string;
  status: 'logged' | 'webhook_sent';
  mailtoUrl?: string;
}

export interface AudioDeviceOption {
  deviceId: string;
  label: string;
  kind: 'hardware' | 'demo';
}
