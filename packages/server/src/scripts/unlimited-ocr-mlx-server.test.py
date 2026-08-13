import importlib.util
import math
import sys
import unittest
from pathlib import Path

import mlx.core as mx
from fastapi.testclient import TestClient


MODULE_PATH = Path(__file__).with_name("unlimited-ocr-mlx-server.py")
SPEC = importlib.util.spec_from_file_location("unlimited_ocr_mlx_server", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


class UnlimitedOcrMlxServerTest(unittest.TestCase):
    def test_extracts_image_and_removes_vllm_image_token(self):
        prompt, image = MODULE.extract_ocr_input(
            {
                "model": MODULE.SERVED_MODEL,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": "<image>document parsing."},
                            {
                                "type": "image_url",
                                "image_url": {"url": "data:image/png;base64,aW1hZ2U="},
                            },
                        ],
                    }
                ],
            }
        )
        self.assertEqual(prompt, "document parsing.")
        self.assertEqual(image, "data:image/png;base64,aW1hZ2U=")

    def test_sliding_window_processor_bans_matching_ngram(self):
        processor = MODULE.SlidingWindowNoRepeatNgramProcessor(3, 10)
        logits = mx.zeros((1, 8))
        output = processor(mx.array([1, 2, 3, 4, 1, 2]), logits)
        self.assertTrue(math.isinf(output[0, 3].item()))
        self.assertLess(output[0, 3].item(), 0)
        self.assertEqual(output[0, 4].item(), 0)

    def test_rejects_unsupported_openai_generation_options(self):
        with self.assertRaisesRegex(ValueError, "Streaming responses"):
            MODULE.generation_options({"stream": True})
        with self.assertRaisesRegex(ValueError, "max_tokens must be an integer"):
            MODULE.generation_options({"max_tokens": None})
        with self.assertRaisesRegex(ValueError, "temperature must be between"):
            MODULE.generation_options({"temperature": 3})

    def test_only_worker_busy_maps_to_429(self):
        class FakeWorker:
            def __init__(self, error):
                self.error = error

            def submit(self, _payload):
                raise self.error

        busy_client = TestClient(
            MODULE.create_app(FakeWorker(MODULE.WorkerBusyError("busy"))),
            raise_server_exceptions=False,
        )
        runtime_client = TestClient(
            MODULE.create_app(FakeWorker(RuntimeError("Metal out of memory"))),
            raise_server_exceptions=False,
        )
        timeout_client = TestClient(
            MODULE.create_app(FakeWorker(MODULE.InferenceTimeoutError("timed out"))),
            raise_server_exceptions=False,
        )

        self.assertEqual(busy_client.post("/v1/chat/completions", json={}).status_code, 429)
        self.assertEqual(runtime_client.post("/v1/chat/completions", json={}).status_code, 500)
        self.assertEqual(timeout_client.post("/v1/chat/completions", json={}).status_code, 504)


if __name__ == "__main__":
    unittest.main()
