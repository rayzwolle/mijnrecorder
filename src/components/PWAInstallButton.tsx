import React, { useState } from 'react';
import { Check, Copy, Download, Smartphone, WifiOff, X } from 'lucide-react';
import type { Language } from '../types';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  language: Language;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ language }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  if (isInstalled) {
    return null;
  }

  const apkCommands = `npm run build
npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npx cap sync android
npx cap open android`;

  const handleCopyCommands = async () => {
    await navigator.clipboard.writeText(apkCommands);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  return (
    <>
      {isInstallable ? (
        <button
          type="button"
          onClick={install}
          className="px-2.5 py-1 text-xs font-medium rounded border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 transition-colors flex items-center gap-1.5 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{language === 'nl' ? 'Installeer App' : 'Install App'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setShowModal(true)}
          className="px-2.5 py-1 text-xs font-medium rounded border border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-700 transition-colors flex items-center gap-1.5 whitespace-nowrap"
        >
          <Smartphone className="w-3.5 h-3.5 text-cyan-400" />
          <span>{language === 'nl' ? 'Android App / APK' : 'Android App / APK'}</span>
        </button>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-800 bg-[#0D111A] p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-cyan-400" />
                <h3 className="text-sm font-semibold text-slate-100">
                  {language === 'nl'
                    ? 'Android App Installeren & APK Bouwen'
                    : 'Install Android App & Build APK'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 text-slate-400 hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <p className="text-xs text-slate-300 leading-relaxed">
                1. Tik op de knop <strong>Deel</strong> in Safari.<br />
                2. Kies <strong>Zet op beginscherm</strong> om Field Recorder als standalone app te openen.
              </p>
            ) : (
              <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
                <div className="bg-[#080B12] border border-slate-800 rounded p-3 space-y-1">
                  <div className="font-semibold text-cyan-300">
                    {language === 'nl'
                      ? 'Optie 1: Direct op Android installeren (PWA)'
                      : 'Option 1: Install directly on Android (PWA)'}
                  </div>
                  <p className="text-slate-400">
                    {language === 'nl'
                      ? 'Open de gedeelde app-URL in Chrome op Android en tik op "App installeren" in het browsermenu. De app draait dan fullscreen zonder adresbalk met offline caching.'
                      : 'Open the shared app URL in Chrome on Android and tap "Install App" in the browser menu for full-screen standalone mode.'}
                  </p>
                </div>

                <div className="bg-[#080B12] border border-slate-800 rounded p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-amber-300">
                      {language === 'nl'
                        ? 'Optie 2: Signed Android .APK bouwen (Capacitor / Android Studio)'
                        : 'Option 2: Build Android .APK locally (Capacitor / Android Studio)'}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyCommands}
                      className="px-2 py-0.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 flex items-center gap-1"
                    >
                      {copiedCmd ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedCmd ? 'Gekopieerd' : 'Kopieer'}</span>
                    </button>
                  </div>
                  <p className="text-slate-400">
                    {language === 'nl'
                      ? 'Deze cloudomgeving heeft geen Android SDK/Gradle om zelf een .apk te compileren. Capacitor-configuratie (capacitor.config.json) staat al klaar; draai lokaal:'
                      : 'This cloud container does not include Android SDK/Gradle to compile a binary .apk. capacitor.config.json is ready—run locally:'}
                  </p>
                  <pre className="bg-[#07090E] border border-slate-800 rounded p-2.5 font-mono text-[11px] text-slate-200 overflow-x-auto">
                    {apkCommands}
                  </pre>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="w-full py-2 text-xs font-medium rounded border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
            >
              {language === 'nl' ? 'Sluiten' : 'Close'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC<{ language: Language }> = ({ language }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-[#0D111A] px-3 py-1.5 text-xs font-medium text-amber-300 shadow-lg">
      <WifiOff className="w-3.5 h-3.5" />
      <span>
        {language === 'nl'
          ? 'Offline modus — Lokale opname & DSP actief'
          : 'Offline mode — Local recording & DSP active'}
      </span>
    </div>
  );
};
