import React, { useRef, useState } from 'react';
import { Check, Copy, Download, FileAudio, Sparkles, Upload } from 'lucide-react';
import type { Language, RecordedClip, TranscriptData } from '../types';
import { getCopy } from '../i18n';
import { blobToBase64, encodeAudioBufferToWav } from '../audio/wavEncoder';

interface TranscriptionPanelProps {
  activeClip: RecordedClip | null;
  onSaveTranscript: (clipId: string, transcript: TranscriptData) => void;
  onSeekToSec: (sec: number) => void;
  onImportUploadedFile: (file: File) => Promise<void>;
  language: Language;
}

function parseTimestampToSec(ts: string): number | null {
  const match = ts.match(/^\[?(\d{1,2}):(\d{2})\]?$/);
  if (!match) return null;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

export const TranscriptionPanel: React.FC<TranscriptionPanelProps> = ({
  activeClip,
  onSaveTranscript,
  onSeekToSec,
  onImportUploadedFile,
  language,
}) => {
  const t = getCopy(language);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [transcriptLang, setTranscriptLang] = useState<'nl' | 'en' | 'auto'>(language);
  const [includeSummary, setIncludeSummary] = useState(true);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [standaloneTranscript, setStandaloneTranscript] = useState<{
    fileName: string;
    data: TranscriptData;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const displayedTranscript = activeClip?.transcript ?? standaloneTranscript?.data ?? null;

  const runTranscription = async (
    audioBase64: string,
    mimeType: string,
    targetClipId?: string,
    uploadedFileName?: string
  ) => {
    setIsTranscribing(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ai/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType,
          language: transcriptLang,
          includeSummary,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Transcription failed');
      }
      const data: TranscriptData = {
        text: json.transcript || (language === 'nl' ? '(Geen spraak gedetecteerd)' : '(No speech detected)'),
        summary: json.summary || undefined,
        keyPoints: Array.isArray(json.keyPoints) ? json.keyPoints : undefined,
        language: transcriptLang,
        generatedAt: new Date().toISOString(),
        model: json.model || 'gemini-3.5-transcribe',
      };

      if (targetClipId) {
        onSaveTranscript(targetClipId, data);
      } else if (uploadedFileName) {
        setStandaloneTranscript({ fileName: uploadedFileName, data });
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Transcription error');
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleTranscribeClip = async () => {
    if (!activeClip) return;
    const bufferToSend =
      activeClip.useEnhanced && activeClip.enhancedBuffer
        ? activeClip.enhancedBuffer
        : activeClip.rawBuffer;
    // Encode at 44.1kHz 16-bit WAV for compact, reliable speech recognition upload
    const wavBlob = encodeAudioBufferToWav(bufferToSend, 44100, 16);
    const b64 = await blobToBase64(wavBlob);
    await runTranscription(b64, 'audio/wav', activeClip.id);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    try {
      await onImportUploadedFile(file);
    } catch {
      // Even if browser cannot decode exotic format into AudioBuffer, we still transcribe via Gemini
    }

    const b64 = await blobToBase64(file);
    const mime = file.type || 'audio/wav';
    await runTranscription(b64, mime, undefined, file.name);
  };

  const handleCopy = async () => {
    if (!displayedTranscript) return;
    await navigator.clipboard.writeText(displayedTranscript.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadTxt = () => {
    if (!displayedTranscript) return;
    const content = [
      displayedTranscript.text,
      displayedTranscript.summary ? `\n\nSamenvatting:\n${displayedTranscript.summary}` : '',
      displayedTranscript.keyPoints?.length
        ? `\n\nKernpunten:\n${displayedTranscript.keyPoints.map((k) => `- ${k}`).join('\n')}`
        : '',
    ].join('');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeClip?.name || standaloneTranscript?.fileName || 'transcript'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderLines = (text: string) => {
    const lines = text.split('\n').filter((l) => l.trim().length > 0);
    return lines.map((line, idx) => {
      const tsMatch = line.match(/^(\[\d{1,2}:\d{2}\])\s*(.*)$/);
      if (tsMatch) {
        const sec = parseTimestampToSec(tsMatch[1]);
        return (
          <div key={idx} className="flex items-start gap-2.5 py-1 border-b border-slate-800/60 last:border-b-0">
            <button
              type="button"
              onClick={() => sec !== null && activeClip && onSeekToSec(sec)}
              disabled={!activeClip}
              className="font-mono text-xs text-cyan-400 hover:text-cyan-300 disabled:text-slate-500 pt-0.5 shrink-0"
            >
              {tsMatch[1]}
            </button>
            <p className="text-sm text-slate-200 leading-relaxed">{tsMatch[2]}</p>
          </div>
        );
      }
      return (
        <p key={idx} className="text-sm text-slate-200 leading-relaxed py-1">
          {line}
        </p>
      );
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            disabled={!activeClip || isTranscribing}
            onClick={handleTranscribeClip}
            className="px-3.5 py-2 text-xs font-semibold rounded bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 disabled:pointer-events-none transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isTranscribing ? t.transcribing : t.transcribeBtn}</span>
          </button>

          <button
            type="button"
            disabled={isTranscribing}
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 text-xs font-medium rounded border border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-800 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t.uploadTranscribe}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleFileUpload}
            className="hidden"
          />
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1 bg-[#080B12] border border-slate-800 rounded p-0.5">
            {(['nl', 'en', 'auto'] as const).map((lng) => (
              <button
                key={lng}
                type="button"
                onClick={() => setTranscriptLang(lng)}
                className={`px-2 py-1 text-xs font-mono rounded transition-colors ${
                  transcriptLang === lng
                    ? 'bg-slate-800 text-cyan-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {lng.toUpperCase()}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSummary}
              onChange={(e) => setIncludeSummary(e.target.checked)}
              className="accent-cyan-500 rounded"
            />
            <span>{language === 'nl' ? 'Met A.I. Samenvatting' : 'Include A.I. Summary'}</span>
          </label>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {displayedTranscript ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-[#080B12] border border-slate-800 rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <FileAudio className="w-3.5 h-3.5 text-cyan-400" />
                <span className="font-mono">
                  {activeClip?.name || standaloneTranscript?.fileName} · {displayedTranscript.model}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-2.5 py-1 text-xs rounded border border-slate-800 text-slate-300 hover:border-slate-700 flex items-center gap-1"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Gekopieerd' : 'Kopieer'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTxt}
                  className="px-2.5 py-1 text-xs rounded border border-slate-800 text-slate-300 hover:border-slate-700 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>.TXT</span>
                </button>
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto pr-1">{renderLines(displayedTranscript.text)}</div>
          </div>

          <div className="bg-[#080B12] border border-slate-800 rounded-lg p-4 flex flex-col gap-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {language === 'nl' ? 'A.I. Samenvatting & Kernpunten' : 'A.I. Summary & Key Points'}
            </h4>
            {displayedTranscript.summary ? (
              <p className="text-xs text-slate-300 leading-relaxed">{displayedTranscript.summary}</p>
            ) : (
              <p className="text-xs text-slate-500">
                {language === 'nl'
                  ? 'Korte opname zonder aparte samenvatting.'
                  : 'Short clip with no separate summary.'}
              </p>
            )}

            {displayedTranscript.keyPoints && displayedTranscript.keyPoints.length > 0 && (
              <ul className="space-y-1.5 pt-2 border-t border-slate-800/80">
                {displayedTranscript.keyPoints.map((pt, i) => (
                  <li key={i} className="text-xs text-slate-300 flex items-start gap-2">
                    <span className="font-mono text-cyan-400">0{i + 1}.</span>
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-[#080B12] border border-slate-800 rounded-lg p-6 text-center text-xs text-slate-400">
          {language === 'nl'
            ? 'Selecteer een opname en klik op "Transcribeer met A.I.", of upload een audiobestand om gesproken tekst direct uit te schrijven.'
            : 'Select a recording and click "Transcribe with A.I.", or upload an audio file for instant speech-to-text.'}
        </div>
      )}
    </div>
  );
};
