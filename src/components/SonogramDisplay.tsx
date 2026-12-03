import React, { useEffect, useRef } from 'react';
import type { Language } from '../types';

interface SonogramDisplayProps {
  analyser: AnalyserNode | null;
  sampleRate: number;
  isActive: boolean;
  language: Language;
}

function dbToColor(db: number): [number, number, number] {
  // Normalized -90 dBFS .. -10 dBFS -> Obsidian -> Deep Blue -> Cyan -> Emerald -> Amber -> Crimson
  const norm = Math.max(0, Math.min(1, (db + 90) / 80));
  if (norm < 0.25) {
    const t = norm / 0.25;
    return [Math.round(5 + t * 10), Math.round(8 + t * 35), Math.round(14 + t * 90)];
  }
  if (norm < 0.5) {
    const t = (norm - 0.25) / 0.25;
    return [Math.round(15 - t * 9), Math.round(43 + t * 139), Math.round(104 + t * 108)];
  }
  if (norm < 0.75) {
    const t = (norm - 0.5) / 0.25;
    return [Math.round(6 + t * 239), Math.round(182 - t * 24), Math.round(212 - t * 201)];
  }
  const t = (norm - 0.75) / 0.25;
  return [Math.round(245), Math.round(158 - t * 100), Math.round(11 + t * 40)];
}

export const SonogramDisplay: React.FC<SonogramDisplayProps> = ({
  analyser,
  sampleRate,
  isActive,
  language,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const rect = canvas.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(140, Math.floor(rect.height));

      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        ctx.fillStyle = '#05080E';
        ctx.fillRect(0, 0, w, h);
      }

      if (isActive && analyser) {
        // Shift existing waterfall 2px left
        const shiftPx = 2;
        ctx.drawImage(canvas, shiftPx, 0, w - shiftPx, h, 0, 0, w - shiftPx, h);

        const binCount = analyser.frequencyBinCount;
        const data = new Float32Array(binCount);
        analyser.getFloatFrequencyData(data);

        const nyquist = analyser.context.sampleRate / 2;
        const minF = 30;
        const maxF = Math.min(18000, sampleRate / 2);
        const logMin = Math.log10(minF);
        const logMax = Math.log10(maxF);

        const colImg = ctx.createImageData(shiftPx, h);
        for (let y = 0; y < h; y++) {
          const normY = 1 - y / h;
          const freq = Math.pow(10, logMin + normY * (logMax - logMin));
          const bin = Math.min(binCount - 1, Math.max(1, Math.round((freq / nyquist) * binCount)));
          const db = Number.isFinite(data[bin]) ? data[bin] : -96;
          const [r, g, b] = dbToColor(db);

          for (let sx = 0; sx < shiftPx; sx++) {
            const idx = (y * shiftPx + sx) * 4;
            colImg.data[idx] = r;
            colImg.data[idx + 1] = g;
            colImg.data[idx + 2] = b;
            colImg.data[idx + 3] = 255;
          }
        }
        ctx.putImageData(colImg, w - shiftPx, 0);
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [analyser, sampleRate, isActive]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold uppercase tracking-wider text-slate-300">
          {language === 'nl' ? 'Real-Time Sonogram (Spectrogram)' : 'Real-Time Sonogram (Spectrogram)'}
        </span>
        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
          <span>-90 dB</span>
          <span className="inline-block w-24 h-2 rounded-sm bg-gradient-to-r from-[#05080E] via-cyan-500 via-amber-500 to-rose-500 border border-slate-700" />
          <span>0 dB</span>
        </div>
      </div>

      <div className="relative h-48 lg:h-56 rounded border border-slate-800/80 overflow-hidden bg-[#05080E]">
        <canvas ref={canvasRef} className="w-full h-full block" />
        <div className="absolute left-2 top-2 bottom-2 flex flex-col justify-between text-[10px] font-mono text-slate-400/90 pointer-events-none">
          <span>16 kHz</span>
          <span>4 kHz</span>
          <span>1 kHz</span>
          <span>250 Hz</span>
          <span>50 Hz</span>
        </div>
      </div>
    </div>
  );
};
