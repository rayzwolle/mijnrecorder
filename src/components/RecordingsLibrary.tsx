import React, { useState } from 'react';
import { Download, FileAudio, FileText, Package, Sparkles, Trash2 } from 'lucide-react';
import type { BitDepthOption, Language, RecordedClip, SampleRateOption } from '../types';
import { getCopy } from '../i18n';
import { blobToBase64, encodeAudioBufferToWav } from '../audio/wavEncoder';

type Mp3Bitrate = '96k' | '128k' | '192k' | '320k' | 'v0';

interface RecordingsLibraryProps {
  clips: RecordedClip[];
  activeClipId: string | null;
  exportSampleRate: SampleRateOption;
  exportBitDepth: BitDepthOption;
  onSelectClip: (id: string) => void;
  onDeleteClip: (id: string) => void;
  onApplyAiEnhance: (id: string) => void;
  onTranscribeClip: (id: string) => void;
  enhancingId: string | null;
  language: Language;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function estimateMp3Bytes(durationSec: number, bitrate: Mp3Bitrate): number {
  const kbps =
    bitrate === '96k'
      ? 96
      : bitrate === '128k'
        ? 128
        : bitrate === '192k'
          ? 192
          : bitrate === '320k'
            ? 320
            : 245; // ~V0 average
  return Math.max(1024, Math.round((durationSec * kbps * 1000) / 8));
}

function estimateWavBytes(durationSec: number, sampleRate: number, bitDepth: number, channels = 1): number {
  return Math.round(durationSec * sampleRate * (bitDepth / 8) * channels) + 44;
}

export const RecordingsLibrary: React.FC<RecordingsLibraryProps> = ({
  clips,
  activeClipId,
  exportSampleRate,
  exportBitDepth,
  onSelectClip,
  onDeleteClip,
  onApplyAiEnhance,
  onTranscribeClip,
  enhancingId,
  language,
}) => {
  const t = getCopy(language);
  const [mp3Bitrate, setMp3Bitrate] = useState<Mp3Bitrate>('192k');
  const [mp3Channels, setMp3Channels] = useState<1 | 2>(1);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const [batchExporting, setBatchExporting] = useState(false);
  const [exportedClipId, setExportedClipId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleDownloadWav = (clip: RecordedClip) => {
    const buffer = clip.useEnhanced && clip.enhancedBuffer ? clip.enhancedBuffer : clip.rawBuffer;
    const blob = encodeAudioBufferToWav(buffer, exportSampleRate, exportBitDepth);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const suffix = clip.useEnhanced && clip.enhancedBuffer ? '_AI_Helder' : '';
    a.download = `${clip.name}${suffix}_${exportSampleRate / 1000}kHz_${exportBitDepth}bit.wav`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportClipToMp3 = async (clip: RecordedClip) => {
    const buffer = clip.useEnhanced && clip.enhancedBuffer ? clip.enhancedBuffer : clip.rawBuffer;
    const wavBlob = encodeAudioBufferToWav(buffer, 44100, 16);
    const wavBase64 = await blobToBase64(wavBlob);
    const suffix = clip.useEnhanced && clip.enhancedBuffer ? '_AI_Helder' : '';

    const res = await fetch('/api/audio/wav2mp3', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        wavBase64,
        bitrate: mp3Bitrate,
        channels: mp3Channels,
        filename: `${clip.name}${suffix}_${mp3Bitrate}`,
        title: clip.name,
        artist: 'Field Recorder Studio',
      }),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'MP3 export failed');
    }

    const mp3Blob = await res.blob();
    const url = URL.createObjectURL(mp3Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${clip.name}${suffix}_${mp3Bitrate}.mp3`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleWav2Mp3 = async (clip: RecordedClip) => {
    setConvertingId(clip.id);
    setErrorMsg(null);
    try {
      await exportClipToMp3(clip);
      setExportedClipId(clip.id);
      window.setTimeout(() => {
        setExportedClipId((curr) => (curr === clip.id ? null : curr));
      }, 2200);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'MP3 export failed');
    } finally {
      setConvertingId(null);
    }
  };

  const handleExportAllMp3 = async () => {
    if (clips.length === 0 || batchExporting) return;
    setBatchExporting(true);
    setErrorMsg(null);
    try {
      for (const clip of clips) {
        setConvertingId(clip.id);
        await exportClipToMp3(clip);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Batch MP3 export failed');
    } finally {
      setConvertingId(null);
      setBatchExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* MP3 & WAV Export Configuration Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#080B12] border border-slate-800 rounded-lg p-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-xs font-semibold text-slate-200">
            {language === 'nl' ? 'Gecomprimeerde MP3 & Originele WAV Export' : 'Compressed MP3 & Original WAV Export'}
          </span>
          <span className="text-[11px] font-mono text-slate-400">
            WAV: {exportSampleRate / 1000} kHz · {exportBitDepth}-bit PCM · MP3: LAME {mp3Bitrate.toUpperCase()} ({mp3Channels === 1 ? 'Mono' : 'Stereo'})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-[#0D111A] border border-slate-800 rounded p-0.5">
            {(['96k', '128k', '192k', '320k', 'v0'] as const).map((br) => (
              <button
                key={br}
                type="button"
                onClick={() => setMp3Bitrate(br)}
                className={`px-2 py-1 text-xs font-mono rounded transition-colors ${
                  mp3Bitrate === br ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {br === 'v0' ? 'VBR V0' : br}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-[#0D111A] border border-slate-800 rounded p-0.5">
            {([1, 2] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setMp3Channels(ch)}
                className={`px-2 py-1 text-xs font-mono rounded transition-colors ${
                  mp3Channels === ch ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {ch === 1 ? 'Mono' : 'Stereo'}
              </button>
            ))}
          </div>

          {clips.length > 1 && (
            <button
              type="button"
              onClick={handleExportAllMp3}
              disabled={batchExporting}
              className="px-2.5 py-1 text-xs font-semibold rounded border border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Package className="w-3.5 h-3.5" />
              <span>
                {batchExporting
                  ? language === 'nl'
                    ? 'Bezig met MP3...'
                    : 'Exporting MP3...'
                  : language === 'nl'
                    ? `Alles als MP3 (${clips.length})`
                    : `Export All MP3 (${clips.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {clips.length === 0 ? (
        <div className="bg-[#080B12] border border-slate-800 rounded-lg p-6 text-center text-xs text-slate-400">
          {t.noClips}
        </div>
      ) : (
        <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-[#080B12]">
          {clips.map((clip) => {
            const isSelected = clip.id === activeClipId;
            const wavBytes = estimateWavBytes(clip.durationSec, exportSampleRate, exportBitDepth, clip.channels);
            const mp3Bytes = estimateMp3Bytes(clip.durationSec, mp3Bitrate);
            const savedPct = Math.max(0, Math.round((1 - mp3Bytes / Math.max(1, wavBytes)) * 100));

            return (
              <div
                key={clip.id}
                onClick={() => onSelectClip(clip.id)}
                className={`p-3 flex flex-wrap items-center justify-between gap-3 cursor-pointer transition-colors ${
                  isSelected ? 'bg-cyan-500/10' : 'hover:bg-slate-900/60'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <FileAudio className={`w-4 h-4 shrink-0 ${isSelected ? 'text-cyan-400' : 'text-slate-500'}`} />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-100 truncate">{clip.name}</div>
                    <div className="text-xs font-mono text-slate-400 flex items-center gap-2 flex-wrap">
                      <span>{clip.durationSec.toFixed(1)}s</span>
                      <span>·</span>
                      <span>Seg #{clip.segmentIndex}</span>
                      <span>·</span>
                      <span>Peak {clip.peakDb.toFixed(1)} dBFS</span>
                      <span>·</span>
                      <span className="text-amber-300">
                        MP3 ~{formatBytes(mp3Bytes)} (-{savedPct}% t.o.v. {formatBytes(wavBytes)} WAV)
                      </span>
                      {clip.enhancedBuffer && (
                        <>
                          <span>·</span>
                          <span className="text-emerald-400">
                            A.I. -{clip.noiseReductionAppliedDb ?? 0}dB ruis
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  className="flex items-center gap-2 flex-wrap"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => onApplyAiEnhance(clip.id)}
                    disabled={enhancingId === clip.id}
                    className="px-2.5 py-1 text-xs font-medium rounded border border-cyan-500/30 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 flex items-center gap-1 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {enhancingId === clip.id
                        ? t.enhancing
                        : clip.enhancedBuffer
                          ? language === 'nl'
                            ? 'Herverwerk A.I.'
                            : 'Re-Enhance'
                          : language === 'nl'
                            ? 'A.I. Helderder'
                            : 'A.I. Clarify'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onTranscribeClip(clip.id)}
                    className="px-2.5 py-1 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{clip.transcript ? 'Transcript' : 'Spraak→Tekst'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadWav(clip)}
                    className="px-2.5 py-1 text-xs font-mono rounded border border-slate-700 text-slate-200 hover:bg-slate-800 flex items-center gap-1 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>WAV</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleWav2Mp3(clip)}
                    disabled={convertingId === clip.id}
                    className="px-3 py-1 text-xs font-semibold rounded border border-amber-500/50 bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {convertingId === clip.id
                        ? t.convertingMp3
                        : exportedClipId === clip.id
                          ? language === 'nl'
                            ? 'MP3 Klaar'
                            : 'MP3 Saved'
                          : language === 'nl'
                            ? 'Exporteer MP3'
                            : 'Export MP3'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteClip(clip.id)}
                    aria-label="Delete recording"
                    className="p-1.5 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
