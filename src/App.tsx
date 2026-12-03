import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Disc,
  Headphones,
  Mic,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Sliders,
  Sparkles,
  Square,
  Volume2,
} from 'lucide-react';
import type {
  AlertLogEntry,
  AudioDeviceOption,
  AutoRecordConfig,
  BitDepthOption,
  DspSettings,
  Language,
  LowCutOption,
  NoiseCancelMode,
  RecordedClip,
  SampleRateOption,
  ThresholdAlertConfig,
  TranscriptData,
} from './types';
import { getCopy } from './i18n';
import {
  createAcousticDemoSource,
  createLiveDspChain,
  DEFAULT_DSP_SETTINGS,
  linearToDb,
  renderAiEnhancedBuffer,
  type LiveDspChain,
} from './audio/dspEngine';
import { computeWaveformPeaks, mergeFloat32Chunks } from './audio/wavEncoder';
import { FftSpectrumAnalyzer } from './components/FftSpectrumAnalyzer';
import { ParametricEqCurve } from './components/ParametricEqCurve';
import { WaveformTransport } from './components/WaveformTransport';
import { RecordingsLibrary } from './components/RecordingsLibrary';
import { TranscriptionPanel } from './components/TranscriptionPanel';
import { AutomationPanel } from './components/AutomationPanel';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { HardwareLedMeter } from './components/HardwareLedMeter';
import { SonogramDisplay } from './components/SonogramDisplay';

type BottomTab = 'library' | 'transcript' | 'automation';
type OledMode = 'fft' | 'sonogram' | 'both';
type HardwarePreset = 'Spraak' | 'Veld' | 'Concert' | 'Studio';

