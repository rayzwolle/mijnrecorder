import React, { useEffect, useState } from 'react';

interface HardwareLedMeterProps {
  peakDb: number;
  rmsDb: number;
  isActive: boolean;
}

const SEGMENTS = 36;
const MIN_DB = -64;
const MAX_DB = 0;

export const HardwareLedMeter: React.FC<HardwareLedMeterProps> = ({
  peakDb,
  rmsDb,
  isActive,
}) => {
  const [peakHoldDb, setPeakHoldDb] = useState(-96);
  const [clipped, setClipped] = useState(false);

  useEffect(() => {
    if (!isActive) return;
    if (peakDb > peakHoldDb) {
      setPeakHoldDb(peakDb);
    }
    if (peakDb >= -0.4) {
      setClipped(true);
    }
  }, [peakDb, peakHoldDb, isActive]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPeakHoldDb((prev) => Math.max(-96, prev - 1.5));
    }, 180);
    return () => window.clearInterval(timer);
  }, []);

  const dbToSeg = (db: number) => {
    if (db <= MIN_DB) return -1;
    const norm = Math.max(0, Math.min(1, (db - MIN_DB) / (MAX_DB - MIN_DB)));
    return Math.floor(norm * (SEGMENTS - 1));
  };

  const activePeakSeg = isActive ? dbToSeg(peakDb) : -1;
  const activeRmsSeg = isActive ? dbToSeg(rmsDb) : -1;
  const holdSeg = isActive ? dbToSeg(peakHoldDb) : -1;

  const renderBar = (label: string, segLevel: number, showHold: boolean) => (
    <div className="flex items-center gap-2">
      <span className="w-7 text-[10px] font-mono text-slate-400 shrink-0">{label}</span>
      <div className="flex-1 grid grid-cols-[repeat(36,minmax(0,1fr))] gap-[2px] h-3">
        {Array.from({ length: SEGMENTS }).map((_, idx) => {
          const segDb = MIN_DB + (idx / (SEGMENTS - 1)) * (MAX_DB - MIN_DB);
          const lit = idx <= segLevel || (showHold && idx === holdSeg && holdSeg >= 0);

          let activeColor = 'bg-emerald-500';
          if (segDb >= -3) activeColor = 'bg-rose-500';
          else if (segDb >= -12) activeColor = 'bg-amber-400';

          return (
            <div
              key={idx}
              className={`h-full rounded-[1px] transition-colors duration-75 ${
                lit ? activeColor : 'bg-[#111622]'
              }`}
            />
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex items-center gap-3">
          <span className="text-slate-400">INPUT LEVEL</span>
          <span
            className={
              peakDb >= -3
                ? 'text-rose-400 font-semibold'
                : peakDb >= -12
                  ? 'text-amber-300'
                  : 'text-emerald-400'
            }
          >
            PK {isActive && peakDb > -90 ? `${peakDb.toFixed(1)} dBFS` : '-∞'}
          </span>
          <span className="text-slate-400">
            RMS {isActive && rmsDb > -90 ? `${rmsDb.toFixed(1)} dBFS` : '-∞'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setClipped(false);
            setPeakHoldDb(-96);
          }}
          title="Reset Clip / Peak Hold"
          className={`px-1.5 py-0.5 text-[10px] font-mono rounded border transition-colors ${
            clipped
              ? 'bg-rose-500/25 border-rose-500 text-rose-300 font-bold'
              : 'border-slate-800 text-slate-500 hover:text-slate-300'
          }`}
        >
          CLP
        </button>
      </div>

      {renderBar('PEAK', activePeakSeg, true)}
      {renderBar('RMS', activeRmsSeg, false)}

      <div className="flex justify-between pl-9 text-[9px] font-mono text-slate-500">
        <span>-64</span>
        <span>-48</span>
        <span>-32</span>
        <span>-18</span>
        <span className="text-amber-400/80">-12</span>
        <span className="text-amber-400">-6</span>
        <span className="text-rose-400">0 dB</span>
      </div>
    </div>
  );
};
