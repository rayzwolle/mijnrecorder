import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import type { Language } from '../types';
import { getCopy } from '../i18n';

interface FftSpectrumAnalyzerProps {
  preAnalyser: AnalyserNode | null;
  postAnalyser: AnalyserNode | null;
  sampleRate: number;
  isActive: boolean;
  bypassed: boolean;
  language: Language;
  embedded?: boolean;
}

const FREQ_TICKS = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const DB_TICKS = [0, -20, -40, -60, -80];

export const FftSpectrumAnalyzer: React.FC<FftSpectrumAnalyzerProps> = ({
  preAnalyser,
  postAnalyser,
  sampleRate,
  isActive,
  bypassed,
  language,
  embedded = false,
}) => {
  const t = getCopy(language);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const peakHoldRef = useRef<Float32Array | null>(null);

  const [peakHoldEnabled, setPeakHoldEnabled] = useState(true);
  const [showPreDsp, setShowPreDsp] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{ freq: number; db: number } | null>(null);

  const resetPeakHold = () => {
    if (peakHoldRef.current) {
      peakHoldRef.current.fill(-100);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(300, Math.floor(rect.width * dpr));
      const h = Math.max(140, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const padLeft = 38 * dpr;
      const padRight = 14 * dpr;
      const padTop = 14 * dpr;
      const padBottom = 24 * dpr;
      const plotW = w - padLeft - padRight;
      const plotH = h - padTop - padBottom;

      // Background
      ctx.fillStyle = '#080B12';
      ctx.fillRect(0, 0, w, h);

      const minFreq = 20;
      const maxFreq = Math.min(22000, sampleRate / 2);
      const logMin = Math.log10(minFreq);
      const logMax = Math.log10(maxFreq);

      const freqToX = (f: number) =>
        padLeft + ((Math.log10(Math.max(minFreq, f)) - logMin) / (logMax - logMin)) * plotW;

      const minDb = -96;
      const maxDb = 0;
      const dbToY = (db: number) => {
        const norm = (Math.max(minDb, Math.min(maxDb, db)) - minDb) / (maxDb - minDb);
        return padTop + (1 - norm) * plotH;
      };

      // Grid lines
      ctx.lineWidth = 1;
      ctx.font = `${10 * dpr}px "JetBrains Mono", monospace`;
      ctx.textBaseline = 'middle';

      DB_TICKS.forEach((db) => {
        const y = Math.round(dbToY(db)) + 0.5;
        ctx.strokeStyle = db === 0 ? 'rgba(244,63,94,0.25)' : 'rgba(30,41,59,0.85)';
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();

        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'right';
        ctx.fillText(`${db}`, padLeft - 6 * dpr, y);
      });

      FREQ_TICKS.forEach((f) => {
        if (f > maxFreq) return;
        const x = Math.round(freqToX(f)) + 0.5;
        ctx.strokeStyle = 'rgba(30,41,59,0.75)';
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();

        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'center';
        const label = f >= 1000 ? `${f / 1000}k` : `${f}`;
        ctx.fillText(label, x, padTop + plotH + 13 * dpr);
      });

      // Plot border
      ctx.strokeStyle = '#1E293B';
      ctx.strokeRect(padLeft, padTop, plotW, plotH);

      if (isActive && postAnalyser) {
        const binCount = postAnalyser.frequencyBinCount;
        const postData = new Float32Array(binCount);
        postAnalyser.getFloatFrequencyData(postData);

        let preData: Float32Array<ArrayBuffer> | null = null;
        if (showPreDsp && preAnalyser) {
          preData = new Float32Array(preAnalyser.frequencyBinCount);
          preAnalyser.getFloatFrequencyData(preData);
        }

        if (!peakHoldRef.current || peakHoldRef.current.length !== binCount) {
          peakHoldRef.current = new Float32Array(binCount).fill(-100);
        }

        const nyquist = postAnalyser.context.sampleRate / 2;

        // Draw Pre-DSP dashed reference trace
        if (preData) {
          ctx.save();
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
          ctx.lineWidth = 1.2 * dpr;
          ctx.setLineDash([4 * dpr, 3 * dpr]);
          ctx.beginPath();
          let started = false;
          for (let px = 0; px <= plotW; px += Math.max(1, Math.floor(2 * dpr))) {
            const normX = px / plotW;
            const freq = Math.pow(10, logMin + normX * (logMax - logMin));
            const bin = Math.min(binCount - 1, Math.max(1, Math.round((freq / nyquist) * binCount)));
            const db = Number.isFinite(preData[bin]) ? preData[bin] : -100;
            const x = padLeft + px;
            const y = dbToY(db);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          }
          ctx.stroke();
          ctx.restore();
        }

        // Update Peak Hold array
        const peakArr = peakHoldRef.current;
        for (let i = 0; i < binCount; i++) {
          const val = Number.isFinite(postData[i]) ? postData[i] : -100;
          if (val > peakArr[i]) {
            peakArr[i] = val;
          } else if (!peakHoldEnabled) {
            peakArr[i] = Math.max(-100, peakArr[i] - 0.8);
          }
        }

        // Draw Post-DSP filled spectrum
        ctx.save();
        const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
        if (bypassed) {
          grad.addColorStop(0, 'rgba(148, 163, 184, 0.32)');
          grad.addColorStop(1, 'rgba(148, 163, 184, 0.02)');
        } else {
          grad.addColorStop(0, 'rgba(6, 182, 212, 0.42)');
          grad.addColorStop(1, 'rgba(6, 182, 212, 0.02)');
        }

        ctx.beginPath();
        ctx.moveTo(padLeft, padTop + plotH);
        for (let px = 0; px <= plotW; px += Math.max(1, Math.floor(1.5 * dpr))) {
          const normX = px / plotW;
          const freq = Math.pow(10, logMin + normX * (logMax - logMin));
          const bin = Math.min(binCount - 1, Math.max(1, Math.round((freq / nyquist) * binCount)));
          const db = Number.isFinite(postData[bin]) ? postData[bin] : -100;
          ctx.lineTo(padLeft + px, dbToY(db));
        }
        ctx.lineTo(padLeft + plotW, padTop + plotH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Stroke Post-DSP line
        ctx.beginPath();
        let started = false;
        for (let px = 0; px <= plotW; px += Math.max(1, Math.floor(1.5 * dpr))) {
          const normX = px / plotW;
          const freq = Math.pow(10, logMin + normX * (logMax - logMin));
          const bin = Math.min(binCount - 1, Math.max(1, Math.round((freq / nyquist) * binCount)));
          const db = Number.isFinite(postData[bin]) ? postData[bin] : -100;
          const x = padLeft + px;
          const y = dbToY(db);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.strokeStyle = bypassed ? '#94A3B8' : '#06B6D4';
        ctx.lineWidth = 1.6 * dpr;
        ctx.stroke();
        ctx.restore();

        // Draw Peak Hold trace
        if (peakHoldEnabled) {
          ctx.save();
          ctx.beginPath();
          let pStarted = false;
          for (let px = 0; px <= plotW; px += Math.max(1, Math.floor(2 * dpr))) {
            const normX = px / plotW;
            const freq = Math.pow(10, logMin + normX * (logMax - logMin));
            const bin = Math.min(binCount - 1, Math.max(1, Math.round((freq / nyquist) * binCount)));
            const db = peakArr[bin];
            const x = padLeft + px;
            const y = dbToY(db);
            if (!pStarted) {
              ctx.moveTo(x, y);
              pStarted = true;
            } else {
              ctx.lineTo(x, y);
            }
          }
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 1.2 * dpr;
          ctx.stroke();
          ctx.restore();
        }
      } else {
        // Idle flat baseline at -92 dBFS
        const yIdle = dbToY(-92);
        ctx.strokeStyle = 'rgba(6, 182, 212, 0.25)';
        ctx.lineWidth = 1.2 * dpr;
        ctx.beginPath();
        ctx.moveTo(padLeft, yIdle);
        ctx.lineTo(padLeft + plotW, yIdle);
        ctx.stroke();
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [preAnalyser, postAnalyser, sampleRate, isActive, bypassed, peakHoldEnabled, showPreDsp]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const padLeft = 38;
    const padRight = 14;
    const padTop = 14;
    const padBottom = 24;
    const plotW = rect.width - padLeft - padRight;
    const plotH = rect.height - padTop - padBottom;

    if (x < padLeft || x > padLeft + plotW || y < padTop || y > padTop + plotH) {
      setHoverInfo(null);
      return;
    }

    const minFreq = 20;
    const maxFreq = Math.min(22000, sampleRate / 2);
    const normX = (x - padLeft) / plotW;
    const freq = Math.pow(10, Math.log10(minFreq) + normX * (Math.log10(maxFreq) - Math.log10(minFreq)));
    const normY = 1 - (y - padTop) / plotH;
    const db = -96 + normY * 96;
    setHoverInfo({ freq: Math.round(freq), db: Number(db.toFixed(1)) });
  };

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#05080E] p-4 flex flex-col gap-3'
          : embedded
            ? 'flex flex-col gap-2'
            : 'bg-[#0D111A] border border-slate-800 rounded-lg p-3 flex flex-col gap-2'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h3 className="text-xs font-semibold tracking-wider uppercase text-slate-300">
            {t.fftTitle}
          </h3>
          <span className="text-xs font-mono text-slate-400">
            4096-pt · 20Hz–{Math.min(22, Math.round(sampleRate / 2000))}kHz
          </span>
        </div>

        <div className="flex items-center gap-2">
          {hoverInfo && (
            <span className="text-xs font-mono text-cyan-300 mr-2">
              {hoverInfo.freq >= 1000
                ? `${(hoverInfo.freq / 1000).toFixed(2)} kHz`
                : `${hoverInfo.freq} Hz`}{' '}
              · {hoverInfo.db} dBFS
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowPreDsp((v) => !v)}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
              showPreDsp
                ? 'bg-slate-800 border-slate-600 text-slate-200'
                : 'bg-transparent border-slate-800 text-slate-500 hover:text-slate-300'
            }`}
          >
            {t.preDsp}
          </button>

          <button
            type="button"
            onClick={() => setPeakHoldEnabled((v) => !v)}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
              peakHoldEnabled
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-transparent border-slate-800 text-slate-500 hover:text-slate-300'
            }`}
          >
            {t.peakHold}
          </button>

          <button
            type="button"
            onClick={resetPeakHold}
            title={t.resetPeak}
            className="px-2 py-1 text-xs font-medium rounded border border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700 transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t.resetPeak}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className="px-2.5 py-1 text-xs font-medium rounded border border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span>{t.exitFullscreen}</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span>{t.fullscreen}</span>
              </>
            )}
          </button>
        </div>
      </div>

      <div className={isFullscreen ? 'flex-1 min-h-0' : 'h-48 lg:h-56'}>
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverInfo(null)}
          className="w-full h-full rounded cursor-crosshair block"
        />
      </div>
    </div>
  );
};
