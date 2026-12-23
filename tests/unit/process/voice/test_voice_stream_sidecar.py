"""
End-to-end WebSocket protocol smoke test for scripts/voice_stream_sidecar.py.

Run with:
  python tests/unit/process/voice/test_voice_stream_sidecar.py
"""

from __future__ import annotations

import asyncio
import json
import math
import sys
import unittest
from pathlib import Path

import numpy as np
from websockets.asyncio.client import connect
from websockets.asyncio.server import serve

REPO_ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(REPO_ROOT / "scripts"))

import voice_stream_sidecar as sidecar  # noqa: E402


def make_tone_pcm16(duration_sec: float, sample_rate: int = 16_000, freq_hz: float = 440.0) -> bytes:
    num_samples = int(duration_sec * sample_rate)
    t = np.arange(num_samples, dtype=np.float32) / float(sample_rate)
    samples = 0.25 * np.sin(2.0 * math.pi * freq_hz * t)
    pcm16 = np.clip(samples * 32767.0, -32768, 32767).astype("<i2")
    return pcm16.tobytes()


class VoiceStreamSidecarTest(unittest.IsolatedAsyncioTestCase):
    async def test_streaming_protocol_ready_partial_final_done(self) -> None:
        config = sidecar.SidecarConfig(
            host="127.0.0.1",
            port=0,
            path="/stream",
            backend="mock",
            min_partial_sec=0.2,
            partial_interval_sec=0.05,
        )
        app = sidecar.VoiceStreamSidecarServer(config, sidecar.build_mock_transcriber())

        async with serve(app.handle_connection, "127.0.0.1", 0, process_request=app.process_request) as server:
            port = server.sockets[0].getsockname()[1]
            url = f"ws://127.0.0.1:{port}/stream"

            async with connect(url) as ws:
                await ws.send(
                    json.dumps(
                        {
                            "type": "start",
                            "format": "pcm16",
                            "sampleRate": 16000,
                            "channels": 1,
                            "language": "en",
                        }
                    )
                )
                ready = json.loads(await ws.recv())
                self.assertEqual(ready, {"type": "ready"})

                # Send enough voiced audio to trigger at least one partial update.
                await ws.send(make_tone_pcm16(0.3))
                await asyncio.sleep(0.08)
                await ws.send(make_tone_pcm16(0.6))
                await asyncio.sleep(0.08)

                await ws.send(json.dumps({"type": "stop"}))

                events: list[dict[str, object]] = []
                while True:
                    msg = json.loads(await ws.recv())
                    events.append(msg)
                    if msg.get("type") in ("done", "error"):
                        break

                types = [e["type"] for e in events]
                self.assertIn("partial", types)
                self.assertIn("final", types)
                self.assertEqual(types[-1], "done")
                final_event = next(e for e in events if e["type"] == "final")
                self.assertEqual(final_event["text"], "hello world streaming")

    async def test_rejects_unsupported_format(self) -> None:
        config = sidecar.SidecarConfig(host="127.0.0.1", port=0, path="/stream", backend="mock")
        app = sidecar.VoiceStreamSidecarServer(config, sidecar.build_mock_transcriber())

        async with serve(app.handle_connection, "127.0.0.1", 0, process_request=app.process_request) as server:
            port = server.sockets[0].getsockname()[1]
            async with connect(f"ws://127.0.0.1:{port}/stream") as ws:
                await ws.send(json.dumps({"type": "start", "format": "opus", "sampleRate": 16000, "channels": 1}))
                err = json.loads(await ws.recv())
                self.assertEqual(err["type"], "error")
                self.assertEqual(err["code"], "UNSUPPORTED_FORMAT")


if __name__ == "__main__":
    unittest.main()
