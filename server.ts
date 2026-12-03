import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { createServer as createViteServer } from 'vite';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface TaskerCommand {
  id: string;
  action: string;
  source: string;
  createdAt: string;
}

const taskerQueue: TaskerCommand[] = [];

interface AlertLog {
  id: string;
  recipient: string;
  peakDb: number;
  thresholdDb: number;
  clipName: string;
  timestamp: string;
  status: 'logged' | 'webhook_sent';
}

const alertLogs: AlertLog[] = [];

const app = express();
app.use(express.json({ limit: '45mb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'field-recorder-studio' });
});

// AI Speech-to-Text Transcription using gemini-3.5-transcribe
app.post('/api/ai/transcribe', async (req: Request, res: Response) => {
  try {
    const {
      audioBase64,
      mimeType,
      language = 'nl',
      includeSummary = true,
    } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      language?: 'nl' | 'en' | 'auto';
      includeSummary?: boolean;
    };

    if (!audioBase64 || !mimeType) {
      res.status(400).json({ error: 'audioBase64 and mimeType are required.' });
      return;
    }

    const allowedMimes = [
      'audio/wav',
      'audio/wave',
      'audio/x-wav',
      'audio/mp3',
      'audio/mpeg',
      'audio/webm',
      'audio/ogg',
      'audio/mp4',
      'audio/aac',
      'audio/flac',
    ];
    const normalizedMime = mimeType.split(';')[0].trim().toLowerCase();
    if (!allowedMimes.includes(normalizedMime)) {
      res.status(400).json({ error: `Unsupported audio MIME type: ${normalizedMime}` });
      return;
    }

    const ai = getAiClient();

    const langInstruction =
      language === 'nl'
        ? 'Transcribeer de audio nauwkeurig in het Nederlands (of de gesproken taal als die anders is). Geef spraaksegmenten met tijdstempels in het formaat [MM:SS] gevolgd door de tekst. Voeg geen verzonnen tekst toe als er alleen ruis of muziek is.'
        : language === 'en'
          ? 'Transcribe the audio accurately in English (or the spoken language if different). Format spoken segments with timestamps like [MM:SS] followed by the text. Do not invent speech if only noise or tone is present.'
          : 'Auto-detect the spoken language and transcribe accurately. Format spoken segments with timestamps like [MM:SS] followed by the text. Do not invent speech if only noise or tone is present.';

    const transcribeResponse = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: normalizedMime,
              data: audioBase64,
            },
          },
          {
            text: langInstruction,
          },
        ],
      },
    });

    const transcriptText = (transcribeResponse.text ?? '').trim();

    let summary = '';
    let keyPoints: string[] = [];

    if (includeSummary && transcriptText.length > 20) {
      try {
        const summaryPrompt =
          language === 'en'
            ? `Summarize this field recording transcript concisely and extract up to 4 key bullet points.\n\nTranscript:\n${transcriptText}`
            : `Vat dit audio-transcript beknopt samen in het Nederlands en haal maximaal 4 kernpunten eruit.\n\nTranscript:\n${transcriptText}`;

        const summaryRes = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: summaryPrompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                keyPoints: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['summary', 'keyPoints'],
            },
          },
        });

        const parsed = JSON.parse((summaryRes.text ?? '{}').trim()) as {
          summary?: string;
          keyPoints?: string[];
        };
        summary = parsed.summary ?? '';
        keyPoints = Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [];
      } catch {
        // Non-fatal if summary generation fails; still return the transcription
      }
    }

    res.json({
      transcript: transcriptText,
      summary,
      keyPoints,
      model: 'gemini-3.5-transcribe',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Transcription request failed.';
    res.status(500).json({ error: message });
  }
});