function formatTimecode(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export default function App() {
  const [language, setLanguage] = useState<Language>('nl');
  const t = getCopy(language);

  // Hardware / Audio Config
  const [devices, setDevices] = useState<AudioDeviceOption[]>([
    { deviceId: 'demo', label: 'Demo Signaalbron (Spraak + 60Hz Ruis)', kind: 'demo' },
  ]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('demo');
  const [sampleRate, setSampleRate] = useState<SampleRateOption>(192000);
  const [bitDepth, setBitDepth] = useState<BitDepthOption>(24);
  const [monitorEnabled, setMonitorEnabled] = useState(false);
  const [talkbackActive, setTalkbackActive] = useState(false);
  const [measuredLatencyMs, setMeasuredLatencyMs] = useState<number>(18.4);
  const [seamlessSplitSec, setSeamlessSplitSec] = useState<number>(0); // 0 = off

  // DSP & AI Settings
  const [dspSettings, setDspSettings] = useState<DspSettings>(DEFAULT_DSP_SETTINGS);
  const [isAiOptimizing, setIsAiOptimizing] = useState(false);
  const [aiOptimizeNote, setAiOptimizeNote] = useState<string | null>(null);
  const [liveNoiseReductionDb, setLiveNoiseReductionDb] = useState<number>(0);

  // Auto-Start / Stop (Learn from Signal)
  const [autoRecord, setAutoRecord] = useState<AutoRecordConfig>({
    armed: false,
    noiseFloorDb: -52,
    startThresholdDb: -42,
    stopThresholdDb: -48,
    holdSeconds: 3,
    isLearning: false,
  });

  // Automation: Threshold Email & Volume Keys
  const [alertConfig, setAlertConfig] = useState<ThresholdAlertConfig>({
    enabled: false,
    thresholdDb: -6,
    email: 'studio@fieldrecorder.app',
    cooldownSec: 15,
  });
  const [alertLogs, setAlertLogs] = useState<AlertLogEntry[]>([]);
  const [volumeKeysEnabled, setVolumeKeysEnabled] = useState<boolean>(true);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Engine & Recording State
  const [engineRunning, setEngineRunning] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recElapsedSec, setRecElapsedSec] = useState(0);
  const [livePeakDb, setLivePeakDb] = useState(-96);
  const [liveRmsDb, setLiveRmsDb] = useState(-96);
  const [liveWaveHistory, setLiveWaveHistory] = useState<number[]>(new Array(120).fill(0.02));

  // Clips & Playback State
  const [clips, setClips] = useState<RecordedClip[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [abBypass, setAbBypass] = useState(false);
  const [enhancingClipId, setEnhancingClipId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<BottomTab>('library');
  const [oledMode, setOledMode] = useState<OledMode>('fft');
  const [activePreset, setActivePreset] = useState<HardwarePreset>('Spraak');

  const applyPreset = (preset: HardwarePreset) => {
    setActivePreset(preset);
    if (preset === 'Spraak') {
      setDspSettings((p) => ({
        ...p,
        lowCutHz: 120,
        aiNoiseCancel: { ...p.aiNoiseCancel, enabled: true, mode: 'studio', reductionStrength: 78 },
        aiClarity: { enabled: true, amount: 75, presenceBoostDb: 4.5, deMudCutDb: -3.5, airBoostDb: 2.5 },
        eqBands: [
          { ...p.eqBands[0], gainDb: -1.5 },
          { ...p.eqBands[1], gainDb: -2.0 },
          { ...p.eqBands[2], gainDb: 3.0 },
          { ...p.eqBands[3], gainDb: 2.0 },
        ],
      }));
    } else if (preset === 'Veld') {
      setDspSettings((p) => ({
        ...p,
        lowCutHz: 80,
        aiNoiseCancel: { ...p.aiNoiseCancel, enabled: true, mode: 'auto', reductionStrength: 62 },
        aiClarity: { enabled: true, amount: 55, presenceBoostDb: 2.5, deMudCutDb: -2.0, airBoostDb: 3.0 },
        eqBands: [
          { ...p.eqBands[0], gainDb: 0 },
          { ...p.eqBands[1], gainDb: -1.0 },
          { ...p.eqBands[2], gainDb: 1.5 },
          { ...p.eqBands[3], gainDb: 2.5 },
        ],
      }));
    } else if (preset === 'Concert') {
      setDspSettings((p) => ({
        ...p,
        lowCutHz: 40,
        aiNoiseCancel: { ...p.aiNoiseCancel, enabled: false, mode: 'light', reductionStrength: 20 },
        aiClarity: { enabled: true, amount: 30, presenceBoostDb: 1.5, deMudCutDb: -1.0, airBoostDb: 2.0 },
        eqBands: [
          { ...p.eqBands[0], gainDb: 1.5 },
          { ...p.eqBands[1], gainDb: -0.5 },
          { ...p.eqBands[2], gainDb: 1.0 },
          { ...p.eqBands[3], gainDb: 2.0 },
        ],
      }));
    } else {
      setDspSettings(DEFAULT_DSP_SETTINGS);
    }
  };

  // Refs for Web Audio Graph
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dspChainRef = useRef<LiveDspChain | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const demoSourceRef = useRef<{ output: GainNode; stop: () => void } | null>(null);
  const mediaSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const captureProcessorRef = useRef<ScriptProcessorNode | null>(null);

  // Recording buffers & counters
  const isRecordingRef = useRef(false);
  const rawChunksRef = useRef<Float32Array[]>([]);
  const segmentStartMsRef = useRef<number>(0);
  const currentGroupIdRef = useRef<string>('');
  const currentSegmentIndexRef = useRef<number>(1);
  const takeCounterRef = useRef<number>(1);

  // Playback refs
  const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playbackStartCtxTimeRef = useRef<number>(0);
  const playbackOffsetSecRef = useRef<number>(0);
  const isPlayingRef = useRef(false);

  // Auto-record & Alert refs
  const autoRecordRef = useRef(autoRecord);
  autoRecordRef.current = autoRecord;
  const dspSettingsRef = useRef(dspSettings);
  dspSettingsRef.current = dspSettings;
  const alertConfigRef = useRef(alertConfig);
  alertConfigRef.current = alertConfig;
  const lastAlertSentRef = useRef<number>(0);
  const lastSignalAboveStopRef = useRef<number>(Date.now());
  const learningSamplesRef = useRef<number[]>([]);

  // Section refs for smooth navigation
  const dspSectionRef = useRef<HTMLDivElement | null>(null);
  const bottomTabsRef = useRef<HTMLDivElement | null>(null);

  const activeClip = clips.find((c) => c.id === activeClipId) ?? null;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Enumerate USB / Microphone Audio Devices
  const scanAudioDevices = useCallback(async (requestPermission = false) => {
    try {
      if (requestPermission && navigator.mediaDevices?.getUserMedia) {
        const tempStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        tempStream.getTracks().forEach((tr) => tr.stop());
      }

      if (navigator.mediaDevices?.enumerateDevices) {
        const list = await navigator.mediaDevices.enumerateDevices();
        const inputs = list
          .filter((d) => d.kind === 'audioinput')
          .map((d, idx) => ({
            deviceId: d.deviceId,
            label: d.label || `Audio Interface / Mic #${idx + 1}`,
            kind: 'hardware' as const,
          }));

        setDevices([
          { deviceId: 'demo', label: 'Demo Signaalbron (Spraak + 60Hz Ruis)', kind: 'demo' },
          ...inputs,
        ]);

        if (requestPermission && inputs.length > 0) {
          setSelectedDeviceId(inputs[0].deviceId);
        }
      }
    } catch {
      showToast(
        language === 'nl'
          ? 'Microfoontoegang geweigerd — Demo Signaalbron blijft beschikbaar.'
          : 'Microphone access denied — Demo Signal source remains ready.'
      );
    }
  }, [language, showToast]);

  useEffect(() => {
    scanAudioDevices(false);
  }, [scanAudioDevices]);

  // Ensure AudioContext and Live DSP Chain exist
  const ensureAudioEngine = useCallback(async () => {
    if (!audioCtxRef.current) {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      audioCtxRef.current = ctx;
      const baseLat = (ctx.baseLatency || 0.01) * 1000;
      const outLat = (ctx.outputLatency || 0.008) * 1000;
      setMeasuredLatencyMs(Number(Math.max(8, baseLat + outLat).toFixed(1)));

      const chain = createLiveDspChain(ctx, dspSettingsRef.current);
      dspChainRef.current = chain;

      const monitorGain = ctx.createGain();
      monitorGain.gain.value = 0;
      chain.postAnalyser.connect(monitorGain);
      monitorGain.connect(ctx.destination);
      monitorGainRef.current = monitorGain;
    }

    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx;
  }, []);

  // Connect selected input source (USB/Mic or Acoustic Demo Source)
  const connectInputSource = useCallback(
    async (deviceId: string) => {
      const ctx = await ensureAudioEngine();
      const chain = dspChainRef.current!;

      // Tear down previous source
      if (demoSourceRef.current) {
        demoSourceRef.current.stop();
        demoSourceRef.current = null;
      }
      if (mediaSourceRef.current) {
        mediaSourceRef.current.disconnect();
        mediaSourceRef.current = null;
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((tr) => tr.stop());
        micStreamRef.current = null;
      }
      if (captureProcessorRef.current) {
        captureProcessorRef.current.disconnect();
        captureProcessorRef.current = null;
      }

      // Create script processor tap on input (raw) + post-DSP metering
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const silentSink = ctx.createGain();
      silentSink.gain.value = 0;
      processor.connect(silentSink);
      silentSink.connect(ctx.destination);

      processor.onaudioprocess = (ev) => {
        const inputData = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        let maxAbs = 0;
        for (let i = 0; i < inputData.length; i++) {
          const v = inputData[i];
          sumSq += v * v;
          const a = Math.abs(v);
          if (a > maxAbs) maxAbs = a;
        }
        const rms = Math.sqrt(sumSq / inputData.length);
        const rmsDb = linearToDb(rms);
        const peakDb = linearToDb(maxAbs);

        setLiveRmsDb(rmsDb);
        setLivePeakDb(peakDb);
        setLiveWaveHistory((prev) => [...prev.slice(1), Math.min(1, maxAbs * 1.4)]);

        // Adaptive AI noise gate feedback
        if (dspChainRef.current) {
          const reduction = dspChainRef.current.applyAdaptiveNoiseGate(
            rmsDb,
            autoRecordRef.current.noiseFloorDb,
            dspSettingsRef.current
          );
          setLiveNoiseReductionDb(Number(reduction.toFixed(1)));
        }

        // Collect learning samples if calibrating noise floor
        if (autoRecordRef.current.isLearning) {
          learningSamplesRef.current.push(rmsDb);
        }

        // Capture audio buffer chunks when recording
        if (isRecordingRef.current) {
          rawChunksRef.current.push(new Float32Array(inputData));
          setRecElapsedSec((Date.now() - segmentStartMsRef.current) / 1000);
        }
      };

      captureProcessorRef.current = processor;

      if (deviceId === 'demo') {
        const demo = createAcousticDemoSource(ctx);
        demo.output.connect(chain.inputNode);
        demo.output.connect(processor);
        demoSourceRef.current = demo;
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: { exact: deviceId },
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 1,
          },
        });
        micStreamRef.current = stream;
        const src = ctx.createMediaStreamSource(stream);
        src.connect(chain.inputNode);
        src.connect(processor);
        mediaSourceRef.current = src;
      }

      setEngineRunning(true);
    },
    [ensureAudioEngine]
  );

  // Update Live DSP whenever settings change
  useEffect(() => {
    if (dspChainRef.current) {
      dspChainRef.current.updateSettings(dspSettings, false);
    }
  }, [dspSettings]);

  // Monitor / Talkback gain routing
  useEffect(() => {
    if (!monitorGainRef.current || !audioCtxRef.current) return;
    const active = monitorEnabled || talkbackActive;
    monitorGainRef.current.gain.setTargetAtTime(
      active ? (talkbackActive ? 1.15 : 0.85) : 0,
      audioCtxRef.current.currentTime,
      0.015
    );
  }, [monitorEnabled, talkbackActive]);

  // Stop playback helper
  const stopPlayback = useCallback(() => {
    if (playbackSourceRef.current) {
      try {
        playbackSourceRef.current.stop();
      } catch {
        // already stopped
      }
      playbackSourceRef.current.disconnect();
      playbackSourceRef.current = null;
    }
    isPlayingRef.current = false;
    setIsPlaying(false);
    setPlayheadSec(0);
    playbackOffsetSecRef.current = 0;
  }, []);

  // Finalize current recording segment into a RecordedClip and optionally auto-apply AI enhancement
  const finalizeSegment = useCallback(
    async (keepRecordingGroup: boolean) => {
      const ctx = audioCtxRef.current;
      if (!ctx || rawChunksRef.current.length === 0) return null;

      const merged = mergeFloat32Chunks(rawChunksRef.current);
      rawChunksRef.current = [];

      const rawBuffer = ctx.createBuffer(1, merged.length, ctx.sampleRate);
      rawBuffer.copyToChannel(merged, 0);

      const { peaks, peakDb } = computeWaveformPeaks(rawBuffer);
      const segIdx = currentSegmentIndexRef.current;
      const takeNum = String(takeCounterRef.current).padStart(3, '0');
      const clipName =
        seamlessSplitSec > 0 || segIdx > 1
          ? `FieldTake_${takeNum}_Seg${segIdx}`
          : `FieldTake_${takeNum}`;

      const clipId = crypto.randomUUID();
      const newClip: RecordedClip = {
        id: clipId,
        name: clipName,
        groupId: currentGroupIdRef.current,
        segmentIndex: segIdx,
        createdAt: new Date().toISOString(),
        durationSec: rawBuffer.duration,
        sampleRate,
        bitDepth,
        channels: 1,
        rawBuffer,
        enhancedBuffer: null,
        useEnhanced: false,
        waveformPeaks: peaks,
        enhancedWaveformPeaks: null,
        peakDb,
        loopStartRatio: 0,
        loopEndRatio: 1,
        loopEnabled: false,
      };

      // If AI Noise Canceling or AI Clarity is enabled, automatically render enhanced buffer
      const currentDsp = dspSettingsRef.current;
      if (currentDsp.aiNoiseCancel.enabled || currentDsp.aiClarity.enabled) {
        try {
          const { enhancedBuffer, estimatedReductionDb } = await renderAiEnhancedBuffer(
            rawBuffer,
            currentDsp
          );
          const enhPeaks = computeWaveformPeaks(enhancedBuffer);
          newClip.enhancedBuffer = enhancedBuffer;
          newClip.enhancedWaveformPeaks = enhPeaks.peaks;
          newClip.useEnhanced = true;
          newClip.noiseReductionAppliedDb = estimatedReductionDb;
          newClip.clarityAppliedPct = currentDsp.aiClarity.enabled ? currentDsp.aiClarity.amount : 0;
        } catch {
          // Fallback to raw if offline render fails
        }
      }

      setClips((prev) => [newClip, ...prev]);
      setActiveClipId(clipId);

      if (keepRecordingGroup) {
        currentSegmentIndexRef.current += 1;
        segmentStartMsRef.current = Date.now();
        setRecElapsedSec(0);
      } else {
        takeCounterRef.current += 1;
        currentSegmentIndexRef.current = 1;
      }

      return newClip;
    },
    [bitDepth, sampleRate, seamlessSplitSec]
  );

  const startRecording = useCallback(async () => {
    if (isRecordingRef.current) return;
    stopPlayback();
    if (!engineRunning) {
      await connectInputSource(selectedDeviceId);
    }
    rawChunksRef.current = [];
    currentGroupIdRef.current = crypto.randomUUID();
    currentSegmentIndexRef.current = 1;
    segmentStartMsRef.current = Date.now();
    lastSignalAboveStopRef.current = Date.now();
    isRecordingRef.current = true;
    setIsRecording(true);
    setRecElapsedSec(0);
  }, [connectInputSource, engineRunning, selectedDeviceId, stopPlayback]);

  const stopRecording = useCallback(async () => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    setIsRecording(false);
    await finalizeSegment(false);
    setRecElapsedSec(0);
  }, [finalizeSegment]);

  const triggerManualSplit = useCallback(async () => {
    if (!isRecordingRef.current) return;
    await finalizeSegment(true);
    showToast(
      language === 'nl'
        ? `Naadloos gesplitst naar Segment #${currentSegmentIndexRef.current}`
        : `Seamlessly split to Segment #${currentSegmentIndexRef.current}`
    );
  }, [finalizeSegment, language, showToast]);

  // Seamless auto-split timer across files
  useEffect(() => {
    if (!isRecording || seamlessSplitSec <= 0) return;
    const id = window.setInterval(() => {
      const elapsed = (Date.now() - segmentStartMsRef.current) / 1000;
      if (elapsed >= seamlessSplitSec && isRecordingRef.current) {
        finalizeSegment(true);
      }
    }, 350);
    return () => window.clearInterval(id);
  }, [isRecording, seamlessSplitSec, finalizeSegment]);

  // Auto-Start / Stop Signal Monitor Loop
  useEffect(() => {
    if (!autoRecord.armed || !engineRunning || autoRecord.isLearning) return;

    if (!isRecording && liveRmsDb >= autoRecord.startThresholdDb) {
      startRecording();
      showToast(
        language === 'nl'
          ? `Auto-Start geactiveerd (${liveRmsDb.toFixed(1)} dBFS)`
          : `Auto-Start triggered (${liveRmsDb.toFixed(1)} dBFS)`
      );
    } else if (isRecording) {
      if (liveRmsDb >= autoRecord.stopThresholdDb) {
        lastSignalAboveStopRef.current = Date.now();
      } else {
        const silentFor = (Date.now() - lastSignalAboveStopRef.current) / 1000;
        if (silentFor >= autoRecord.holdSeconds) {
          stopRecording();
          showToast(
            language === 'nl'
              ? 'Auto-Stop na stilteperiode'
              : 'Auto-Stop after hold silence'
          );
        }
      }
    }
  }, [
    autoRecord.armed,
    autoRecord.holdSeconds,
    autoRecord.isLearning,
    autoRecord.startThresholdDb,
    autoRecord.stopThresholdDb,
    engineRunning,
    isRecording,
    language,
    liveRmsDb,
    showToast,
    startRecording,
    stopRecording,
  ]);

  // Threshold Auto-Email Alert Trigger
  const fireThresholdAlert = useCallback(
    async (peakDbVal: number, clipLabel: string) => {
      const cfg = alertConfigRef.current;
      if (!cfg.email) return;
      try {
        const res = await fetch('/api/alerts/trigger', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipient: cfg.email,
            peakDb: peakDbVal,
            thresholdDb: cfg.thresholdDb,
            clipName: clipLabel,
          }),
        });
        const data = await res.json();
        if (res.ok && data.alert) {
          setAlertLogs((prev) => [{ ...data.alert, mailtoUrl: data.mailtoUrl }, ...prev].slice(0, 20));
          showToast(
            language === 'nl'
              ? `Drempelmelding (${peakDbVal.toFixed(1)} dBFS) gelogd voor ${cfg.email}`
              : `Threshold alert (${peakDbVal.toFixed(1)} dBFS) logged for ${cfg.email}`
          );
        }
      } catch {
        // ignore transient network failure
      }
    },
    [language, showToast]
  );

  useEffect(() => {
    if (!alertConfig.enabled || !engineRunning) return;
    if (livePeakDb >= alertConfig.thresholdDb) {
      const now = Date.now();
      if (now - lastAlertSentRef.current >= alertConfig.cooldownSec * 1000) {
        lastAlertSentRef.current = now;
        fireThresholdAlert(livePeakDb, isRecording ? 'Live Opname' : 'Live Monitor');
      }
    }
  }, [alertConfig, engineRunning, fireThresholdAlert, isRecording, livePeakDb]);

  // Learn Noise Floor from signal (2 seconds)
  const handleLearnSignal = async () => {
    if (!engineRunning) {
      await connectInputSource(selectedDeviceId);
    }
    learningSamplesRef.current = [];
    setAutoRecord((prev) => ({ ...prev, isLearning: true }));

    window.setTimeout(() => {
      const samples = learningSamplesRef.current;
      const avgFloor =
        samples.length > 0
          ? samples.reduce((a, b) => a + b, 0) / samples.length
          : -52;
      const clampedFloor = Math.max(-72, Math.min(-24, Number(avgFloor.toFixed(1))));
      setAutoRecord((prev) => ({
        ...prev,
        isLearning: false,
        noiseFloorDb: clampedFloor,
        startThresholdDb: Math.min(-6, Number((clampedFloor + 8).toFixed(1))),
        stopThresholdDb: Math.min(-10, Number((clampedFloor + 3).toFixed(1))),
      }));
      showToast(
        language === 'nl'
          ? `Ruisvloer geleerd: ${clampedFloor} dBFS`
          : `Noise floor learned: ${clampedFloor} dBFS`
      );
    }, 2000);
  };

  // Playback Engine with Real-Time Playhead & A-B Loop
  const startPlaybackFrom = useCallback(
    async (clip: RecordedClip, startSec: number, bypassOverride?: boolean) => {
      const ctx = await ensureAudioEngine();
      if (playbackSourceRef.current) {
        try {
          playbackSourceRef.current.stop();
        } catch {
          // ignore
        }
        playbackSourceRef.current.disconnect();
      }

      const effectiveBypass = bypassOverride ?? abBypass;
      const buffer =
        clip.useEnhanced && !effectiveBypass && clip.enhancedBuffer
          ? clip.enhancedBuffer
          : clip.rawBuffer;

      const src = ctx.createBufferSource();
      src.buffer = buffer;

      // Connect to destination and tap postAnalyser so FFT animates during playback
      const chain = dspChainRef.current;
      src.connect(ctx.destination);
      if (chain) {
        src.connect(chain.postAnalyser);
      }

      if (clip.loopEnabled) {
        src.loop = true;
        src.loopStart = clip.loopStartRatio * buffer.duration;
        src.loopEnd = Math.max(
          src.loopStart + 0.1,
          clip.loopEndRatio * buffer.duration
        );
      }

      const clampedStart = Math.max(0, Math.min(buffer.duration - 0.01, startSec));
      playbackOffsetSecRef.current = clampedStart;
      playbackStartCtxTimeRef.current = ctx.currentTime;

      src.onended = () => {
        if (playbackSourceRef.current === src && !src.loop) {
          isPlayingRef.current = false;
          setIsPlaying(false);
          setPlayheadSec(0);
          playbackOffsetSecRef.current = 0;
        }
      };

      src.start(0, clampedStart);
      playbackSourceRef.current = src;
      isPlayingRef.current = true;
      setIsPlaying(true);
    },
    [abBypass, ensureAudioEngine]
  );

  // Real-time Playhead movement animation loop
  useEffect(() => {
    if (!isPlaying || !activeClip) return;
    let rafId = 0;
    const tick = () => {
      const ctx = audioCtxRef.current;
      if (!ctx || !isPlayingRef.current) return;
      const elapsed = ctx.currentTime - playbackStartCtxTimeRef.current;
      let pos = playbackOffsetSecRef.current + elapsed;

      if (activeClip.loopEnabled) {
        const lStart = activeClip.loopStartRatio * activeClip.durationSec;
        const lEnd = Math.max(lStart + 0.1, activeClip.loopEndRatio * activeClip.durationSec);
        const loopLen = lEnd - lStart;
        if (pos >= lEnd && loopLen > 0) {
          pos = lStart + ((pos - lStart) % loopLen);
        }
      } else if (pos >= activeClip.durationSec) {
        pos = activeClip.durationSec;
      }

      setPlayheadSec(pos);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, activeClip]);

  const handlePlayPause = async () => {
    if (!activeClip || isRecording) return;
    if (isPlaying) {
      if (playbackSourceRef.current) {
        try {
          playbackSourceRef.current.stop();
        } catch {
          // ignore
        }
        playbackSourceRef.current.disconnect();
        playbackSourceRef.current = null;
      }
      isPlayingRef.current = false;
      setIsPlaying(false);
      playbackOffsetSecRef.current = playheadSec;
    } else {
      await startPlaybackFrom(activeClip, playheadSec);
    }
  };

  const handleSeek = async (sec: number) => {
    if (!activeClip) return;
    setPlayheadSec(sec);
    playbackOffsetSecRef.current = sec;
    if (isPlaying) {
      await startPlaybackFrom(activeClip, sec);
    }
  };

  const handleToggleAbBypass = async () => {
    const nextBypass = !abBypass;
    setAbBypass(nextBypass);
    if (isPlaying && activeClip) {
      await startPlaybackFrom(activeClip, playheadSec, nextBypass);
    }
  };

  // Apply AI Noise Cancellation + Clarity to an existing clip
  const handleApplyAiEnhance = async (clipId: string) => {
    const clip = clips.find((c) => c.id === clipId);
    if (!clip) return;
    setEnhancingClipId(clipId);
    try {
      const { enhancedBuffer, estimatedReductionDb } = await renderAiEnhancedBuffer(
        clip.rawBuffer,
        dspSettings
      );
      const enhPeaks = computeWaveformPeaks(enhancedBuffer);
      setClips((prev) =>
        prev.map((c) =>
          c.id === clipId
            ? {
                ...c,
                enhancedBuffer,
                enhancedWaveformPeaks: enhPeaks.peaks,
                useEnhanced: true,
                noiseReductionAppliedDb: estimatedReductionDb,
                clarityAppliedPct: dspSettings.aiClarity.enabled ? dspSettings.aiClarity.amount : 0,
              }
            : c
        )
      );
      setAbBypass(false);
      showToast(
        language === 'nl'
          ? `A.I. Ruisreductie (-${estimatedReductionDb} dB) & Helderheid toegepast`
          : `A.I. Noise Reduction (-${estimatedReductionDb} dB) & Clarity applied`
      );
    } finally {
      setEnhancingClipId(null);
    }
  };

  // Call Gemini AI Acoustic Optimizer (/api/ai/acoustic-optimize)
  const handleAiAcousticOptimize = async () => {
    setIsAiOptimizing(true);
    setAiOptimizeNote(null);
    try {
      // Measure real spectral distribution if postAnalyser is available
      let lowEnergy = 0.35;
      let midEnergy = 0.45;
      let highEnergy = 0.2;
      if (dspChainRef.current?.preAnalyser && engineRunning) {
        const bins = new Uint8Array(dspChainRef.current.preAnalyser.frequencyBinCount);
        dspChainRef.current.preAnalyser.getByteFrequencyData(bins);
        const lowSum = bins.slice(1, 20).reduce((a, b) => a + b, 0);
        const midSum = bins.slice(20, 260).reduce((a, b) => a + b, 0);
        const highSum = bins.slice(260, 1024).reduce((a, b) => a + b, 0);
        const total = Math.max(1, lowSum + midSum + highSum);
        lowEnergy = lowSum / total;
        midEnergy = midSum / total;
        highEnergy = highSum / total;
      }

      const res = await fetch('/api/ai/acoustic-optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          noiseFloorDb: autoRecord.noiseFloorDb,
          peakDb: activeClip ? activeClip.peakDb : livePeakDb > -90 ? livePeakDb : -8,
          lowEnergyRatio: lowEnergy,
          midEnergyRatio: midEnergy,
          highEnergyRatio: highEnergy,
          language,
        }),
      });
      const rec = await res.json();
      if (!res.ok) throw new Error(rec.error || 'AI optimize failed');

      setDspSettings((prev) => ({
        ...prev,
        lowCutHz: ([0, 40, 80, 120, 180, 240].includes(rec.lowCutHz)
          ? rec.lowCutHz
          : 80) as LowCutOption,
        aiNoiseCancel: {
          ...prev.aiNoiseCancel,
          enabled: true,
          mode: (['light', 'studio', 'aggressive'].includes(rec.noiseCancelMode)
            ? rec.noiseCancelMode
            : 'auto') as NoiseCancelMode,
          thresholdOffsetDb: Math.max(4, Math.min(18, Number(rec.noiseGateOffsetDb) || 8)),
        },
        aiClarity: {
          enabled: true,
          amount: Math.max(0, Math.min(100, Number(rec.clarityAmount) || 70)),
          presenceBoostDb: Math.max(0, Math.min(10, Number(rec.presenceBoostDb) || 3.5)),
          deMudCutDb: Math.max(-8, Math.min(0, Number(rec.deMudCutDb) || -3)),
          airBoostDb: Math.max(0, Math.min(8, Number(rec.airBoostDb) || 2.5)),
        },
        eqBands: prev.eqBands.map((b, i) => {
          const gains = [
            rec.eqLowGainDb,
            rec.eqLowMidGainDb,
            rec.eqHighMidGainDb,
            rec.eqHighGainDb,
          ];
          const g = Number(gains[i]);
          return Number.isFinite(g) ? { ...b, gainDb: Math.max(-12, Math.min(12, g)) } : b;
        }),
      }));

      setAiOptimizeNote(rec.rationale || null);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'AI Optimization failed');
    } finally {
      setIsAiOptimizing(false);
    }
  };

  // Import an uploaded audio file into the studio library
  const handleImportUploadedFile = async (file: File) => {
    const ctx = await ensureAudioEngine();
    const arr = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arr.slice(0));
    const { peaks, peakDb } = computeWaveformPeaks(decoded);
    const clipId = crypto.randomUUID();
    const imported: RecordedClip = {
      id: clipId,
      name: file.name.replace(/\.[^.]+$/, ''),
      groupId: crypto.randomUUID(),
      segmentIndex: 1,
      createdAt: new Date().toISOString(),
      durationSec: decoded.duration,
      sampleRate,
      bitDepth,
      channels: decoded.numberOfChannels,
      rawBuffer: decoded,
      enhancedBuffer: null,
      useEnhanced: false,
      waveformPeaks: peaks,
      enhancedWaveformPeaks: null,
      peakDb,
      loopStartRatio: 0,
      loopEndRatio: 1,
      loopEnabled: false,
    };
    setClips((prev) => [imported, ...prev]);
    setActiveClipId(clipId);
  };

  // Volume Keys Control Recording (+ / - / AudioVolumeUp / AudioVolumeDown)
  useEffect(() => {
    if (!volumeKeysEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'AudioVolumeUp' || e.key === '+' || e.key === '=') {
        e.preventDefault();
        if (!isRecordingRef.current) {
          startRecording();
        } else {
          triggerManualSplit();
        }
      } else if (e.key === 'AudioVolumeDown' || e.key === '-') {
        e.preventDefault();
        if (isRecordingRef.current) {
          stopRecording();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [volumeKeysEnabled, startRecording, stopRecording, triggerManualSplit]);

  // Tasker command executor & background poll
  const executeTaskerAction = useCallback(
    async (action: string) => {
      if (action === 'START_REC') await startRecording();
      else if (action === 'STOP_REC') await stopRecording();
      else if (action === 'SPLIT_FILE') await triggerManualSplit();
      else if (action === 'TOGGLE_AI_NC') {
        setDspSettings((p) => ({
          ...p,
          aiNoiseCancel: { ...p.aiNoiseCancel, enabled: !p.aiNoiseCancel.enabled },
        }));
      } else if (action === 'TOGGLE_CLARITY') {
        setDspSettings((p) => ({
          ...p,
          aiClarity: { ...p.aiClarity, enabled: !p.aiClarity.enabled },
        }));
      }
      showToast(`Tasker: ${action}`);
    },
    [showToast, startRecording, stopRecording, triggerManualSplit]
  );

  useEffect(() => {
    const id = window.setInterval(async () => {
      try {
        const res = await fetch('/api/tasker/poll');
        if (!res.ok) return;
        const data = (await res.json()) as { commands?: { action: string }[] };
        if (data.commands && data.commands.length > 0) {
          for (const cmd of data.commands) {
            await executeTaskerAction(cmd.action);
          }
        }
      } catch {
        // ignore
      }
    }, 2500);
    return () => window.clearInterval(id);
  }, [executeTaskerAction]);

  const handleSaveTranscript = (clipId: string, transcript: TranscriptData) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, transcript } : c)));
  };

  // Cleanup AudioContext on unmount
  useEffect(() => {
    return () => {
      if (demoSourceRef.current) demoSourceRef.current.stop();
      if (micStreamRef.current) micStreamRef.current.getTracks().forEach((tr) => tr.stop());
      if (audioCtxRef.current) audioCtxRef.current.close().catch(() => {});
    };
  }, []);

  const meterPercent = (db: number) => Math.max(0, Math.min(100, ((db + 64) / 64) * 100));

  return (
    <div className="min-h-screen bg-[#07090E] text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 zones, gap-8, single line */}
      <header className="border-b border-slate-800/90 bg-[#0A0D14] px-6 h-14 flex items-center justify-between gap-8 shrink-0">
        <a
          href="#top"
          className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
        >
          {t.brand}
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navStudio}
          </button>
          <button
            type="button"
            onClick={() => dspSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navDsp}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('transcript');
              bottomTabsRef.current?.scrollIntoView({ behavior: 'smooth' });
            }}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navTranscript}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('automation');
              bottomTabsRef.current?.scrollIntoView({ behavior: 'smooth' });
            }}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            {t.navAutomation}
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => (isRecording ? stopRecording() : startRecording())}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
              isRecording
                ? 'bg-slate-200 text-slate-950 hover:bg-white'
                : 'bg-rose-600 text-white hover:bg-rose-500'
            }`}
          >
            {isRecording ? <Square className="w-3.5 h-3.5 fill-current" /> : <Disc className="w-3.5 h-3.5" />}
            <span>{isRecording ? t.stopRec : t.startRec}</span>
          </button>
        </div>
      </header>

      {/* Workspace Hardware & Format Toolbar */}
      <div className="border-b border-slate-800/80 bg-[#0B0F18] px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Input Source / USB Audio Interface */}
          <div className="flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <select
              value={selectedDeviceId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedDeviceId(nextId);
                connectInputSource(nextId);
              }}
              aria-label={t.inputSource}
              className="bg-[#080B12] border border-slate-800 rounded px-2.5 py-1 text-xs text-slate-200 max-w-[230px] truncate focus:outline-none focus:border-cyan-500"
            >
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => scanAudioDevices(true)}
              className="px-2 py-1 text-xs rounded border border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white flex items-center gap-1 whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{t.usbRefresh}</span>
            </button>
          </div>

          {/* 192kHz / 24-bit Processing Selectors */}
          <div className="flex items-center gap-1.5">
            <select
              value={sampleRate}
              onChange={(e) => setSampleRate(Number(e.target.value) as SampleRateOption)}
              aria-label={t.sampleRate}
              className="bg-[#080B12] border border-slate-800 rounded px-2 py-1 text-xs font-mono text-cyan-300 focus:outline-none focus:border-cyan-500"
            >
              <option value={44100}>44.1 kHz</option>
              <option value={48000}>48 kHz</option>
              <option value={96000}>96 kHz</option>
              <option value={192000}>192 kHz</option>
            </select>

            <select
              value={bitDepth}
              onChange={(e) => setBitDepth(Number(e.target.value) as BitDepthOption)}
              aria-label={t.bitDepth}
              className="bg-[#080B12] border border-slate-800 rounded px-2 py-1 text-xs font-mono text-amber-300 focus:outline-none focus:border-cyan-500"
            >
              <option value={16}>16-bit</option>
              <option value={24}>24-bit</option>
            </select>
          </div>

          {/* Seamless Recording Across Files */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-400 whitespace-nowrap">{t.seamlessSplit}:</span>
            <select
              value={seamlessSplitSec}
              onChange={(e) => setSeamlessSplitSec(Number(e.target.value))}
              aria-label={t.seamlessSplit}
              className="bg-[#080B12] border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              <option value={0}>{t.splitOff}</option>
              <option value={30}>30s</option>
              <option value={60}>1m</option>
              <option value={300}>5m</option>
              <option value={900}>15m</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Live Input Activation */}
          {!engineRunning && (
            <button
              type="button"
              onClick={() => connectInputSource(selectedDeviceId)}
              className="px-2.5 py-1 text-xs font-medium rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{language === 'nl' ? 'Activeer Audio-engine' : 'Enable Audio Engine'}</span>
            </button>
          )}

          {/* Monitor (~20ms) & Talkback */}
          <button
            type="button"
            onClick={async () => {
              if (!engineRunning) await connectInputSource(selectedDeviceId);
              setMonitorEnabled((v) => !v);
            }}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              monitorEnabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Headphones className="w-3.5 h-3.5" />
            <span>
              {t.monitor} ({measuredLatencyMs}ms)
            </span>
          </button>

          <button
            type="button"
            onMouseDown={async () => {
              if (!engineRunning) await connectInputSource(selectedDeviceId);
              setTalkbackActive(true);
            }}
            onMouseUp={() => setTalkbackActive(false)}
            onMouseLeave={() => setTalkbackActive(false)}
            onClick={() => setTalkbackActive((v) => !v)}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              talkbackActive
                ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                : 'border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>{t.talkback}</span>
          </button>

          {/* Android App / PWA Install */}
          <PWAInstallButton language={language} />

          {/* Language Switch */}
          <div className="flex items-center bg-[#080B12] border border-slate-800 rounded p-0.5">
            {(['nl', 'en'] as const).map((lng) => (
              <button
                key={lng}
                type="button"
                onClick={() => setLanguage(lng)}
                className={`px-2 py-0.5 text-xs font-mono rounded transition-colors ${
                  language === lng ? 'bg-slate-800 text-cyan-300' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {lng.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      <OfflineIndicator language={language} />

      {/* Toast feedback */}
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-40 bg-[#0D111A] border border-cyan-500/40 text-cyan-200 px-4 py-2.5 rounded-lg text-xs font-medium shadow-lg">
          {toastMsg}
        </div>
      )}

      {/* Field Recorder Hardware Device Layout */}
      <main className="flex-1 w-full max-w-[1360px] mx-auto p-3 sm:p-5 flex flex-col gap-4">
        {/* Main Hardware Device Chassis */}
        <div className="device-chassis rounded-xl p-3 sm:p-5 flex flex-col gap-4">
          {/* Preset & Quick Hardware Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-700/60">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 mr-1">
                PRESET
              </span>
              {(['Spraak', 'Veld', 'Concert', 'Studio'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className={`px-3 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                    activePreset === preset
                      ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-200'
                      : 'tactile-btn text-slate-300'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 text-xs font-mono text-slate-400 flex-wrap">
              <span>{sampleRate / 1000} kHz / {bitDepth}-bit</span>
              <span>·</span>
              <span>LC {dspSettings.lowCutHz === 0 ? 'Uit' : `${dspSettings.lowCutHz}Hz`}</span>
              <span>·</span>
              <span className={dspSettings.aiNoiseCancel.enabled ? 'text-cyan-300' : 'text-slate-500'}>
                AI-NC {dspSettings.aiNoiseCancel.enabled ? 'ON' : 'OFF'}
              </span>
              <span>·</span>
              <span className={dspSettings.aiClarity.enabled ? 'text-emerald-300' : 'text-slate-500'}>
                CLARITY {dspSettings.aiClarity.enabled ? `${dspSettings.aiClarity.amount}%` : 'OFF'}
              </span>
            </div>
          </div>

          {/* 1. LEVEL METERS AT TOP (Field Recorder Pegelanzeigen) */}
          <div className="oled-bezel rounded-lg p-3 sm:p-4">
            <HardwareLedMeter
              peakDb={livePeakDb}
              rmsDb={liveRmsDb}
              isActive={engineRunning || isPlaying}
            />
          </div>

          {/* 2. CENTRAL DISPLAY SCREEN (Timecode, Format, Spectrum / Sonogram) */}
          <div className="oled-bezel rounded-lg p-3 sm:p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
              <div className="flex items-baseline gap-4">
                <span
                  className={`text-xs font-mono font-bold tracking-wider px-2 py-0.5 rounded border ${
                    isRecording
                      ? 'bg-rose-500/20 border-rose-500/60 text-rose-300'
                      : isPlaying
                        ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-300'
                        : engineRunning
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  {isRecording
                    ? `REC · SEG #${currentSegmentIndexRef.current}`
                    : isPlaying
                      ? 'PLAY'
                      : engineRunning
                        ? 'LIVE'
                        : 'STBY'}
                </span>

                <div
                  className={`text-3xl sm:text-4xl font-mono font-bold tabular-nums tracking-tight ${
                    isRecording ? 'text-amber-400' : 'text-slate-100'
                  }`}
                >
                  {formatTimecode(isRecording ? recElapsedSec : playheadSec)}
                </div>
              </div>

              {/* OLED Screen Display Mode Switcher */}
              <div className="flex items-center gap-1 bg-[#0B0F17] border border-slate-800 rounded p-0.5">
                {(
                  [
                    { id: 'fft', label: 'Spectrum (FFT)' },
                    { id: 'sonogram', label: 'Sonogram' },
                    { id: 'both', label: 'Dubbel' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setOledMode(mode.id)}
                    className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap ${
                      oledMode === mode.id
                        ? 'bg-slate-800 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {(oledMode === 'fft' || oledMode === 'both') && (
              <FftSpectrumAnalyzer
                preAnalyser={dspChainRef.current?.preAnalyser ?? null}
                postAnalyser={dspChainRef.current?.postAnalyser ?? null}
                sampleRate={48000}
                isActive={engineRunning || isPlaying}
                bypassed={abBypass}
                language={language}
                embedded
              />
            )}

            {(oledMode === 'sonogram' || oledMode === 'both') && (
              <SonogramDisplay
                analyser={dspChainRef.current?.postAnalyser ?? null}
                sampleRate={48000}
                isActive={engineRunning || isPlaying}
                language={language}
              />
            )}
          </div>

          {/* 3. BOTTOM HARDWARE CONTROL BUTTONS: Yellow Standby/Play | Red START | Grey STOP */}
          <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
            {/* Left: Yellow Standby / Play-Pause */}
            <button
              type="button"
              onClick={async () => {
                if (activeClip && !isRecording) {
                  await handlePlayPause();
                } else if (!engineRunning) {
                  await connectInputSource(selectedDeviceId);
                } else {
                  setMonitorEnabled((v) => !v);
                }
              }}
              className="h-14 px-2 sm:px-4 rounded-lg font-bold text-xs sm:text-sm bg-amber-400 hover:bg-amber-300 text-slate-950 border border-amber-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] transition-colors flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              ) : activeClip && !isRecording ? (
                <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current shrink-0" />
              ) : (
                <Pause className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              )}
              <span className="truncate">
                {isPlaying ? (
                  language === 'nl' ? 'Pauze' : 'Pause'
                ) : activeClip && !isRecording ? (
                  <>
                    <span className="sm:hidden">{language === 'nl' ? 'Play' : 'Play'}</span>
                    <span className="hidden sm:inline">{language === 'nl' ? 'Start Afspelen' : 'Start Play'}</span>
                  </>
                ) : (
                  <>
                    <span className="sm:hidden">Standby</span>
                    <span className="hidden sm:inline">Standby / Monitor</span>
                  </>
                )}
              </span>
            </button>

            {/* Middle: Red START Recording */}
            <button
              type="button"
              disabled={isRecording}
              aria-pressed={isRecording}
              onClick={() => startRecording()}
              className={`h-14 px-2 sm:px-4 rounded-lg font-bold text-xs sm:text-base tracking-wide border transition-colors flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 ${
                isRecording
                  ? 'bg-rose-700/85 text-rose-100 border-rose-300/80 ring-2 ring-rose-500/40 cursor-default'
                  : 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]'
              }`}
            >
              {isRecording ? (
                <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse shrink-0" />
              ) : (
                <Disc className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              )}
              <span className="truncate">
                {isRecording ? (
                  <>
                    <span className="sm:hidden">{language === 'nl' ? 'Loopt' : 'REC'}</span>
                    <span className="hidden sm:inline">{language === 'nl' ? 'Opname Loopt' : 'Recording'}</span>
                  </>
                ) : (
                  <>
                    <span className="sm:hidden">Start</span>
                    <span className="hidden sm:inline">{t.startRec}</span>
                  </>
                )}
              </span>
            </button>

            {/* Right: High-Contrast STOP */}
            {(() => {
              const canStop = isRecording || isPlaying || monitorEnabled || talkbackActive;
              return (
                <button
                  type="button"
                  disabled={!canStop}
                  onClick={() => {
                    if (isRecording) stopRecording();
                    else if (isPlaying) stopPlayback();
                    else {
                      setMonitorEnabled(false);
                      setTalkbackActive(false);
                    }
                  }}
                  className={`h-14 px-2 sm:px-4 rounded-lg font-bold text-xs sm:text-base tracking-wide border transition-colors flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                    canStop
                      ? 'bg-slate-200 hover:bg-white text-slate-950 border-white shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]'
                      : 'bg-slate-800 text-slate-400 border-slate-600/70 opacity-60 cursor-not-allowed'
                  }`}
                >
                  <Square className="w-4 h-4 sm:w-5 sm:h-5 fill-current shrink-0" />
                  <span className="truncate">
                    {isRecording ? (
                      <>
                        <span className="sm:hidden">Stop</span>
                        <span className="hidden sm:inline">{t.stopRec}</span>
                      </>
                    ) : isPlaying ? (
                      <>
                        <span className="sm:hidden">Stop</span>
                        <span className="hidden sm:inline">{language === 'nl' ? 'Stop Afspelen' : 'Stop Play'}</span>
                      </>
                    ) : (
                      'Stop'
                    )}
                  </span>
                </button>
              );
            })()}
          </div>

          {/* Interactive Waveform, Real-Time Playhead & Tactile Hardware Transport */}
          <WaveformTransport
            activeClip={activeClip}
            isRecording={isRecording}
            liveWaveHistory={liveWaveHistory}
            isPlaying={isPlaying}
            playheadSec={playheadSec}
            abBypass={abBypass}
            onToggleAbBypass={handleToggleAbBypass}
            onPlayPause={handlePlayPause}
            onStopPlayback={stopPlayback}
            onSeek={handleSeek}
            onToggleLoop={() => {
              if (!activeClip) return;
              setClips((prev) =>
                prev.map((c) => (c.id === activeClip.id ? { ...c, loopEnabled: !c.loopEnabled } : c))
              );
            }}
            onSetLoopMarker={(which) => {
              if (!activeClip || activeClip.durationSec <= 0) return;
              const ratio = Math.min(1, Math.max(0, playheadSec / activeClip.durationSec));
              setClips((prev) =>
                prev.map((c) => {
                  if (c.id !== activeClip.id) return c;
                  if (which === 'A') {
                    return {
                      ...c,
                      loopEnabled: true,
                      loopStartRatio: Math.min(ratio, c.loopEndRatio - 0.02),
                    };
                  }
                  return {
                    ...c,
                    loopEnabled: true,
                    loopEndRatio: Math.max(ratio, c.loopStartRatio + 0.02),
                  };
                })
              );
            }}
            onResetLoop={() => {
              if (!activeClip) return;
              setClips((prev) =>
                prev.map((c) =>
                  c.id === activeClip.id
                    ? { ...c, loopStartRatio: 0, loopEndRatio: 1, loopEnabled: false }
                    : c
                )
              );
            }}
            onManualSplit={triggerManualSplit}
            onApplyAiEnhance={() => activeClip && handleApplyAiEnhance(activeClip.id)}
            isEnhancing={Boolean(activeClip && enhancingClipId === activeClip.id)}
            language={language}
          />

          {/* Hardware Parameter Rack: Two Balanced Modules */}
          <div ref={dspSectionRef} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left Rack Module: AI Noise Canceling, AI Clarity & Auto-Start/Stop */}
            <div className="device-module rounded-lg p-4 flex flex-col gap-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">{t.aiNoiseTitle}</h2>
                  <p className="text-xs text-slate-400 mt-0.5">{t.aiNoiseDesc}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDspSettings((p) => ({
                      ...p,
                      aiNoiseCancel: { ...p.aiNoiseCancel, enabled: !p.aiNoiseCancel.enabled },
                    }))
                  }
                  className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors shrink-0 ${
                    dspSettings.aiNoiseCancel.enabled
                      ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                      : 'border-slate-700 text-slate-400'
                  }`}
                >
                  {dspSettings.aiNoiseCancel.enabled ? 'AAN' : 'UIT'}
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1 bg-[#0B0F17] border border-slate-800 rounded p-1">
                {(['auto', 'light', 'studio', 'aggressive'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() =>
                      setDspSettings((p) => ({
                        ...p,
                        aiNoiseCancel: { ...p.aiNoiseCancel, mode: m },
                      }))
                    }
                    className={`py-1 text-[11px] font-medium rounded capitalize transition-colors ${
                      dspSettings.aiNoiseCancel.mode === m
                        ? 'bg-slate-800 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-400">
                    {language === 'nl' ? 'Ruisonderdrukking sterkte' : 'Suppression Strength'}
                  </span>
                  <span className="font-mono text-cyan-300">
                    {dspSettings.aiNoiseCancel.reductionStrength}% · -{liveNoiseReductionDb} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={dspSettings.aiNoiseCancel.reductionStrength}
                  onChange={(e) =>
                    setDspSettings((p) => ({
                      ...p,
                      aiNoiseCancel: { ...p.aiNoiseCancel, reductionStrength: Number(e.target.value) },
                    }))
                  }
                  className="studio-slider w-full"
                />
              </div>

              {/* AI Clarity (Geluid Helderder) */}
              <div className="border-t border-slate-800 pt-3 flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100">{t.aiClarityTitle}</h2>
                    <p className="text-xs text-slate-400 mt-0.5">{t.aiClarityDesc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDspSettings((p) => ({
                        ...p,
                        aiClarity: { ...p.aiClarity, enabled: !p.aiClarity.enabled },
                      }))
                    }
                    className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors shrink-0 ${
                      dspSettings.aiClarity.enabled
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                        : 'border-slate-700 text-slate-400'
                    }`}
                  >
                    {dspSettings.aiClarity.enabled ? 'AAN' : 'UIT'}
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400">
                      {language === 'nl' ? 'Helderheid & Spraakverstaanbaarheid' : 'Clarity & Presence'}
                    </span>
                    <span className="font-mono text-emerald-300">{dspSettings.aiClarity.amount}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={dspSettings.aiClarity.amount}
                    onChange={(e) =>
                      setDspSettings((p) => ({
                        ...p,
                        aiClarity: { ...p.aiClarity, amount: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                  <div className="bg-[#0B0F17] border border-slate-800 rounded p-2">
                    <div className="text-slate-500">De-Mud</div>
                    <div className="text-slate-200 mt-0.5">{dspSettings.aiClarity.deMudCutDb} dB</div>
                  </div>
                  <div className="bg-[#0B0F17] border border-slate-800 rounded p-2">
                    <div className="text-slate-500">Presence</div>
                    <div className="text-cyan-300 mt-0.5">+{dspSettings.aiClarity.presenceBoostDb} dB</div>
                  </div>
                  <div className="bg-[#0B0F17] border border-slate-800 rounded p-2">
                    <div className="text-slate-500">Air 11kHz</div>
                    <div className="text-emerald-300 mt-0.5">+{dspSettings.aiClarity.airBoostDb} dB</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleAiAcousticOptimize}
                  disabled={isAiOptimizing}
                  className="w-full py-2 px-3 text-xs font-semibold rounded border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isAiOptimizing ? t.aiOptimizing : t.aiOptimizeBtn}</span>
                </button>

                {aiOptimizeNote && (
                  <p className="text-xs text-slate-300 bg-[#0B0F17] border border-slate-800 rounded p-2.5 leading-relaxed">
                    {aiOptimizeNote}
                  </p>
                )}
              </div>

              {/* Learn Auto-Start / Stop */}
              <div className="border-t border-slate-800 pt-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-100">{t.autoStartTitle}</h2>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!engineRunning) await connectInputSource(selectedDeviceId);
                      setAutoRecord((p) => ({ ...p, armed: !p.armed }));
                    }}
                    className={`px-2.5 py-1 text-xs font-semibold rounded border transition-colors ${
                      autoRecord.armed
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                        : 'border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {autoRecord.armed ? 'ARMED' : 'UIT'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-mono text-slate-400">
                    Ruisvloer: <span className="text-slate-200">{autoRecord.noiseFloorDb} dBFS</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleLearnSignal}
                    disabled={autoRecord.isLearning}
                    className="tactile-btn px-2.5 py-1 text-xs font-medium rounded text-slate-200 disabled:opacity-50"
                  >
                    {autoRecord.isLearning ? t.learning : t.learnSignal}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-400">{t.startThresh}</span>
                      <span className="font-mono text-amber-300">{autoRecord.startThresholdDb} dB</span>
                    </div>
                    <input
                      type="range"
                      min={-65}
                      max={-6}
                      step={1}
                      value={autoRecord.startThresholdDb}
                      onChange={(e) =>
                        setAutoRecord((p) => ({ ...p, startThresholdDb: Number(e.target.value) }))
                      }
                      className="studio-slider studio-slider-amber w-full"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-400">{t.stopThresh}</span>
                      <span className="font-mono text-slate-300">{autoRecord.stopThresholdDb} dB</span>
                    </div>
                    <input
                      type="range"
                      min={-70}
                      max={-10}
                      step={1}
                      value={autoRecord.stopThresholdDb}
                      onChange={(e) =>
                        setAutoRecord((p) => ({ ...p, stopThresholdDb: Number(e.target.value) }))
                      }
                      className="studio-slider w-full"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Right Rack Module: Parametric Recording EQ & Low-Cut */}
            <div className="device-module rounded-lg p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-cyan-400" />
                  <h2 className="text-sm font-semibold text-slate-100">{t.eqTitle}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setDspSettings((p) => ({ ...p, eqEnabled: !p.eqEnabled }))}
                  className={`px-2 py-0.5 text-xs font-mono rounded border ${
                    dspSettings.eqEnabled
                      ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                      : 'border-slate-700 text-slate-500'
                  }`}
                >
                  {dspSettings.eqEnabled ? 'EQ ON' : 'BYPASS'}
                </button>
              </div>

              <ParametricEqCurve settings={dspSettings} sampleRate={48000} />

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="flex flex-col gap-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-400 flex items-center gap-1">
                      <Volume2 className="w-3 h-3" /> Input Gain
                    </span>
                    <span className="font-mono text-slate-200">
                      {dspSettings.inputGainDb > 0 ? `+${dspSettings.inputGainDb}` : dspSettings.inputGainDb} dB
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={24}
                    step={0.5}
                    value={dspSettings.inputGainDb}
                    onChange={(e) =>
                      setDspSettings((p) => ({ ...p, inputGainDb: Number(e.target.value) }))
                    }
                    className="studio-slider w-full mt-1"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-slate-400">{t.lowCut}</span>
                  <select
                    value={dspSettings.lowCutHz}
                    onChange={(e) =>
                      setDspSettings((p) => ({ ...p, lowCutHz: Number(e.target.value) as LowCutOption }))
                    }
                    className="bg-[#0B0F17] border border-slate-800 rounded px-2 py-1 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
                  >
                    <option value={0}>Uit (Flat)</option>
                    <option value={40}>40 Hz</option>
                    <option value={80}>80 Hz</option>
                    <option value={120}>120 Hz</option>
                    <option value={180}>180 Hz</option>
                    <option value={240}>240 Hz</option>
                  </select>
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-800/80">
                {dspSettings.eqBands.map((band) => (
                  <div key={band.id} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">{band.label}</span>
                      <span className="font-mono text-slate-400">
                        {band.freq >= 1000 ? `${(band.freq / 1000).toFixed(1)}k` : `${band.freq}Hz`} · Q {band.q.toFixed(1)} ·{' '}
                        <span className={band.gainDb >= 0 ? 'text-cyan-300' : 'text-amber-300'}>
                          {band.gainDb > 0 ? `+${band.gainDb}` : band.gainDb} dB
                        </span>
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={band.gainDb}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDspSettings((p) => ({
                          ...p,
                          eqBands: p.eqBands.map((b) => (b.id === band.id ? { ...b, gainDb: val } : b)),
                        }));
                      }}
                      className="studio-slider w-full"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Bottom Media, MP3 Export, Speech-to-Text & Automation Deck */}
          <section
            ref={bottomTabsRef}
            className="device-module rounded-lg p-4 flex flex-col gap-4"
          >
            <div className="flex flex-wrap items-center gap-1 border-b border-slate-800 pb-3">
              {(
                [
                  { id: 'library', label: `${t.libraryTab} (${clips.length})` },
                  { id: 'transcript', label: t.transcriptTab },
                  { id: 'automation', label: t.automationTab },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    activeTab === tab.id
                      ? 'bg-slate-800 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeTab === 'library' && (
              <RecordingsLibrary
                clips={clips}
                activeClipId={activeClipId}
                exportSampleRate={sampleRate}
                exportBitDepth={bitDepth}
                onSelectClip={(id) => {
                  stopPlayback();
                  setActiveClipId(id);
                }}
                onDeleteClip={(id) => {
                  if (activeClipId === id) stopPlayback();
                  setClips((prev) => prev.filter((c) => c.id !== id));
                  if (activeClipId === id) setActiveClipId(null);
                }}
                onApplyAiEnhance={handleApplyAiEnhance}
                onTranscribeClip={(id) => {
                  setActiveClipId(id);
                  setActiveTab('transcript');
                }}
                enhancingId={enhancingClipId}
                language={language}
              />
            )}

            {activeTab === 'transcript' && (
              <TranscriptionPanel
                activeClip={activeClip}
                onSaveTranscript={handleSaveTranscript}
                onSeekToSec={handleSeek}
                onImportUploadedFile={handleImportUploadedFile}
                language={language}
              />
            )}

            {activeTab === 'automation' && (
              <AutomationPanel
                alertConfig={alertConfig}
                onUpdateAlertConfig={setAlertConfig}
                alertLogs={alertLogs}
                onTestAlert={() => fireThresholdAlert(-2.4, 'Test Signal')}
                volumeKeysEnabled={volumeKeysEnabled}
                onToggleVolumeKeys={() => setVolumeKeysEnabled((v) => !v)}
                onTriggerTaskerAction={executeTaskerAction}
                language={language}
              />
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
