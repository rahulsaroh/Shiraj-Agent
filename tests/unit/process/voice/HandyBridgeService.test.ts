/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE_SETTINGS } from '@/common/voice/types';
import {
  HANDY_NEMOTRON_GGUF_FILE,
  HANDY_NEMOTRON_MODEL_ID,
  HandyBridgeService,
} from '@/process/services/voice/HandyBridgeService';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-handy-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('HandyBridgeService', () => {
  it('defaults VoiceSettings.sttEngine to handy (Nemotron)', () => {
    expect(DEFAULT_VOICE_SETTINGS.sttEngine).toBe('handy');
  });

  it('detects installed Handy, running state, settings snapshot, and cached Nemotron GGUF', () => {
    const root = createTempDir();
    const exePath = path.join(root, 'handy.exe');
    const dataDir = path.join(root, 'data');
    const hfCacheDir = path.join(root, 'hf-hub');
    const snapshotDir = path.join(
      hfCacheDir,
      'models--handy-computer--nemotron-3.5-asr-streaming-0.6b-gguf',
      'snapshots',
      'abc123'
    );

    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(snapshotDir, { recursive: true });
    fs.writeFileSync(exePath, '');
    fs.writeFileSync(path.join(snapshotDir, HANDY_NEMOTRON_GGUF_FILE), '');
    fs.writeFileSync(
      path.join(dataDir, 'settings_store.json'),
      JSON.stringify({
        settings: {
          selected_model: `${HANDY_NEMOTRON_MODEL_ID}/${HANDY_NEMOTRON_GGUF_FILE}`,
          selected_language: 'en',
          paste_method: 'ctrl_v',
        },
      })
    );

    const bridge = new HandyBridgeService({
      executablePath: exePath,
      dataDir,
      hfCacheDir,
      checkRunning: () => true,
    });

    const status = bridge.getStatus();
    expect(status.installed).toBe(true);
    expect(status.running).toBe(true);
    expect(status.activeLanguage).toBe('en');
    expect(status.pasteMethod).toBe('ctrl_v');

    const nemotron = status.suggestedModels.find((m) => m.id === HANDY_NEMOTRON_MODEL_ID);
    expect(nemotron?.installed).toBe(true);
    expect(nemotron?.recommended).toBe(true);
    expect(nemotron?.localPath).toBe(path.join(snapshotDir, HANDY_NEMOTRON_GGUF_FILE));

    const parakeet = status.suggestedModels.find((m) => m.id === 'nvidia/parakeet-tdt-0.6b-v3');
    expect(parakeet?.installed).toBe(false);
    expect(parakeet?.downloadUrl).toContain('huggingface.co');
  });

  it('spawns Handy CLI flags and reports error when executable is missing', () => {
    const root = createTempDir();
    const exePath = path.join(root, 'handy.exe');
    const unref = vi.fn();
    const spawnImpl = vi.fn(() => ({ unref }));

    const missingBridge = new HandyBridgeService({
      executablePath: exePath,
      dataDir: path.join(root, 'missing-data'),
      hfCacheDir: path.join(root, 'missing-hf'),
      spawnImpl,
    });
    expect(missingBridge.toggleTranscription().launched).toBe(false);
    expect(spawnImpl).not.toHaveBeenCalled();

    fs.writeFileSync(exePath, '');
    const bridge = new HandyBridgeService({
      executablePath: exePath,
      dataDir: path.join(root, 'missing-data'),
      hfCacheDir: path.join(root, 'missing-hf'),
      spawnImpl,
    });

    expect(bridge.toggleTranscription()).toEqual({ launched: true });
    expect(spawnImpl).toHaveBeenCalledWith(exePath, ['--toggle-transcription'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    expect(bridge.cancelTranscription()).toEqual({ launched: true });
    expect(spawnImpl).toHaveBeenCalledWith(exePath, ['--cancel'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    expect(unref).toHaveBeenCalledTimes(2);
  });

  it('reads finalized transcripts from Handy history.db read-only', () => {
    const root = createTempDir();
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, 'history.db');

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (filePath: string) => {
        exec: (sql: string) => void;
        prepare: (sql: string) => { run: (...params: unknown[]) => void };
        close: () => void;
      };
    };
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE transcription_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_name TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        saved BOOLEAN NOT NULL DEFAULT 0,
        title TEXT NOT NULL,
        transcription_text TEXT NOT NULL,
        post_processed_text TEXT,
        language TEXT
      );
    `);
    const insert = db.prepare(
      'INSERT INTO transcription_history (file_name, timestamp, title, transcription_text, language) VALUES (?, ?, ?, ?, ?)'
    );
    insert.run('a.wav', 1000, 'First', 'first transcript', 'en');
    insert.run('b.wav', 2000, 'Second', 'second transcript', 'en');
    db.close();

    const bridge = new HandyBridgeService({
      executablePath: path.join(root, 'missing.exe'),
      dataDir,
      hfCacheDir: path.join(root, 'empty-hf'),
    });

    const allRows = bridge.readTranscriptsSince(0);
    expect(allRows).toHaveLength(2);
    expect(allRows[1].text).toBe('second transcript');

    const latestRows = bridge.readTranscriptsSince(1);
    expect(latestRows).toHaveLength(1);
    expect(latestRows[0].id).toBe(2);
  });

  it('downloads an allowlisted model into managedModelsDir with progress and marks it installed', async () => {
    const root = createTempDir();
    const managedModelsDir = path.join(root, 'voice-models');
    const chunks = [new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6, 7, 8])];
    const mockFetch = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(chunk);
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-length': '8' },
      });
    }) as unknown as typeof fetch;

    const bridge = new HandyBridgeService({
      executablePath: path.join(root, 'missing.exe'),
      dataDir: path.join(root, 'empty-data'),
      hfCacheDir: path.join(root, 'empty-hf'),
      managedModelsDir,
      fetchImpl: mockFetch,
    });

    const events: Array<{ status: string; percent: number }> = [];
    const result = await bridge.downloadModel(HANDY_NEMOTRON_MODEL_ID, (p) => {
      events.push({ status: p.status, percent: p.percent });
    });

    expect(result.status).toBe('completed');
    expect(result.percent).toBe(100);
    expect(result.localPath).toBe(path.join(managedModelsDir, HANDY_NEMOTRON_GGUF_FILE));
    expect(fs.existsSync(result.localPath!)).toBe(true);
    expect(fs.existsSync(`${result.localPath!}.part`)).toBe(false);
    expect(events.some((e) => e.status === 'completed')).toBe(true);

    const nemotron = bridge.getSuggestedModels().find((m) => m.id === HANDY_NEMOTRON_MODEL_ID);
    expect(nemotron?.installed).toBe(true);
    expect(nemotron?.languages).toContain('Hindi');

    await expect(bridge.downloadModel('unknown/model')).rejects.toThrow(/Unknown voice model/i);
  });
});
