"""Kokoro speech worker for Roster.

Loads the model once, then answers one JSON request per line on stdin:
  {"id": 1, "text": "...", "voice": "bm_george" | "bm_george:0.6+bm_fable:0.4", "lang": "en-gb", "speed": 1.0, "out": "C:/abs/path.wav"}
and replies with one JSON line on stdout: {"id": 1, "seconds": 4.2} or {"id": 1, "error": "..."}.
argv[1] is the folder that holds kokoro-v1.0.int8.onnx and voices-v1.0.bin.
"""
import json
import os
import re
import sys

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

LANGS = {"en-us", "en-gb", "hi", "es", "fr-fr", "it", "pt-br", "ja", "cmn"}


def voice_style(kokoro, spec):
    parts = [p.strip() for p in spec.split("+") if p.strip()]
    if len(parts) == 1 and ":" not in parts[0]:
        return parts[0]
    total, mix = 0.0, None
    for p in parts:
        name, _, w = p.partition(":")
        w = float(w or 1)
        style = kokoro.get_voice_style(name.strip())
        mix = style * w if mix is None else mix + style * w
        total += w
    return (mix / total).astype(np.float32)


def sentences(text):
    parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+", text) if p.strip()]
    return parts or [text]


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    root = sys.argv[1]
    kokoro = Kokoro(os.path.join(root, "kokoro-v1.0.int8.onnx"), os.path.join(root, "voices-v1.0.bin"))
    print(json.dumps({"ready": True, "voices": sorted(kokoro.get_voices())}), flush=True)
    for line in sys.stdin:
        if not line.strip():
            continue
        req = {}
        try:
            req = json.loads(line)
            lang = req.get("lang", "en-gb")
            lang = lang if lang in LANGS else "en-gb"
            style = voice_style(kokoro, req["voice"])
            gap = np.zeros(int(float(req.get("gap", 0.22)) * 24000), dtype=np.float32)
            pieces, sr = [], 24000
            for chunk in sentences(req["text"]):
                samples, sr = kokoro.create(chunk, voice=style, speed=float(req.get("speed", 1.0)), lang=lang)
                pieces += [samples.astype(np.float32), gap]
            audio = np.concatenate(pieces[:-1]) if pieces else np.zeros(sr // 2, dtype=np.float32)
            sf.write(req["out"], audio, sr)
            print(json.dumps({"id": req.get("id"), "seconds": len(audio) / sr}), flush=True)
        except Exception as err:
            print(json.dumps({"id": req.get("id"), "error": str(err)[:300]}), flush=True)


if __name__ == "__main__":
    main()
