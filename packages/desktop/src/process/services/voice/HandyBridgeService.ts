/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFileSync, spawn, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  HandyModelCatalogEntry,
  HandyModelDownloadProgress,
  HandyStatus,
  HandyTranscriptEntry,
  VoiceSettings,
  VoiceTranscribeRequest,
  VoiceTranscribeResult,
} from '@/common/voice/types';
import { SidecarSttService } from './SidecarSttService';

export const HANDY_NEMOTRON_MODEL_ID = 'handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf';
export const HANDY_NEMOTRON_GGUF_FILE = 'nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf';

type CatalogTemplate = Omit<HandyModelCatalogEntry, 'installed' | 'localPath'>;

export const CURATED_VOICE_MODEL_CATALOG: ReadonlyArray<CatalogTemplate> = [
  {
    id: HANDY_NEMOTRON_MODEL_ID,
    name: 'Nemotron 3.5 ASR Streaming 0.6B (Q8_0)',
    description:
      'Primary recommended fast local streaming model (matches Handy). Supports real-time English, Hindi, and code-switched speech.',
    engine: 'handy',
    repoId: HANDY_NEMOTRON_MODEL_ID,
    fileName: HANDY_NEMOTRON_GGUF_FILE,
    sizeLabel: '~751 MB',
    downloadUrl: 'https://huggingface.co/handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf',
    recommended: true,
    languages: 'English + Hindi (Multilingual Streaming)',
  },
  {
    id: 'nvidia/parakeet-tdt-0.6b-v3',
    name: 'NVIDIA Parakeet TDT 0.6B v3',
    description: 'Fast CPU-friendly ASR model supported by Handy / transcribe-rs.',
    engine: 'handy',
    repoId: 'nvidia/parakeet-tdt-0.6b-v3',
    sizeLabel: '~640 MB',
    downloadUrl: 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3',
    languages: 'English + European',
  },
  {
    id: 'onnx-community/whisper-large-v3-turbo',
    name: 'Whisper Large v3 Turbo',
    description: 'Best offline accuracy for Hindi, Hinglish, and multilingual speech.',
    engine: 'local',
    repoId: 'onnx-community/whisper-large-v3-turbo',
    sizeLabel: '~800 MB',
    downloadUrl: 'https://huggingface.co/onnx-community/whisper-large-v3-turbo',
    languages: 'Multilingual (Hindi + Hinglish + EN)',
  },
  {
    id: 'onnx-community/whisper-small',
    name: 'Whisper Small (Balanced)',
    description: 'Lightweight offline multilingual fallback model.',
    engine: 'local',
    repoId: 'onnx-community/whisper-small',
    sizeLabel: '~240 MB',
    downloadUrl: 'https://huggingface.co/onnx-community/whisper-small',
    languages: 'Multilingual (Hindi + Hinglish + EN)',
  },
];

export type HandyBridgeOptions = {
  executablePath?: string;
  dataDir?: string;
  hfCacheDir?: string;
  managedModelsDir?: string;
  extraModelDirs?: string[];
  checkRunning?: () => boolean;
  spawnImpl?: (command: string, args: string[], options: SpawnOptions) => { unref?: () => void };
  sidecar?: SidecarSttService;
  fetchImpl?: typeof fetch;
};

type HandySettingsSnapshot = {
  activeModel?: string;
  activeLanguage?: string;
  pasteMethod?: string;
};

function defaultHandyExecutablePath(): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'Handy', 'handy.exe');
  }
  if (process.platform === 'darwin') {
    return '/Applications/Handy.app/Contents/MacOS/Handy';
  }
  return 'handy';
}

function defaultHandyDataDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'com.pais.handy');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'com.pais.handy');
  }
  return path.join(os.homedir(), '.local', 'share', 'com.pais.handy');
}

function defaultManagedModelsDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'AionUi', 'voice-models');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'AionUi', 'voice-models');
  }
  return path.join(os.homedir(), '.local', 'share', 'aionui', 'voice-models');
}

export function resolveModelDownloadUrl(template: CatalogTemplate): string | null {
  if (!template.fileName) {
    return null;
  }
  return `https://huggingface.co/${template.repoId}/resolve/main/${template.fileName}`;
}

