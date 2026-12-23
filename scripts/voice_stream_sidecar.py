#!/usr/bin/env python3
"""
Local WebSocket streaming ASR sidecar for AionUi (`SidecarWsAdapter`).

Listens on ws://127.0.0.1:8178/stream (configurable via CLI flags) and uses
already-installed Python packages (`websockets`, `numpy`, `whisper`, `torch`).

Wire protocol (matches SidecarWsAdapter.ts):
  C->S text:   {"type":"start","format":"pcm16","sampleRate":16000,"channels":1,"language"?}
  C->S binary: raw little-endian PCM16 mono frames
  C->S text:   {"type":"stop"}
  S->C text:   {"type":"ready"} | {"type":"partial","text":"..."} |
               {"type":"final","text":"..."} | {"type":"done"} |
               {"type":"error","code":"...","msg":"..."}

Example:
  python scripts/voice_stream_sidecar.py --model base.en --partial-interval 0.5
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import re
import signal
import time
from dataclasses import dataclass, field
from http import HTTPStatus
from typing import Callable, Optional

import numpy as np
from websockets.asyncio.server import ServerConnection, serve
from websockets.datastructures import Headers
from websockets.http11 import Response

TARGET_SAMPLE_RATE = 16_000
SILENCE_RMS_THRESHOLD = 0.004
SILENCE_HALLUCINATION_RE = re.compile(
    r"^(?:you|thank you\.?|thanks for watching\.?|bye\.?|okay\.?|\.+)$",
    re.IGNORECASE,
)

LOGGER = logging.getLogger("voice_stream_sidecar")

TranscribeFn = Callable[[np.ndarray, Optional[str]], str]


def decode_pcm16_le(payload: bytes) -> np.ndarray:
    """Decode little-endian signed 16-bit PCM bytes into float32 samples in [-1, 1]."""
    aligned = len(payload) - (len(payload) % 2)
    if aligned <= 0:
        return np.empty(0, dtype=np.float32)
    return np.frombuffer(payload[:aligned], dtype="<i2").astype(np.float32) / 32768.0


def resample_to_16k(samples: np.ndarray, source_rate: int) -> np.ndarray:
    """Linearly resample mono float32 audio to 16kHz when needed."""
    if samples.size == 0 or source_rate == TARGET_SAMPLE_RATE:
        return samples
    duration = samples.size / float(source_rate)
    out_len = max(1, int(round(duration * TARGET_SAMPLE_RATE)))
    src_idx = np.linspace(0.0, samples.size - 1, num=samples.size, dtype=np.float32)
    dst_idx = np.linspace(0.0, samples.size - 1, num=out_len, dtype=np.float32)
    return np.interp(dst_idx, src_idx, samples).astype(np.float32)


def compute_rms(samples: np.ndarray) -> float:
    if samples.size == 0:
        return 0.0
    return float(np.sqrt(np.mean(samples * samples)))


def clean_transcript(text: str, rms: float, duration_sec: float) -> str:
    cleaned = re.sub(r"\[BLANK_AUDIO\]", "", text, flags=re.IGNORECASE).strip()
    if not cleaned:
        return ""
    if rms < 0.015 and duration_sec < 1.8 and SILENCE_HALLUCINATION_RE.match(cleaned):
        return ""
    return cleaned


def normalize_language(language: Optional[str]) -> Optional[str]:
    if not language:
        return None
    raw = language.strip().lower()
    if not raw or raw == "auto":
        return None
    if raw in ("hi", "hindi", "hinglish"):
        return "hi"
    if raw in ("en", "english"):
        return "en"
    return raw


@dataclass
class SidecarConfig:
    host: str = "127.0.0.1"
    port: int = 8178
    path: str = "/stream"
    model_name: str = "base"
    device: str = "cpu"
    backend: str = "whisper"
    min_partial_sec: float = 0.7
    partial_interval_sec: float = 0.5
    window_sec: float = 12.0


def build_whisper_transcriber(model_name: str, device: str) -> TranscribeFn:
    """Load an OpenAI Whisper PyTorch model (reusing ~/.cache/whisper)."""
    import whisper

    LOGGER.info("Loading Whisper model '%s' on device '%s'...", model_name, device)
    started = time.perf_counter()
    model = whisper.load_model(model_name, device=device)
    LOGGER.info("Whisper model '%s' ready in %.2fs", model_name, time.perf_counter() - started)
    is_english_only = model_name.endswith(".en")

    def transcribe(audio_16k: np.ndarray, language: Optional[str]) -> str:
        kwargs: dict[str, object] = {
            "fp16": False,
            "beam_size": 1,
            "best_of": 1,
            "temperature": 0.0,
            "condition_on_previous_text": False,
            "verbose": False,
        }
        if not is_english_only:
            norm_lang = normalize_language(language)
            if norm_lang:
                kwargs["language"] = norm_lang
        result = model.transcribe(audio_16k, **kwargs)
        text = result.get("text", "") if isinstance(result, dict) else ""
        return str(text)

    return transcribe


def build_mock_transcriber() -> TranscribeFn:
    """Deterministic stub backend for zero-dependency protocol smoke tests."""

    def transcribe(audio_16k: np.ndarray, _language: Optional[str]) -> str:
        duration = audio_16k.size / float(TARGET_SAMPLE_RATE)
        if duration < 0.25:
            return "hello"
        if duration < 0.75:
            return "hello world"
        return "hello world streaming"

    return transcribe


@dataclass
class StreamSession:
    sample_rate: int = TARGET_SAMPLE_RATE
    language: Optional[str] = None
    chunks: list[np.ndarray] = field(default_factory=list)
    total_samples: int = 0
    last_partial_samples: int = 0
    last_partial_at: float = 0.0
    last_partial_text: str = ""
    partial_task: Optional[asyncio.Task[None]] = None
    stopped: bool = False
    closed: bool = False

    def append(self, samples_16k: np.ndarray) -> None:
        self.chunks.append(samples_16k)
        self.total_samples += int(samples_16k.size)

    def snapshot(self, max_samples: Optional[int] = None) -> np.ndarray:
        if self.total_samples == 0:
            return np.empty(0, dtype=np.float32)
        full = np.concatenate(self.chunks)
        if max_samples and full.size > max_samples:
            return full[-max_samples:]
        return full


async def send_json(ws: ServerConnection, payload: dict[str, object]) -> None:
    await ws.send(json.dumps(payload, separators=(",", ":")))


class VoiceStreamSidecarServer:
    def __init__(self, config: SidecarConfig, transcriber: TranscribeFn) -> None:
        self.config = config
        self.transcriber = transcriber
        self._infer_lock = asyncio.Lock()

    async def _run_inference(self, audio_16k: np.ndarray, language: Optional[str]) -> str:
        if audio_16k.size == 0:
            return ""
        rms = compute_rms(audio_16k)
        if rms < SILENCE_RMS_THRESHOLD:
            return ""
        duration_sec = audio_16k.size / float(TARGET_SAMPLE_RATE)
        async with self._infer_lock:
            raw_text = await asyncio.to_thread(self.transcriber, audio_16k, language)
        return clean_transcript(raw_text, rms, duration_sec)

    async def _emit_partial(self, ws: ServerConnection, session: StreamSession, audio_window: np.ndarray) -> None:
        try:
            text = await self._run_inference(audio_window, session.language)
            if session.stopped or session.closed:
                return
            if not text or text == session.last_partial_text:
                return
            session.last_partial_text = text
            await send_json(ws, {"type": "partial", "text": text})
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            LOGGER.debug("Ignoring transient partial error: %s", exc)
        finally:
            session.partial_task = None

    def _maybe_schedule_partial(self, ws: ServerConnection, session: StreamSession) -> None:
        if session.stopped or session.closed:
            return
        if session.partial_task is not None and not session.partial_task.done():
            return
        min_samples = int(self.config.min_partial_sec * TARGET_SAMPLE_RATE)
        if session.total_samples < min_samples or session.total_samples <= session.last_partial_samples:
            return
        now = time.monotonic()
        if session.last_partial_at > 0 and (now - session.last_partial_at) < self.config.partial_interval_sec:
            return

        session.last_partial_at = now
        session.last_partial_samples = session.total_samples
        max_window_samples = int(self.config.window_sec * TARGET_SAMPLE_RATE)
        audio_window = session.snapshot(max_samples=max_window_samples)
        session.partial_task = asyncio.create_task(self._emit_partial(ws, session, audio_window))

    async def handle_connection(self, ws: ServerConnection) -> None:
        request_path = ws.request.path.split("?", 1)[0] if ws.request else self.config.path
        if request_path != self.config.path:
            await send_json(
                ws,
                {"type": "error", "code": "INVALID_PATH", "msg": f"Expected path {self.config.path}"},
            )
            await ws.close()
            return

        session: Optional[StreamSession] = None
        try:
            async for message in ws:
                if isinstance(message, str):
                    try:
                        frame = json.loads(message)
                    except json.JSONDecodeError:
                        await send_json(ws, {"type": "error", "code": "BAD_JSON", "msg": "Invalid JSON frame"})
                        return

                    msg_type = frame.get("type")
                    if msg_type == "start":
                        fmt = frame.get("format", "pcm16")
                        channels = int(frame.get("channels", 1))
                        if fmt != "pcm16":
                            await send_json(
                                ws,
                                {"type": "error", "code": "UNSUPPORTED_FORMAT", "msg": f"Unsupported format: {fmt}"},
                            )
                            return
                        if channels != 1:
                            await send_json(
                                ws,
                                {"type": "error", "code": "UNSUPPORTED_CHANNELS", "msg": "Only mono (channels=1) supported"},
                            )
                            return
                        sample_rate = int(frame.get("sampleRate", TARGET_SAMPLE_RATE))
                        if sample_rate <= 0:
                            await send_json(
                                ws,
                                {"type": "error", "code": "INVALID_SAMPLE_RATE", "msg": "sampleRate must be positive"},
                            )
                            return
                        language = frame.get("language")
                        session = StreamSession(
                            sample_rate=sample_rate,
                            language=str(language) if isinstance(language, str) else None,
                        )
                        await send_json(ws, {"type": "ready"})
                    elif msg_type == "stop":
                        if session is None:
                            await send_json(ws, {"type": "error", "code": "NOT_STARTED", "msg": "stop before start"})
                            return
                        session.stopped = True
                        if session.partial_task is not None and not session.partial_task.done():
                            session.partial_task.cancel()
                            try:
                                await session.partial_task
                            except (asyncio.CancelledError, Exception):
                                pass

                        full_audio = session.snapshot()
                        text = await self._run_inference(full_audio, session.language)
                        if text:
                            await send_json(ws, {"type": "final", "text": text})
                        await send_json(ws, {"type": "done"})
                        return
                    else:
                        await send_json(
                            ws,
                            {"type": "error", "code": "UNKNOWN_FRAME", "msg": f"Unknown frame type: {msg_type}"},
                        )
                        return
                elif isinstance(message, (bytes, bytearray)):
                    if session is None or session.stopped:
                        continue
                    pcm = decode_pcm16_le(bytes(message))
                    if pcm.size == 0:
                        continue
                    pcm_16k = resample_to_16k(pcm, session.sample_rate)
                    session.append(pcm_16k)
                    self._maybe_schedule_partial(ws, session)
        except Exception as exc:
            LOGGER.exception("Session error")
            try:
                await send_json(ws, {"type": "error", "code": "SIDECAR_INTERNAL_ERROR", "msg": str(exc)})
            except Exception:
                pass
        finally:
            if session is not None:
                session.closed = True
                if session.partial_task is not None and not session.partial_task.done():
                    session.partial_task.cancel()

    def process_request(self, _connection: ServerConnection, request) -> Optional[Response]:
        """Serve lightweight HTTP /health checks alongside WebSocket upgrades."""
        path = request.path.split("?", 1)[0]
        if path == "/health":
            body = json.dumps(
                {
                    "ok": True,
                    "backend": self.config.backend,
                    "model": self.config.model_name,
                    "wsPath": self.config.path,
                }
            ).encode("utf-8")
            return Response(
                status_code=HTTPStatus.OK,
                reason_phrase="OK",
                headers=Headers([("Content-Type", "application/json"), ("Content-Length", str(len(body)))]),
                body=body,
            )
        return None


async def run_server(config: SidecarConfig) -> None:
    transcriber = (
        build_mock_transcriber()
        if config.backend == "mock"
        else build_whisper_transcriber(config.model_name, config.device)
    )
    server_app = VoiceStreamSidecarServer(config, transcriber)

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    async with serve(
        server_app.handle_connection,
        config.host,
        config.port,
        process_request=server_app.process_request,
        max_size=16 * 1024 * 1024,
    ):
        LOGGER.info(
            "Listening on ws://%s:%d%s (backend=%s, model=%s, min_partial=%.2fs, interval=%.2fs, window=%.1fs)",
            config.host,
            config.port,
            config.path,
            config.backend,
            config.model_name,
            config.min_partial_sec,
            config.partial_interval_sec,
            config.window_sec,
        )
        await stop_event.wait()


def parse_args() -> SidecarConfig:
    parser = argparse.ArgumentParser(description="AionUi local WebSocket streaming ASR sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8178)
    parser.add_argument("--path", default="/stream")
    parser.add_argument("--model", dest="model_name", default="base", help="Whisper model (base, base.en, tiny)")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--backend", choices=("whisper", "mock"), default="whisper")
    parser.add_argument("--min-partial-sec", type=float, default=0.7)
    parser.add_argument("--partial-interval", dest="partial_interval_sec", type=float, default=0.5)
    parser.add_argument("--window-sec", type=float, default=12.0)
    args = parser.parse_args()
    return SidecarConfig(
        host=args.host,
        port=args.port,
        path=args.path,
        model_name=args.model_name,
        device=args.device,
        backend=args.backend,
        min_partial_sec=args.min_partial_sec,
        partial_interval_sec=args.partial_interval_sec,
        window_sec=args.window_sec,
    )


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="[voice-sidecar] %(levelname)s %(message)s")
    config = parse_args()
    try:
        asyncio.run(run_server(config))
    except KeyboardInterrupt:
        LOGGER.info("Shutting down.")


if __name__ == "__main__":
    main()
