#!/usr/bin/env python3
"""Low-memory OpenAI-compatible Unlimited-OCR server for Apple Silicon.

This is an experimental macOS adapter. It runs the MLX-VLM implementation
with a locally quantized copy of Baidu's official weights. Model loading,
image preprocessing, and generation all stay on one worker thread because
MLX arrays are tied to the Metal stream that created them.
"""

from __future__ import annotations

import os
import queue
import threading
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import mlx.core as mx
import uvicorn
from fastapi import FastAPI, HTTPException
from mlx_vlm import apply_chat_template, load, stream_generate


SERVED_MODEL = os.environ.get(
    "UNLIMITED_OCR_MLX_SERVED_MODEL", "baidu/Unlimited-OCR-mlx-4bit-1024"
)
DEFAULT_MODEL_PATH = (
    Path.home()
    / ".local/share/ocrplane/unlimited-ocr/models/baidu-Unlimited-OCR-4bit"
)
MODEL_PATH = Path(os.environ.get("UNLIMITED_OCR_MLX_MODEL_PATH", DEFAULT_MODEL_PATH))
HOST = os.environ.get("UNLIMITED_OCR_MLX_HOST", "127.0.0.1")
PORT = int(os.environ.get("UNLIMITED_OCR_MLX_PORT", "8000"))
IMAGE_SIZE = int(os.environ.get("UNLIMITED_OCR_MLX_IMAGE_SIZE", "1024"))
MAX_TOKENS = int(os.environ.get("UNLIMITED_OCR_MLX_MAX_TOKENS", "8192"))
PREFILL_STEP_SIZE = int(os.environ.get("UNLIMITED_OCR_MLX_PREFILL_STEP_SIZE", "256"))
NGRAM_SIZE = int(os.environ.get("UNLIMITED_OCR_MLX_NGRAM_SIZE", "35"))
NGRAM_WINDOW = int(os.environ.get("UNLIMITED_OCR_MLX_NGRAM_WINDOW", "128"))
MAX_RUNTIME_SECONDS = float(
    os.environ.get("UNLIMITED_OCR_MLX_MAX_RUNTIME_SECONDS", "300")
)
MAX_IMAGE_BYTES = int(
    os.environ.get("UNLIMITED_OCR_MLX_MAX_IMAGE_BYTES", str(24 * 1024 * 1024))
)


class WorkerBusyError(RuntimeError):
    pass


class InferenceTimeoutError(TimeoutError):
    pass


@dataclass
class InferenceResult:
    text: str
    prompt_tokens: int
    generation_tokens: int
    total_tokens: int
    finish_reason: str


class SlidingWindowNoRepeatNgramProcessor:
    """MLX port of Baidu's official sliding-window n-gram processor."""

    def __init__(self, ngram_size: int, window: int):
        self.ngram_size = ngram_size
        self.window = window

    def __call__(self, input_ids: mx.array, scores: mx.array) -> mx.array:
        sequence = input_ids.reshape(-1).tolist()
        if len(sequence) < self.ngram_size:
            return scores

        search_start = max(0, len(sequence) - self.window)
        search_end = len(sequence) - self.ngram_size + 1
        if search_end <= search_start:
            return scores

        prefix = tuple(sequence[-(self.ngram_size - 1) :])
        banned: set[int] = set()
        for index in range(search_start, search_end):
            ngram = sequence[index : index + self.ngram_size]
            if tuple(ngram[:-1]) == prefix:
                banned.add(ngram[-1])

        for token_id in banned:
            scores[:, token_id] = -float("inf")
        return scores