function defaultCheckRunning(): boolean {
  try {
    if (process.platform === 'win32') {
      const output = execFileSync('tasklist', ['/FI', 'IMAGENAME eq handy.exe', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 3000,
      });
      return output.toLowerCase().includes('handy.exe');
    }
    const output = execFileSync('pgrep', ['-i', 'handy'], { encoding: 'utf8', timeout: 3000 });
    return output.trim().length > 0;
  } catch {
    return false;
  }
}

function findModelInDirectory(dir: string, entry: CatalogTemplate, maxDepth = 4): string | undefined {
  if (!fs.existsSync(dir)) return undefined;
  const repoToken = entry.repoId.replace(/\//g, '--').toLowerCase();
  const fileToken = entry.fileName?.toLowerCase();
  let matchedRepoDir: string | undefined;
  const stack: Array<{ current: string; depth: number }> = [{ current: dir, depth: 0 }];

  while (stack.length > 0) {
    const next = stack.pop();
    if (!next) continue;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(next.current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const item of items) {
      const fullPath = path.join(next.current, item.name);
      const lower = item.name.toLowerCase();
      if (fileToken && lower === fileToken) {
        if (item.isFile()) {
          return fullPath;
        }
        // HuggingFace hub snapshots store GGUF files as symlinks pointing into blobs/
        if (item.isSymbolicLink()) {
          try {
            if (fs.statSync(fullPath).isFile()) {
              return fullPath;
            }
          } catch {
            // Ignore broken symlinks
          }
        }
      }
      if (item.isDirectory()) {
        if (lower === `models--${repoToken}`) {
          matchedRepoDir = fullPath;
          // Always keep descending inside the repo cache directory to find the actual GGUF file
          stack.push({ current: fullPath, depth: next.depth + 1 });
          continue;
        }
        if (next.depth < maxDepth) {
          stack.push({ current: fullPath, depth: next.depth + 1 });
        }
      }
    }
  }
  return matchedRepoDir;
}

/**
 * Bridge service for connecting AionUi to an installed/running Handy desktop
 * instance (`cjpais/Handy`) and discovering locally cached Nemotron / Whisper
 * models without re-downloading them.
 */
export class HandyBridgeService {
  private readonly executablePath: string;
  private readonly dataDir: string;
  private readonly hfCacheDir: string;
  private readonly managedModelsDir: string;
  private readonly extraModelDirs: string[];
  private readonly checkRunning: () => boolean;
  private readonly spawnImpl: (command: string, args: string[], options: SpawnOptions) => { unref?: () => void };
  private readonly sidecar: SidecarSttService;
  private readonly fetchImpl: typeof fetch;
  private readonly activeDownloads = new Map<string, AbortController>();

  constructor(options?: HandyBridgeOptions) {
    this.executablePath = options?.executablePath ?? defaultHandyExecutablePath();
    this.dataDir = options?.dataDir ?? defaultHandyDataDir();
    this.hfCacheDir =
      options?.hfCacheDir ?? path.join(process.env.HF_HOME || path.join(os.homedir(), '.cache', 'huggingface'), 'hub');
    this.managedModelsDir = options?.managedModelsDir ?? defaultManagedModelsDir();
    this.extraModelDirs = options?.extraModelDirs ?? [];
    this.checkRunning = options?.checkRunning ?? defaultCheckRunning;
    this.spawnImpl = options?.spawnImpl ?? spawn;
    this.sidecar = options?.sidecar ?? new SidecarSttService();
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  public getManagedModelsDir(): string {
    return this.managedModelsDir;
  }

  private readSettingsSnapshot(): HandySettingsSnapshot {
    const settingsFile = path.join(this.dataDir, 'settings_store.json');
    if (!fs.existsSync(settingsFile)) return {};
    try {
      const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) as {
        settings?: Record<string, unknown>;
        selected_model?: unknown;
        selected_language?: unknown;
        paste_method?: unknown;
      };
      const st = (parsed.settings ?? parsed) as Record<string, unknown>;
      return {
        activeModel: typeof st.selected_model === 'string' ? st.selected_model : undefined,
        activeLanguage: typeof st.selected_language === 'string' ? st.selected_language : undefined,
        pasteMethod: typeof st.paste_method === 'string' ? st.paste_method : undefined,
      };
    } catch {
      return {};
    }
  }

  getSuggestedModels(): HandyModelCatalogEntry[] {
    const snapshot = this.readSettingsSnapshot();
    const searchDirs = [
      this.managedModelsDir,
      path.join(this.dataDir, 'models'),
      this.hfCacheDir,
      ...this.extraModelDirs,
    ];

    return CURATED_VOICE_MODEL_CATALOG.map((template) => {
      let localPath: string | undefined;
      for (const dir of searchDirs) {
        const hit = findModelInDirectory(dir, template);
        if (hit) {
          localPath = hit;
          break;
        }
      }
      const matchesActive = Boolean(
        snapshot.activeModel && snapshot.activeModel.toLowerCase().includes(template.repoId.toLowerCase())
      );
      return {
        ...template,
        installed: Boolean(localPath) || matchesActive,
        ...(localPath ? { localPath } : {}),
      };
    });
  }

  getStatus(): HandyStatus {
    const installed = fs.existsSync(this.executablePath);
    const running = installed ? this.checkRunning() : false;
    const historyDbPath = path.join(this.dataDir, 'history.db');
    const hasHistoryDb = fs.existsSync(historyDbPath);
    const snapshot = this.readSettingsSnapshot();

    return {
      installed,
      running,
      ...(installed ? { executablePath: this.executablePath } : {}),
      dataDir: this.dataDir,
      ...(hasHistoryDb ? { historyDbPath } : {}),
      ...(snapshot.activeModel ? { activeModel: snapshot.activeModel } : {}),
      ...(snapshot.activeLanguage ? { activeLanguage: snapshot.activeLanguage } : {}),
      ...(snapshot.pasteMethod ? { pasteMethod: snapshot.pasteMethod } : {}),
      suggestedModels: this.getSuggestedModels(),
    };
  }

  private runCliFlag(flag: '--toggle-transcription' | '--cancel'): { launched: boolean; error?: string } {
    if (!fs.existsSync(this.executablePath)) {
      return { launched: false, error: `Handy executable not found at ${this.executablePath}` };
    }
    try {
      const child = this.spawnImpl(this.executablePath, [flag], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref?.();
      return { launched: true };
    } catch (error) {
      return { launched: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  toggleTranscription(): { launched: boolean; error?: string } {
    return this.runCliFlag('--toggle-transcription');
  }

  cancelTranscription(): { launched: boolean; error?: string } {
    return this.runCliFlag('--cancel');
  }

  readTranscriptsSince(sinceId = 0): HandyTranscriptEntry[] {
    const historyDbPath = path.join(this.dataDir, 'history.db');
    if (!fs.existsSync(historyDbPath)) return [];
    try {
      // Dynamic require keeps compatibility with runtimes lacking node:sqlite
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { DatabaseSync } = require('node:sqlite') as {
        DatabaseSync: new (
          filePath: string,
          opts: { readOnly: boolean }
        ) => {
          prepare: (sql: string) => { all: (...params: unknown[]) => Array<Record<string, unknown>> };
          close: () => void;
        };
      };
      const db = new DatabaseSync(historyDbPath, { readOnly: true });
      try {
        const rows = db
          .prepare(
            'SELECT id, timestamp, transcription_text, post_processed_text, language FROM transcription_history WHERE id > ? ORDER BY id ASC LIMIT 20'
          )
          .all(sinceId);
        return rows.map((row) =>
          Object.assign(
            {
              id: Number(row.id ?? 0),
              timestamp: Number(row.timestamp ?? 0),
              text: typeof row.transcription_text === `string` ? row.transcription_text : ``,
            },
            typeof row.post_processed_text === `string` && row.post_processed_text
              ? { postProcessedText: row.post_processed_text }
              : {},
            typeof row.language === `string` && row.language ? { language: row.language } : {}
          )
        );
      } finally {
        db.close();
      }
    } catch {
      return [];
    }
  }

  public cancelModelDownload(modelId: string): boolean {
    const controller = this.activeDownloads.get(modelId);
    if (!controller) {
      return false;
    }
    controller.abort();
    this.activeDownloads.delete(modelId);
    return true;
  }

  /**
   * Download an allowlisted model from HuggingFace into the managed voice-models directory
   * with atomic `.part` rename and throttled progress reporting.
   */
  public async downloadModel(
    modelId: string,
    onProgress?: (progress: HandyModelDownloadProgress) => void
  ): Promise<HandyModelDownloadProgress> {
    const template = CURATED_VOICE_MODEL_CATALOG.find((entry) => entry.id === modelId);
    if (!template) {
      throw new Error(`Unknown voice model: ${modelId}`);
    }

    const directUrl = resolveModelDownloadUrl(template);
    if (!directUrl || !template.fileName) {
      throw new Error(
        `Direct in-app download is not yet configured for ${template.name}. Open: ${template.downloadUrl}`
      );
    }

    if (this.activeDownloads.has(modelId)) {
      throw new Error(`Download already in progress for ${template.name}.`);
    }

    fs.mkdirSync(this.managedModelsDir, { recursive: true });
    const targetPath = path.join(this.managedModelsDir, template.fileName);
    const partPath = `${targetPath}.part`;

    if (fs.existsSync(targetPath)) {
      const done: HandyModelDownloadProgress = {
        modelId,
        status: 'completed',
        downloadedBytes: fs.statSync(targetPath).size,
        totalBytes: fs.statSync(targetPath).size,
        percent: 100,
        localPath: targetPath,
      };
      onProgress?.(done);
      return done;
    }

    const controller = new AbortController();
    this.activeDownloads.set(modelId, controller);
    let downloadedBytes = 0;
    let totalBytes = 0;
    let lastEmitAt = 0;
    let fileStream: fs.WriteStream | null = null;

    try {
      const response = await this.fetchImpl(directUrl, { signal: controller.signal, redirect: 'follow' });
      if (!response.ok || !response.body) {
        throw new Error(`Model download failed (HTTP ${response.status} ${response.statusText}).`);
      }

      const contentLengthHeader = response.headers.get('content-length');
      totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) || 0 : 0;

      fileStream = fs.createWriteStream(partPath);
      const reader = response.body.getReader();

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value && value.byteLength > 0) {
          downloadedBytes += value.byteLength;
          await new Promise<void>((resolve, reject) => {
            fileStream?.write(Buffer.from(value), (err) => (err ? reject(err) : resolve()));
          });
          const now = Date.now();
          if (now - lastEmitAt >= 120 || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
            lastEmitAt = now;
            const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            onProgress?.({
              modelId,
              status: 'downloading',
              downloadedBytes,
              totalBytes,
              percent,
            });
          }
        }
      }

      await new Promise<void>((resolve, reject) => {
        fileStream?.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
      fileStream = null;
      fs.renameSync(partPath, targetPath);

      const completed: HandyModelDownloadProgress = {
        modelId,
        status: 'completed',
        downloadedBytes,
        totalBytes: totalBytes || downloadedBytes,
        percent: 100,
        localPath: targetPath,
      };
      onProgress?.(completed);
      return completed;
    } catch (error) {
      if (fileStream) {
        fileStream.destroy();
        fileStream = null;
      }
      if (fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch {
          // Ignore cleanup errors
        }
      }
      const cancelled = controller.signal.aborted;
      const result: HandyModelDownloadProgress = {
        modelId,
        status: cancelled ? 'cancelled' : 'error',
        downloadedBytes,
        totalBytes,
        percent: totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 100) : 0,
        error: cancelled ? 'Download cancelled.' : error instanceof Error ? error.message : String(error),
      };
      onProgress?.(result);
      return result;
    } finally {
      this.activeDownloads.delete(modelId);
    }
  }

  delegateToSidecar(
    pcm: Float32Array,
    request: VoiceTranscribeRequest,
    settings?: VoiceSettings
  ): Promise<VoiceTranscribeResult> {
    return this.sidecar.transcribe(pcm, request, settings);
  }
}