// AI Acoustic Profile & Clarity/Noise-Cancel Optimizer using gemini-4-hydrogen
app.post('/api/ai/acoustic-optimize', async (req: Request, res: Response) => {
  try {
    const {
      noiseFloorDb,
      peakDb,
      lowEnergyRatio,
      midEnergyRatio,
      highEnergyRatio,
      contextHint = 'Spraak en veldopname',
      language = 'nl',
    } = req.body as {
      noiseFloorDb?: number;
      peakDb?: number;
      lowEnergyRatio?: number;
      midEnergyRatio?: number;
      highEnergyRatio?: number;
      contextHint?: string;
      language?: 'nl' | 'en';
    };

    const ai = getAiClient();

    const prompt =
      language === 'en'
        ? `You are a mastering and field-recording DSP engineer. Based on these measured acoustic metrics:
- Noise floor: ${noiseFloorDb ?? -48} dBFS
- Peak level: ${peakDb ?? -6} dBFS
- Low band energy (20-250Hz): ${Math.round((lowEnergyRatio ?? 0.35) * 100)}%
- Mid band energy (250-4000Hz): ${Math.round((midEnergyRatio ?? 0.45) * 100)}%
- High band energy (4000-20000Hz): ${Math.round((highEnergyRatio ?? 0.2) * 100)}%
- Recording context: ${contextHint}

Recommend optimal DSP settings for automatic AI noise cancellation, audio clarity/brightness enhancement, low-cut filter frequency, and 4-band parametric EQ gains (-12 to +12 dB) with a short technical explanation in English.`
        : `Je bent een mastering- en field-recording DSP-engineer. Op basis van deze gemeten akoestische waarden:
- Ruisvloer (noise floor): ${noiseFloorDb ?? -48} dBFS
- Piekniveau: ${peakDb ?? -6} dBFS
- Laag-energie (20-250Hz): ${Math.round((lowEnergyRatio ?? 0.35) * 100)}%
- Midden-energie (250-4000Hz): ${Math.round((midEnergyRatio ?? 0.45) * 100)}%
- Hoog-energie (4000-20000Hz): ${Math.round((highEnergyRatio ?? 0.2) * 100)}%
- Opnamecontext: ${contextHint}

Adviseer optimale DSP-instellingen voor automatische AI noise canceling, geluid-helderder (clarity/presence) verbetering, low-cut filterfrequentie en 4-bands parametrische EQ (-12 tot +12 dB) met een korte heldere uitleg in het Nederlands.`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            noiseCancelMode: {
              type: Type.STRING,
              description: 'One of: light, studio, aggressive',
            },
            noiseGateOffsetDb: {
              type: Type.NUMBER,
              description: 'Gate offset above noise floor in dB (between 4 and 18)',
            },
            clarityAmount: {
              type: Type.NUMBER,
              description: 'Clarity brightness amount 0 to 100',
            },
            presenceBoostDb: {
              type: Type.NUMBER,
              description: 'Vocal presence boost around 3.2kHz in dB (0 to 9)',
            },
            deMudCutDb: {
              type: Type.NUMBER,
              description: 'De-mud attenuation around 280Hz in dB (-8 to 0)',
            },
            airBoostDb: {
              type: Type.NUMBER,
              description: 'Air shelf boost around 11kHz in dB (0 to 8)',
            },
            lowCutHz: {
              type: Type.NUMBER,
              description: 'High-pass filter cutoff Hz: one of 0, 40, 80, 120, 180',
            },
            eqLowGainDb: { type: Type.NUMBER },
            eqLowMidGainDb: { type: Type.NUMBER },
            eqHighMidGainDb: { type: Type.NUMBER },
            eqHighGainDb: { type: Type.NUMBER },
            rationale: { type: Type.STRING },
          },
          required: [
            'noiseCancelMode',
            'noiseGateOffsetDb',
            'clarityAmount',
            'presenceBoostDb',
            'deMudCutDb',
            'airBoostDb',
            'lowCutHz',
            'eqLowGainDb',
            'eqLowMidGainDb',
            'eqHighMidGainDb',
            'eqHighGainDb',
            'rationale',
          ],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    res.json(parsed);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Acoustic optimization failed.';
    res.status(500).json({ error: message });
  }
});