def extract_ocr_input(payload: dict[str, Any]) -> tuple[str, str]:
    if payload.get("model") != SERVED_MODEL:
        raise ValueError(f"Unknown model: {payload.get('model')!r}")

    messages = payload.get("messages")
    if not isinstance(messages, list) or not messages:
        raise ValueError("messages must be a non-empty array")

    prompt_parts: list[str] = []
    images: list[str] = []
    for message in messages:
        if not isinstance(message, dict) or message.get("role") != "user":
            continue
        content = message.get("content")
        if not isinstance(content, list):
            continue
        for item in content:
            if not isinstance(item, dict):
                continue
            if item.get("type") == "text" and isinstance(item.get("text"), str):
                prompt_parts.append(item["text"])
            elif item.get("type") == "image_url":
                image_url = item.get("image_url")
                if isinstance(image_url, dict) and isinstance(image_url.get("url"), str):
                    images.append(image_url["url"])

    if len(images) != 1 or not images[0].startswith("data:image/"):
        raise ValueError("Exactly one data:image URL is required")
    prefix, separator, encoded = images[0].partition(",")
    if not separator or not prefix.endswith(";base64"):
        raise ValueError("The image must be a base64 data URL")
    max_encoded_length = ((MAX_IMAGE_BYTES + 2) // 3) * 4
    if len(encoded) > max_encoded_length:
        raise ValueError(f"The decoded image must not exceed {MAX_IMAGE_BYTES} bytes")
    prompt = "\n".join(prompt_parts).strip()
    if prompt.startswith("<image>"):
        prompt = prompt[len("<image>") :]
    if not prompt:
        prompt = "document parsing."
    return prompt, images[0]


def generation_options(payload: dict[str, Any]) -> tuple[int, float]:
    if payload.get("stream", False) is not False:
        raise ValueError("Streaming responses are not supported by this local adapter")
    if payload.get("n", 1) != 1:
        raise ValueError("Only n=1 is supported by this local adapter")

    requested_tokens = payload.get("max_tokens", MAX_TOKENS)
    if isinstance(requested_tokens, bool) or not isinstance(requested_tokens, int):
        raise ValueError("max_tokens must be an integer")
    if requested_tokens < 1:
        raise ValueError("max_tokens must be at least 1")

    temperature = payload.get("temperature", 0.0)
    if isinstance(temperature, bool) or not isinstance(temperature, (int, float)):
        raise ValueError("temperature must be a number")
    if not 0 <= float(temperature) <= 2:
        raise ValueError("temperature must be between 0 and 2")
    return min(requested_tokens, MAX_TOKENS), float(temperature)


class InferenceWorker(threading.Thread):
    def __init__(self) -> None:
        super().__init__(name="unlimited-ocr-mlx", daemon=True)
        self.jobs: queue.Queue[
            tuple[dict[str, Any], queue.Queue[Any], float] | None
        ] = queue.Queue(maxsize=1)
        self.ready = threading.Event()
        self.load_error: Exception | None = None
        self.model: Any = None
        self.processor: Any = None

    def run(self) -> None:
        try:
            if not MODEL_PATH.is_dir():
                raise FileNotFoundError(f"MLX model directory does not exist: {MODEL_PATH}")
            print(f"Loading {SERVED_MODEL} from {MODEL_PATH}", flush=True)
            self.model, self.processor = load(str(MODEL_PATH))
            print("Unlimited-OCR MLX model is ready", flush=True)
        except Exception as error:
            self.load_error = error
            self.ready.set()
            return

        self.ready.set()
        while True:
            item = self.jobs.get()
            if item is None:
                return
            payload, response_queue, deadline = item
            try:
                if time.monotonic() >= deadline:
                    raise InferenceTimeoutError("The local OCR request expired in the queue")
                response_queue.put(self._infer(payload, deadline))
            except Exception as error:
                response_queue.put(error)

    def submit(self, payload: dict[str, Any]) -> dict[str, Any]:
        response_queue: queue.Queue[Any] = queue.Queue(maxsize=1)
        deadline = time.monotonic() + MAX_RUNTIME_SECONDS
        try:
            self.jobs.put_nowait((payload, response_queue, deadline))
        except queue.Full as error:
            raise WorkerBusyError("The local OCR worker is busy") from error
        try:
            result = response_queue.get(timeout=MAX_RUNTIME_SECONDS + 1)
        except queue.Empty as error:
            raise InferenceTimeoutError(
                f"The local OCR request exceeded {MAX_RUNTIME_SECONDS:g} seconds"
            ) from error
        if isinstance(result, Exception):
            raise result
        return result

    def _infer(self, payload: dict[str, Any], deadline: float) -> dict[str, Any]:
        prompt, image = extract_ocr_input(payload)
        max_tokens, temperature = generation_options(payload)
        formatted_prompt = apply_chat_template(
            self.processor,
            self.model.config,
            prompt,
            num_images=1,
        )
        processors = []
        if NGRAM_SIZE > 1 and NGRAM_WINDOW > NGRAM_SIZE:
            processors.append(SlidingWindowNoRepeatNgramProcessor(NGRAM_SIZE, NGRAM_WINDOW))

        started = time.perf_counter()
        chunks: list[str] = []
        last_response: Any = None
        responses = stream_generate(
            self.model,
            self.processor,
            formatted_prompt,
            image=[image],
            max_tokens=max_tokens,
            temperature=temperature,
            skip_special_tokens=False,
            logits_processors=processors,
            cropping=False,
            image_size=IMAGE_SIZE,
            base_size=IMAGE_SIZE,
            prefill_step_size=PREFILL_STEP_SIZE,
            verbose=False,
        )
        try:
            for response in responses:
                if time.monotonic() >= deadline:
                    raise InferenceTimeoutError(
                        f"The local OCR request exceeded {MAX_RUNTIME_SECONDS:g} seconds"
                    )
                chunks.append(response.text)
                last_response = response
        finally:
            responses.close()
            mx.clear_cache()

        result = InferenceResult(
            text="".join(chunks),
            prompt_tokens=int(getattr(last_response, "prompt_tokens", 0)),
            generation_tokens=int(getattr(last_response, "generation_tokens", 0)),
            total_tokens=int(getattr(last_response, "total_tokens", 0)),
            finish_reason=str(getattr(last_response, "finish_reason", None) or "stop"),
        )
        elapsed = time.perf_counter() - started
        print(
            f"OCR completed in {elapsed:.2f}s: "
            f"{result.prompt_tokens} prompt + {result.generation_tokens} output tokens",
            flush=True,
        )
        return {
            "id": f"chatcmpl-{uuid.uuid4().hex}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": SERVED_MODEL,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": result.text},
                    "finish_reason": result.finish_reason,
                }
            ],
            "usage": {
                "prompt_tokens": result.prompt_tokens,
                "completion_tokens": result.generation_tokens,
                "total_tokens": result.total_tokens,
            },
        }


