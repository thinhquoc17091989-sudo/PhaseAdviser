"""Make the narration for video-slides-lessons.html with Kokoro (open source, runs offline).

Usage:
  python make_voice.py --model kokoro-v1.0.onnx --voices voices-v1.0.bin [--voice af_heart] [--out .]

Reads narration.json next to this file. Writes one WAV per slide (slide-1.wav ...) and
narration.wav: all clips placed at their slide's start time, so it lines up with the slides
played from the start. A clip that would run past its slide is spoken a little faster (up to 1.25x).
"""
import argparse
import json
import pathlib

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = pathlib.Path(__file__).resolve().parent
MAX_SPEED = 1.25
TAIL = 0.8  # seconds of quiet kept at the end of each slide


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--voices", required=True)
    ap.add_argument("--voice")
    ap.add_argument("--out", default=str(HERE))
    args = ap.parse_args()

    plan = json.loads((HERE / "narration.json").read_text(encoding="utf-8"))
    voice = args.voice or plan["voice"]
    lead = float(plan.get("lead_in_seconds", 0.6))
    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    tts = Kokoro(args.model, args.voices)

    clips, rate = [], None
    for s in plan["slides"]:
        room = s["seconds"] - lead - TAIL
        speed = 1.0
        audio, rate = tts.create(s["text"], voice=voice, speed=speed, lang="en-us")
        if len(audio) / rate > room:
            speed = min(MAX_SPEED, (len(audio) / rate) / room * 1.02)
            audio, rate = tts.create(s["text"], voice=voice, speed=speed, lang="en-us")
        sf.write(out / f"slide-{s['slide']}.wav", audio, rate)
        secs = len(audio) / rate
        clips.append((s, audio, speed, secs))
        flag = "  <-- still too long, shorten the text" if secs > room else ""
        print(f"slide {s['slide']}: {secs:5.1f} s of {s['seconds']} s, speed {speed:.2f}{flag}")

    total = sum(s["seconds"] for s in plan["slides"])
    track = np.zeros(int(total * rate), dtype=np.float32)
    at = 0.0
    for s, audio, _, _ in clips:
        start = int((at + lead) * rate)
        end = min(len(track), start + len(audio))
        track[start:end] = audio[: end - start]
        at += s["seconds"]
    sf.write(out / "narration.wav", track, rate)
    print(f"narration.wav: {total} s, voice {voice}")


if __name__ == "__main__":
    main()
