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
    description: 'Primary recommended fast local streaming model (matches Handy).',
    engine: 'handy',
    repoId: HANDY_NEMOTRON_MODEL_ID,
    fileName: HANDY_NEMOTRON_GGUF_FILE,
    sizeLabel: '~650 MB',
    downloadUrl: 'https://huggingface.co/handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf',
    recommended: true,
    languages: 'English (Fast Streaming)',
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
  extraModelDirs?: string[];
  checkRunning?: () => boolean;
  spawnImpl?: (command: string, args: string[], options: SpawnOptions) => { unref?: () => void };
  sidecar?: SidecarSttService;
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

function defaultHfCacheDir(): string {
  const hfHome = process.env.HF_HOME || path.join(os.homedir(), '.cache', 'huggingface');
  return path.join(hfHome, 'hub');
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
      if (item.isFile() && fileToken && lower === fileToken) {
        return fullPath;
      }
      if (item.isDirectory()) {
        if (lower === `models--${repoToken}`) {
          return fullPath;
        }
        if (next.depth < maxDepth) {
          stack.push({ current: fullPath, depth: next.depth + 1 });
        }
      }
    }
  }
  return undefined;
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
  private readonly extraModelDirs: string[];
  private readonly checkRunning: () => boolean;
  private readonly spawnImpl: (command: string, args: string[], options: SpawnOptions) => { unref?: () => void };
  private readonly sidecar: SidecarSttService;

  constructor(options?: HandyBridgeOptions) {
    this.executablePath = options?.executablePath ?? defaultHandyExecutablePath();
    this.dataDir = options?.dataDir ?? defaultHandyDataDir();
    this.hfCacheDir = options?.hfCacheDir ?? defaultHfCacheDir();
    this.extraModelDirs = options?.extraModelDirs ?? [];
    this.checkRunning = options?.checkRunning ?? defaultCheckRunning;
    this.spawnImpl = options?.spawnImpl ?? spawn;
    this.sidecar = options?.sidecar ?? new SidecarSttService();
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
    const searchDirs = [path.join(this.dataDir, 'models'), this.hfCacheDir, ...this.extraModelDirs];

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

  delegateToSidecar(
    pcm: Float32Array,
    request: VoiceTranscribeRequest,
    settings?: VoiceSettings
  ): Promise<VoiceTranscribeResult> {
    return this.sidecar.transcribe(pcm, request, settings);
  }
}