def create_app(worker: InferenceWorker) -> FastAPI:
    app = FastAPI(title="OcrPlane Unlimited-OCR MLX adapter")

    @app.get("/v1/models")
    def models() -> dict[str, Any]:
        return {
            "object": "list",
            "data": [{"id": SERVED_MODEL, "object": "model", "created": int(time.time())}],
        }

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"ok": True, "model": SERVED_MODEL, "image_size": IMAGE_SIZE}

    @app.post("/v1/chat/completions")
    def chat_completions(payload: dict[str, Any]) -> dict[str, Any]:
        try:
            return worker.submit(payload)
        except WorkerBusyError as error:
            raise HTTPException(status_code=429, detail=str(error)) from error
        except InferenceTimeoutError as error:
            raise HTTPException(status_code=504, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        except Exception as error:
            raise HTTPException(status_code=500, detail=str(error)) from error

    return app


def main() -> None:
    validate_configuration()
    if HOST not in {"127.0.0.1", "localhost", "::1"}:
        print(
            "WARNING: this adapter has no authentication and should normally bind to loopback",
            flush=True,
        )
    worker = InferenceWorker()
    worker.start()
    worker.ready.wait()
    if worker.load_error is not None:
        raise worker.load_error
    uvicorn.run(create_app(worker), host=HOST, port=PORT, log_level="info")


def validate_configuration() -> None:
    if not 1 <= PORT <= 65535:
        raise ValueError("UNLIMITED_OCR_MLX_PORT must be between 1 and 65535")
    if IMAGE_SIZE not in {512, 640, 1024}:
        raise ValueError("UNLIMITED_OCR_MLX_IMAGE_SIZE must be 512, 640, or 1024")
    if not 1 <= MAX_TOKENS <= 32768:
        raise ValueError("UNLIMITED_OCR_MLX_MAX_TOKENS must be between 1 and 32768")
    if not 1 <= PREFILL_STEP_SIZE <= 8192:
        raise ValueError("UNLIMITED_OCR_MLX_PREFILL_STEP_SIZE must be between 1 and 8192")
    if not 1 <= MAX_RUNTIME_SECONDS <= 3600:
        raise ValueError(
            "UNLIMITED_OCR_MLX_MAX_RUNTIME_SECONDS must be between 1 and 3600"
        )
    if not 1 <= MAX_IMAGE_BYTES <= 64 * 1024 * 1024:
        raise ValueError(
            "UNLIMITED_OCR_MLX_MAX_IMAGE_BYTES must be between 1 and 67108864"
        )
    if NGRAM_SIZE < 0 or NGRAM_WINDOW < 0:
        raise ValueError("MLX n-gram settings cannot be negative")
    if NGRAM_SIZE and (NGRAM_SIZE < 2 or NGRAM_WINDOW <= NGRAM_SIZE):
        raise ValueError("Enable n-gram blocking with size >= 2 and window > size")


if __name__ == "__main__":
    main()
