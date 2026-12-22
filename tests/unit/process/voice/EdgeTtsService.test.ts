/**
 * @vitest-environment node
 */

import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock('node:child_process', () => ({
  spawn: spawnMock,
}));

import { EdgeTtsService } from '@process/services/voice/EdgeTtsService';
import { LocalWhisperService } from '@process/services/voice/LocalWhisperService';

describe('EdgeTtsService & LocalWhisperService Hindi/Edge upgrades', () => {
  beforeEach(() => {
    spawnMock.mockReset();
  });

  it('returns empty audio without spawning a worker for blank text', async () => {
    const service = new EdgeTtsService();
    const result = await service.synthesize({ text: '   ', voice: 'hi-IN-MadhurNeural' });
    expect(result).toEqual({ audioBase64: '', mimeType: 'audio/mpeg', voice: 'hi-IN-MadhurNeural' });
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('sends UTF-8 JSONL requests over stdin and resolves audio from stdout', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      stderr,
      killed: false,
      kill: vi.fn(),
    });
    spawnMock.mockReturnValue(child);

    let captured = '';
    stdin.on('data', (chunk) => {
      captured += chunk.toString('utf8');
      const req = JSON.parse(captured.trim()) as { id: string; text: string; voice: string };
      expect(req.text).toBe('नमस्ते जार्विस');
      expect(req.voice).toBe('en-US-AndrewMultilingualNeural');
      stdout.write(JSON.stringify({ id: req.id, audioBase64: 'bXAzZGF0YQ==' }) + '\n');
    });

    const service = new EdgeTtsService();
    const res = await service.synthesize({
      text: 'नमस्ते जार्विस',
      voice: 'en-US-AndrewMultilingualNeural',
    });

    expect(res).toEqual({
      audioBase64: 'bXAzZGF0YQ==',
      mimeType: 'audio/mpeg',
      voice: 'en-US-AndrewMultilingualNeural',
    });
    expect(spawnMock).toHaveBeenCalledWith(
      'python',
      expect.arrayContaining(['-u', '-c']),
      expect.objectContaining({
        shell: false,
        env: expect.objectContaining({ PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }),
      })
    );
    service.dispose();
  });

  it('drops near-silent audio before invoking Whisper to prevent phantom hallucinations', async () => {
    const whisper = new LocalWhisperService();
    const silent = Array.from({ length: 16000 }, () => 0.001);
    const res = await whisper.transcribe({ audio: silent, sampleRate: 16000, language: 'auto' });
    expect(res.text).toBe('');
    expect(res.durationMs).toBe(0);
  });
});
