"""Settings loaded from the repo-root .env (and the process environment)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

API_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = API_DIR.parent.parent

# Repo-root .env first, then services/api/.env (later one does not override).
load_dotenv(REPO_ROOT / ".env")
load_dotenv(API_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    stt_provider: str = field(default_factory=lambda: os.getenv("STT_PROVIDER", "deepgram").lower())
    deepgram_api_key: str = field(default_factory=lambda: os.getenv("DEEPGRAM_API_KEY", ""))
    deepgram_model: str = field(default_factory=lambda: os.getenv("DEEPGRAM_MODEL", "nova-3"))
    deepgram_language: str = field(default_factory=lambda: os.getenv("DEEPGRAM_LANGUAGE", "multi"))
    # silence (ms) before Deepgram treats a pause as the end of a sentence
    deepgram_endpointing_ms: int = field(default_factory=lambda: int(os.getenv("DEEPGRAM_ENDPOINTING_MS", "500")))
    # words to get right on every call (company, products), comma separated; the rep's and the
    # lead's names are added per call
    deepgram_keyterms: list[str] = field(default_factory=lambda: [
        t.strip() for t in os.getenv("DEEPGRAM_KEYTERMS", "Propelius,Propelius Technologies,DialTip").split(",") if t.strip()])
    sarvam_api_key: str = field(default_factory=lambda: os.getenv("SARVAM_API_KEY", ""))
    anthropic_api_key: str = field(default_factory=lambda: os.getenv("ANTHROPIC_API_KEY", ""))
    claude_model: str = field(default_factory=lambda: os.getenv("CLAUDE_MODEL", "claude-opus-5-5"))
    # claude | mock | off. Empty = claude when ANTHROPIC_API_KEY is set, else off.
    jarvis_provider: str = field(default_factory=lambda: os.getenv("JARVIS_PROVIDER", "").lower())
    db_path: Path = field(
        default_factory=lambda: (API_DIR / os.getenv("DB_PATH", "data/dialtip.db")).resolve()
    )
    recordings_dir: Path = field(
        default_factory=lambda: (API_DIR / os.getenv("RECORDINGS_DIR", "data/recordings")).resolve()
    )
    # Keep a stereo WAV of every call on the server (left = rep, right = customer).
    server_recording: bool = field(default_factory=lambda: os.getenv("SERVER_RECORDING", "true").lower() != "false")
    # Allow the old test tools to stream without signing in (runs then belong to no rep).
    allow_anon_ingest: bool = field(default_factory=lambda: os.getenv("ALLOW_ANON_INGEST", "false").lower() == "true")
    cors_origins: list[str] = field(
        default_factory=lambda: [
            o.strip()
            for o in os.getenv(
                "CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
            ).split(",")
            if o.strip()
        ]
    )


settings = Settings()

# Audio contract with the desktop app (see services/api/README.md).
SAMPLE_RATE = 16_000
FRAME_MS = 20
FRAME_SAMPLES = SAMPLE_RATE * FRAME_MS // 1000  # 320
FRAME_BYTES = FRAME_SAMPLES * 2  # PCM16 mono
HEADER_BYTES = 13  # 1 byte stream tag, u64 capture_ts_ms, u32 seq (little-endian)
STREAM_LABELS = {"A": "rep", "B": "customer"}
