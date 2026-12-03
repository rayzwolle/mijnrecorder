import React, { useMemo } from 'react';
import type { DspSettings } from '../types';

interface ParametricEqCurveProps {
  settings: DspSettings;
  sampleRate?: number;
}

/**
 * Evaluates second-order biquad frequency magnitude in dB at frequency f
 * using standard Audio EQ Cookbook formulas.
 */
function biquadMagDb(
  type: 'highpass' | 'lowshelf' | 'peaking' | 'highshelf',
  f0: number,
  gainDb: number,
  q: number,
  f: number,
  fs: number
): number {
  const w0 = (2 * Math.PI * Math.min(f0, fs * 0.45)) / fs;
  const w = (2 * Math.PI * f) / fs;
  const A = Math.pow(10, gainDb / 40);
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * Math.max(0.1, q));

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  if (type === 'highpass') {
    b0 = (1 + cosW0) / 2;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW0;
    a2 = 1 - alpha;
  } else if (type === 'peaking') {
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cosW0 + sq);
    b1 = 2 * A * (A - 1 - (A + 1) * cosW0);
    b2 = A * (A + 1 - (A - 1) * cosW0 - sq);
    a0 = A + 1 + (A - 1) * cosW0 + sq;
    a1 = -2 * (A - 1 + (A + 1) * cosW0);
    a2 = A + 1 + (A - 1) * cosW0 - sq;
  } else if (type === 'highshelf') {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cosW0 + sq);
    b1 = -2 * A * (A - 1 + (A + 1) * cosW0);
    b2 = A * (A + 1 + (A - 1) * cosW0 - sq);
    a0 = A + 1 - (A - 1) * cosW0 + sq;
    a1 = 2 * (A - 1 - (A + 1) * cosW0);
    a2 = A + 1 - (A - 1) * cosW0 - sq;
  }

  // Evaluate H(e^jw)
  const cosW = Math.cos(w);
  const sinW = Math.sin(w);
  const cos2W = Math.cos(2 * w);
  const sin2W = Math.sin(2 * w);

  const numRe = b0 + b1 * cosW + b2 * cos2W;
  const numIm = -b1 * sinW - b2 * sin2W;
  const denRe = a0 + a1 * cosW + a2 * cos2W;
  const denIm = -a1 * sinW - a2 * sin2W;

  const numMagSq = numRe * numRe + numIm * numIm;
  const denMagSq = Math.max(1e-12, denRe * denRe + denIm * denIm);
  const mag = Math.sqrt(numMagSq / denMagSq);
  return 20 * Math.log10(Math.max(1e-5, mag));
}

export const ParametricEqCurve: React.FC<ParametricEqCurveProps> = ({
  settings,
  sampleRate = 48000,
}) => {
  const width = 320;
  const height = 104;
  const minF = 20;
  const maxF = 20000;
  const logMin = Math.log10(minF);
  const logMax = Math.log10(maxF);

  const { eqPath, clarityPath, bandPoints } = useMemo(() => {
    const steps = 96;
    const eqPts: string[] = [];
    const totalPts: string[] = [];

    const freqToX = (f: number) =>
      ((Math.log10(Math.max(minF, Math.min(maxF, f))) - logMin) / (logMax - logMin)) * width;
    const dbToY = (db: number) => {
      const clamped = Math.max(-15, Math.min(15, db));
      return height / 2 - (clamped / 15) * (height / 2 - 8);
    };

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const f = Math.pow(10, logMin + t * (logMax - logMin));
      const x = (t * width).toFixed(1);

      let eqDb = 0;
      if (settings.lowCutHz > 0) {
        eqDb += biquadMagDb('highpass', settings.lowCutHz, 0, 0.707, f, sampleRate);
      }
      if (settings.eqEnabled) {
        for (const b of settings.eqBands) {
          eqDb += biquadMagDb(b.type, b.freq, b.gainDb, b.q, f, sampleRate);
        }
      }

      let clarityDb = eqDb;
      if (settings.aiClarity.enabled) {
        const scale = settings.aiClarity.amount / 100;
        clarityDb += biquadMagDb('peaking', 280, settings.aiClarity.deMudCutDb * scale, 1.4, f, sampleRate);
        clarityDb += biquadMagDb('peaking', 3200, settings.aiClarity.presenceBoostDb * scale, 1.0, f, sampleRate);
        clarityDb += biquadMagDb('highshelf', 10500, settings.aiClarity.airBoostDb * scale, 0.7, f, sampleRate);
      }

      eqPts.push(`${x},${dbToY(eqDb).toFixed(1)}`);
      totalPts.push(`${x},${dbToY(clarityDb).toFixed(1)}`);
    }

    const pts = settings.eqBands.map((b) => ({
      id: b.id,
      x: freqToX(b.freq),
      y: dbToY(settings.eqEnabled ? b.gainDb : 0),
    }));

    return {
      eqPath: `M ${eqPts.join(' L ')}`,
      clarityPath: `M ${totalPts.join(' L ')}`,
      bandPoints: pts,
    };
  }, [settings, sampleRate, logMax, logMin]);

  return (
    <div className="bg-[#080B12] border border-slate-800 rounded p-2">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-24 overflow-visible">
        {/* 0 dB centerline */}
        <line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke="#1E293B" strokeWidth={1} />
        <line x1={0} y1={height * 0.25} x2={width} y2={height * 0.25} stroke="#0F172A" strokeWidth={1} />
        <line x1={0} y1={height * 0.75} x2={width} y2={height * 0.75} stroke="#0F172A" strokeWidth={1} />

        {/* 100Hz, 1kHz, 10kHz vertical lines */}
        {[100, 1000, 10000].map((f) => {
          const x = ((Math.log10(f) - logMin) / (logMax - logMin)) * width;
          return <line key={f} x1={x} y1={0} x2={x} y2={height} stroke="#0F172A" strokeWidth={1} />;
        })}

        {/* Parametric EQ base curve */}
        <path d={eqPath} fill="none" stroke="#64748B" strokeWidth={1.3} strokeDasharray="3 3" />

        {/* Combined EQ + AI Clarity contour */}
        <path d={clarityPath} fill="none" stroke="#06B6D4" strokeWidth={2} />

        {/* Band control dots */}
        {bandPoints.map((pt) => (
          <circle
            key={pt.id}
            cx={pt.x}
            cy={pt.y}
            r={3.5}
            fill="#07090E"
            stroke="#F59E0B"
            strokeWidth={1.5}
          />
        ))}
      </svg>
      <div className="flex justify-between text-[10px] font-mono text-slate-500 mt-1 px-0.5">
        <span>20Hz</span>
        <span>100Hz</span>
        <span>1kHz</span>
        <span>10kHz</span>
        <span>20kHz</span>
      </div>
    </div>
  );
};