// Real wav2mp3 converter powered by native ffmpeg
app.post('/api/audio/wav2mp3', async (req: Request, res: Response) => {
  const tempId = crypto.randomUUID();
  const tmpDir = os.tmpdir();
  const inputPath = path.join(tmpDir, `fr_${tempId}.wav`);
  const outputPath = path.join(tmpDir, `fr_${tempId}.mp3`);

  try {
    const {
      wavBase64,
      bitrate = '192k',
      channels = 1,
      filename = 'recording',
      title,
      artist = 'Field Recorder Studio',
    } = req.body as {
      wavBase64?: string;
      bitrate?: '96k' | '128k' | '192k' | '256k' | '320k' | 'v0';
      channels?: 1 | 2;
      filename?: string;
      title?: string;
      artist?: string;
    };

    if (!wavBase64) {
      res.status(400).json({ error: 'wavBase64 is required.' });
      return;
    }

    const allowedBitrates = ['96k', '128k', '192k', '256k', '320k', 'v0'];
    const safeBitrate = allowedBitrates.includes(bitrate) ? bitrate : '192k';
    const safeChannels = channels === 2 ? '2' : '1';
    const safeName = filename.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'recording';
    const safeTitle = (title || safeName).slice(0, 120);
    const safeArtist = artist.slice(0, 120);

    const wavBuffer = Buffer.from(wavBase64, 'base64');
    await fs.writeFile(inputPath, wavBuffer);

    const qualityArgs =
      safeBitrate === 'v0' ? ['-q:a', '0'] : ['-b:a', safeBitrate];

    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      inputPath,
      '-codec:a',
      'libmp3lame',
      '-ac',
      safeChannels,
      '-ar',
      '44100',
      ...qualityArgs,
      '-id3v2_version',
      '3',
      '-metadata',
      `title=${safeTitle}`,
      '-metadata',
      `artist=${safeArtist}`,
      outputPath,
    ]);

    const mp3Buffer = await fs.readFile(outputPath);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.mp3"`);
    res.send(mp3Buffer);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'wav2mp3 conversion failed.';
    res.status(500).json({ error: message });
  } finally {
    await fs.unlink(inputPath).catch(() => {});
    await fs.unlink(outputPath).catch(() => {});
  }
});

// Threshold Auto-Email Alert logging & optional webhook dispatch
app.post('/api/alerts/trigger', async (req: Request, res: Response) => {
  try {
    const { recipient, peakDb, thresholdDb, clipName } = req.body as {
      recipient?: string;
      peakDb?: number;
      thresholdDb?: number;
      clipName?: string;
    };

    if (!recipient || typeof peakDb !== 'number' || typeof thresholdDb !== 'number') {
      res.status(400).json({ error: 'recipient, peakDb, and thresholdDb are required.' });
      return;
    }

    const entry: AlertLog = {
      id: crypto.randomUUID(),
      recipient,
      peakDb: Number(peakDb.toFixed(1)),
      thresholdDb: Number(thresholdDb.toFixed(1)),
      clipName: clipName || 'Live Monitor',
      timestamp: new Date().toISOString(),
      status: 'logged',
    };

    const webhookUrl = process.env.ALERT_WEBHOOK_URL;
    if (webhookUrl) {
      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry),
        });
        entry.status = 'webhook_sent';
      } catch {
        // Keep logged status if external webhook unreachable
      }
    }

    alertLogs.unshift(entry);
    if (alertLogs.length > 30) alertLogs.pop();

    const subject = encodeURIComponent(
      `[Field Recorder Alert] Signaal overschreed ${entry.thresholdDb} dBFS (${entry.peakDb} dBFS)`
    );
    const body = encodeURIComponent(
      `Field Recorder signaalwaarschuwing\n\nBron: ${entry.clipName}\nGemeten piek: ${entry.peakDb} dBFS\nIngestelde drempel: ${entry.thresholdDb} dBFS\nTijdstip: ${entry.timestamp}`
    );

    res.json({
      alert: entry,
      mailtoUrl: `mailto:${encodeURIComponent(recipient)}?subject=${subject}&body=${body}`,
      recentAlerts: alertLogs,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Alert trigger failed.';
    res.status(500).json({ error: message });
  }
});

app.get('/api/alerts', (_req: Request, res: Response) => {
  res.json({ alerts: alertLogs });
});

// Tasker Intent / Webhook Automation Bridge
app.post('/api/tasker/trigger', (req: Request, res: Response) => {
  const { action, source = 'Tasker HTTP' } = req.body as {
    action?: string;
    source?: string;
  };
  const validActions = [
    'START_REC',
    'STOP_REC',
    'SPLIT_FILE',
    'TOGGLE_AI_NC',
    'TOGGLE_CLARITY',
    'TRANSCRIBE_LAST',
  ];
  if (!action || !validActions.includes(action)) {
    res.status(400).json({ error: `Invalid action. Allowed: ${validActions.join(', ')}` });
    return;
  }

  const cmd: TaskerCommand = {
    id: crypto.randomUUID(),
    action,
    source,
    createdAt: new Date().toISOString(),
  };
  taskerQueue.push(cmd);
  if (taskerQueue.length > 25) taskerQueue.shift();

  res.json({ ok: true, command: cmd });
});

app.get('/api/tasker/poll', (_req: Request, res: Response) => {
  const pending = taskerQueue.splice(0, taskerQueue.length);
  res.json({ commands: pending });
});

async function startServer() {
  const httpServer = http.createServer(app);

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Field Recorder Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
