import React, { useState } from 'react';
import { Check, Copy, Mail, Play, Terminal } from 'lucide-react';
import type { AlertLogEntry, Language, ThresholdAlertConfig } from '../types';
import { getCopy } from '../i18n';

interface AutomationPanelProps {
  alertConfig: ThresholdAlertConfig;
  onUpdateAlertConfig: (next: ThresholdAlertConfig) => void;
  alertLogs: AlertLogEntry[];
  onTestAlert: () => void;
  volumeKeysEnabled: boolean;
  onToggleVolumeKeys: () => void;
  onTriggerTaskerAction: (action: string) => void;
  language: Language;
}

export const AutomationPanel: React.FC<AutomationPanelProps> = ({
  alertConfig,
  onUpdateAlertConfig,
  alertLogs,
  onTestAlert,
  volumeKeysEnabled,
  onToggleVolumeKeys,
  onTriggerTaskerAction,
  language,
}) => {
  const t = getCopy(language);
  const [copiedIntent, setCopiedIntent] = useState<string | null>(null);

  const taskerActions = [
    { action: 'START_REC', intent: 'com.fieldrecorder.START_REC', label: 'Start Opname' },
    { action: 'STOP_REC', intent: 'com.fieldrecorder.STOP_REC', label: 'Stop Opname' },
    { action: 'SPLIT_FILE', intent: 'com.fieldrecorder.SPLIT_FILE', label: 'Naadloos Splitsen' },
    { action: 'TOGGLE_AI_NC', intent: 'com.fieldrecorder.TOGGLE_AI_NC', label: 'Toggle A.I. Noise Cancel' },
    { action: 'TOGGLE_CLARITY', intent: 'com.fieldrecorder.TOGGLE_CLARITY', label: 'Toggle A.I. Helderheid' },
  ];

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedIntent(key);
    setTimeout(() => setCopiedIntent(null), 1600);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Auto Email if Signal Exceeds Threshold */}
      <div className="bg-[#080B12] border border-slate-800 rounded-lg p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-amber-400" />
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              {t.alertTitle}
            </h4>
          </div>
          <button
            type="button"
            onClick={() => onUpdateAlertConfig({ ...alertConfig, enabled: !alertConfig.enabled })}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
              alertConfig.enabled
                ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                : 'border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            {alertConfig.enabled ? 'Actief' : 'Uit'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">
              {language === 'nl' ? 'Ontvanger e-mail' : 'Recipient Email'}
            </span>
            <input
              type="email"
              value={alertConfig.email}
              onChange={(e) => onUpdateAlertConfig({ ...alertConfig, email: e.target.value })}
              placeholder="studio@example.com"
              className="bg-[#0D111A] border border-slate-800 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </label>

          <label className="flex flex-col gap-1">
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">
                {language === 'nl' ? 'Drempelwaarde' : 'Peak Threshold'}
              </span>
              <span className="font-mono text-amber-300">{alertConfig.thresholdDb} dBFS</span>
            </div>
            <input
              type="range"
              min={-36}
              max={0}
              step={1}
              value={alertConfig.thresholdDb}
              onChange={(e) =>
                onUpdateAlertConfig({ ...alertConfig, thresholdDb: Number(e.target.value) })
              }
              className="studio-slider studio-slider-amber w-full mt-2"
            />
          </label>
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-slate-500">
            {language === 'nl'
              ? 'Logt overschrijdingen en genereert directe mailto/webhook melding.'
              : 'Logs peak breaches and creates instant mailto/webhook dispatch.'}
          </span>
          <button
            type="button"
            onClick={onTestAlert}
            className="px-2.5 py-1 text-xs rounded border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap"
          >
            {language === 'nl' ? 'Test Melding' : 'Test Alert'}
          </button>
        </div>

        {alertLogs.length > 0 && (
          <div className="mt-1 max-h-32 overflow-y-auto divide-y divide-slate-800/70 border border-slate-800/80 rounded bg-[#0D111A]">
            {alertLogs.map((log) => (
              <div key={log.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0 truncate">
                  <span className="font-mono text-rose-400">{log.peakDb} dBFS</span>
                  <span className="text-slate-400 mx-1.5">→</span>
                  <span className="text-slate-300">{log.recipient}</span>
                </div>
                {log.mailtoUrl && (
                  <a
                    href={log.mailtoUrl}
                    className="text-cyan-400 hover:text-cyan-300 font-mono text-[11px] shrink-0"
                  >
                    Open Mail
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tasker & Volume Keys Automation */}
      <div className="bg-[#080B12] border border-slate-800 rounded-lg p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              {t.taskerTitle}
            </h4>
          </div>
          <button
            type="button"
            onClick={onToggleVolumeKeys}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
              volumeKeysEnabled
                ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                : 'border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.volKeys}: {volumeKeysEnabled ? 'Aan (+/-)' : 'Uit'}
          </button>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          {language === 'nl'
            ? 'Gebruik fysieke volumetoetsen (+ / -) voor directe opnamebediening, of stuur Tasker Intents / HTTP POST-commando’s naar /api/tasker/trigger.'
            : 'Use volume keys (+ / -) to control recording hands-free, or trigger actions via Tasker Intents / HTTP POST to /api/tasker/trigger.'}
        </p>

        <div className="space-y-1.5">
          {taskerActions.map((item) => (
            <div
              key={item.action}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#0D111A] border border-slate-800/80 text-xs"
            >
              <div className="min-w-0 truncate">
                <span className="text-slate-200 font-medium mr-2">{item.label}</span>
                <span className="font-mono text-[11px] text-slate-500">{item.intent}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => copyText(item.action, item.intent)}
                  className="p-1 text-slate-400 hover:text-slate-200"
                  title="Copy Intent"
                >
                  {copiedIntent === item.action ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onTriggerTaskerAction(item.action)}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 font-mono text-[11px] flex items-center gap-1"
                >
                  <Play className="w-2.5 h-2.5" />
                  <span>Test</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
