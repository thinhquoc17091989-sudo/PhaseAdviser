"""Voice for the recorded demo video (PhaseAdviser.mp4), in the slides' voice.

Usage:
  python make_demo_voice.py --model kokoro-v1.0.onnx --voices voices-v1.0.bin --length 297.2

Reads narration-demo.json next to this file: the slide clips (slide-N.wav, made by make_voice.py)
at their seconds in the video, and new lines with the second each starts at and the room it has
before the next scene. A line longer than its room is spoken a little faster (up to 1.2x).
Writes demo-line-N.wav per line and demo-narration.wav: the whole track, as long as the video.
"""
import argparse
import json
import pathlib

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = pathlib.Path(__file__).resolve().parent
MAX_SPEED = 1.2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--voices", required=True)
    ap.add_argument("--length", type=float, required=True, help="the video's length in seconds")
    ap.add_argument("--plan", default="narration-demo.json")
    ap.add_argument("--out", default="demo-narration.wav")
    args = ap.parse_args()

    plan = json.loads((HERE / args.plan).read_text(encoding="utf-8"))
    tts = Kokoro(args.model, args.voices)
    rate = 24000
    track = np.zeros(int(args.length * rate), dtype=np.float32)
    spans = []

    def place(audio, at, name):
        start = int(at * rate)
        end = min(len(track), start + len(audio))
        track[start:end] += audio[: end - start]
        spans.append((at, at + len(audio) / rate, name))

    for s in plan["slides"]:
        audio, r = sf.read(HERE / s["file"], dtype="float32")
        assert r == rate, f"{s['file']} is {r} Hz"
        place(audio, s["at"], s["file"])

    for i, line in enumerate(plan["lines"], 1):
        # a line may ask to be spoken slower (the opening slides felt rushed at 1.0)
        base = float(line.get("speed", 1.0))
        speed = base
        audio, _ = tts.create(line["text"], voice=plan["voice"], speed=speed, lang="en-us")
        if len(audio) / rate > line["room"]:
            speed = min(MAX_SPEED, base * (len(audio) / rate) / line["room"] * 1.02)
            audio, _ = tts.create(line["text"], voice=plan["voice"], speed=speed, lang="en-us")
        secs = len(audio) / rate
        sf.write(HERE / f"demo-line-{i}.wav", audio, rate)
        flag = "  <-- still too long, shorten it" if secs > line["room"] else ""
        print(f"line {i:2}: {line['at']:6.1f} s  {secs:4.1f} of {line['room']} s  speed {speed:.2f}{flag}")
        place(audio, line["at"], f"line {i}")

    spans.sort()
    for a, b in zip(spans, spans[1:]):
        if b[0] < a[1]:
            print(f"OVERLAP: {a[2]} ends {a[1]:.1f} s, {b[2]} starts {b[0]:.1f} s")
    sf.write(HERE / args.out, np.clip(track, -1, 1), rate)
    print(f"{args.out}: {args.length} s")


if __name__ == "__main__":
    main()
