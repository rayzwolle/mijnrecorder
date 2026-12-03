import React, { useEffect, useRef } from 'react';
import { Pause, Play, Repeat, Scissors, Sparkles, Square } from 'lucide-react';
import type { Language, RecordedClip } from '../types';
import { getCopy } from '../i18n';

interface WaveformTransportProps {
  activeClip: RecordedClip | null;
  isRecording: boolean;
  liveWaveHistory: number[];
  isPlaying: boolean;
  playheadSec: number;
  abBypass: boolean;
  onToggleAbBypass: () => void;
  onPlayPause: () => void;
  onStopPlayback: () => void;
  onSeek: (sec: number) => void;
  onToggleLoop: () => void;
  onSetLoopMarker: (which: 'A' | 'B') => void;
  onResetLoop: () => void;
  onManualSplit: () => void;
  onApplyAiEnhance: () => void;
  isEnhancing: boolean;
  language: Language;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
}

export const WaveformTransport: React.FC<WaveformTransportProps> = ({
  activeClip,
  isRecording,
  liveWaveHistory,
  isPlaying,
  playheadSec,
  abBypass,
  onToggleAbBypass,
  onPlayPause,
  onStopPlayback,
  onSeek,
  onToggleLoop,
  onSetLoopMarker,
  onResetLoop,
  onManualSplit,
  onApplyAiEnhance,
  isEnhancing,
  language,
}) => {
  const t = getCopy(language);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(300, Math.floor(rect.width * dpr));
    const h = Math.max(88, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.fillStyle = '#080B12';
    ctx.fillRect(0, 0, w, h);

    // Center axis
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    if (isRecording) {
      // Live scrolling waveform
      const bars = liveWaveHistory;
      const barCount = Math.max(120, bars.length);
      const barW = w / barCount;
      ctx.fillStyle = '#F59E0B';
      for (let i = 0; i < bars.length; i++) {
        const amp = Math.min(1, Math.max(0.02, bars[i]));
        const barH = Math.max(2 * dpr, amp * (h * 0.84));
        const x = i * barW;
        const y = (h - barH) / 2;
        ctx.fillRect(x, y, Math.max(1.5 * dpr, barW * 0.72), barH);
      }
      return;
    }

    if (!activeClip) {
      ctx.fillStyle = '#475569';
      ctx.font = `${12 * dpr}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(t.noClips, w / 2, h / 2 - 14 * dpr);
      return;
    }

    const useEnhancedPeaks =
      activeClip.useEnhanced &&
      !abBypass &&
      activeClip.enhancedWaveformPeaks !== null;
    const peaks = useEnhancedPeaks
      ? activeClip.enhancedWaveformPeaks!
      : activeClip.waveformPeaks;

    // Loop region shading
    if (activeClip.loopEnabled) {
      const lx1 = activeClip.loopStartRatio * w;
      const lx2 = activeClip.loopEndRatio * w;
      ctx.fillStyle = 'rgba(245, 158, 11, 0.10)';
      ctx.fillRect(lx1, 0, Math.max(2, lx2 - lx1), h);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath();
      ctx.moveTo(lx1, 0);
      ctx.lineTo(lx1, h);
      ctx.moveTo(lx2, 0);
      ctx.lineTo(lx2, h);
      ctx.stroke();
    }

    const progressRatio =
      activeClip.durationSec > 0 ? Math.min(1, Math.max(0, playheadSec / activeClip.durationSec)) : 0;

    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const amp = Math.min(1, Math.max(0.03, peaks[i]));
      const barH = Math.max(2 * dpr, amp * (h * 0.84));
      const x = i * barW;
      const y = (h - barH) / 2;
      const played = i / peaks.length <= progressRatio;
      ctx.fillStyle = played
        ? useEnhancedPeaks
          ? '#06B6D4'
          : '#38BDF8'
        : useEnhancedPeaks
          ? 'rgba(6, 182, 212, 0.30)'
          : 'rgba(100, 116, 139, 0.45)';
      ctx.fillRect(x, y, Math.max(1.5 * dpr, barW * 0.72), barH);
    }

    // Real-time Playhead Line
    const px = progressRatio * w;
    ctx.strokeStyle = '#F8FAFC';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }, [activeClip, isRecording, liveWaveHistory, playheadSec, abBypass, t.noClips]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isRecording || !activeClip || activeClip.durationSec <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * activeClip.durationSec);
  };

  return (
    <div className="bg-[#0D111A] border border-slate-800 rounded-lg p-3 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300 whitespace-nowrap">
            {isRecording ? 'Live Signaal' : activeClip ? activeClip.name : 'Waveform'}
          </span>
          {activeClip && !isRecording && (
            <span className="text-xs font-mono text-slate-400 whitespace-nowrap">
              {activeClip.sampleRate / 1000}kHz · {activeClip.bitDepth}-bit · {formatDuration(playheadSec)} /{' '}
              {formatDuration(activeClip.durationSec)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isRecording && (
            <button
              type="button"
              onClick={onManualSplit}
              className="px-2.5 py-1 text-xs font-medium rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>{t.splitNow}</span>
            </button>
          )}

          {activeClip && !isRecording && (
            <>
              <button
                type="button"
                onClick={onApplyAiEnhance}
                disabled={isEnhancing}
                className="px-3 py-1 text-xs font-medium rounded border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isEnhancing ? t.enhancing : t.applyAiEnhance}</span>
              </button>

              {activeClip.enhancedBuffer && (
                <button
                  type="button"
                  onClick={onToggleAbBypass}
                  className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                    !abBypass && activeClip.useEnhanced
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {!abBypass && activeClip.useEnhanced ? t.abEnhanced : t.abOriginal}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Waveform Canvas */}
      <div className="h-24 w-full">
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          className={`w-full h-full rounded border border-slate-800/80 block ${
            !isRecording && activeClip ? 'cursor-pointer' : ''
          }`}
        />
      </div>

      {/* Transport & Loop Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!activeClip || isRecording}
            onClick={onPlayPause}
            className="px-3.5 py-1.5 text-xs font-semibold rounded bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 disabled:pointer-events-none transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            <span>
              {isPlaying
                ? language === 'nl'
                  ? 'Pauze'
                  : 'Pause'
                : language === 'nl'
                  ? 'Start Afspelen'
                  : 'Start Play'}
            </span>
          </button>

          <button
            type="button"
            disabled={!activeClip || isRecording}
            onClick={onStopPlayback}
            className={`px-3 py-1.5 text-xs font-semibold rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 disabled:pointer-events-none ${
              isPlaying
                ? 'bg-slate-200 border-white text-slate-950 hover:bg-white'
                : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
            }`}
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Stop</span>
          </button>
        </div>

        {/* Playback Loop Controls */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={!activeClip || isRecording}
            onClick={onToggleLoop}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 ${
              activeClip?.loopEnabled
                ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                : 'bg-transparent border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>{t.loopPlayback}</span>
          </button>

          <button
            type="button"
            disabled={!activeClip || isRecording}
            onClick={() => onSetLoopMarker('A')}
            className="px-2 py-1 text-xs font-mono rounded border border-slate-800 text-slate-300 hover:border-amber-500/40 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {t.setLoopA}
          </button>
          <button
            type="button"
            disabled={!activeClip || isRecording}
            onClick={() => onSetLoopMarker('B')}
            className="px-2 py-1 text-xs font-mono rounded border border-slate-800 text-slate-300 hover:border-amber-500/40 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {t.setLoopB}
          </button>
          <button
            type="button"
            disabled={!activeClip || isRecording}
            onClick={onResetLoop}
            className="px-2 py-1 text-xs rounded border border-slate-800 text-slate-400 hover:text-slate-200 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {t.resetLoop}
          </button>
        </div>
      </div>
    </div>
  );
};
