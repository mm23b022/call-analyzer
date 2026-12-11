"""
Builds the SAMPLE call recordings and their ground-truth transcripts.

All voices are synthetic (Kokoro TTS, offline). These are not real calls.

Usage:
  pip install kokoro-onnx soundfile numpy
  python scripts/generate_samples.py --model kokoro-v1.0.int8.onnx --voices voices-v1.0.bin
Needs ffmpeg on PATH (used to make the audio sound like a phone line).
"""
import argparse, json, os, subprocess, tempfile
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLES = os.path.join(ROOT, "samples")


def phone_filter(src, dst, poor=False, cut_at=None):
    noise = "0.02" if not poor else "0.09"
    af = "highpass=f=300,lowpass=f=3400,aresample=8000,aresample=16000"
    if poor:
        af += ",acrusher=bits=8:mix=0.25,volume=0.8"
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error", "-i", src,
        "-f", "lavfi", "-i", f"anoisesrc=color=brown:amplitude={noise}:sample_rate=16000",
        "-filter_complex", f"[0:a]{af}[v];[v][1:a]amix=inputs=2:duration=first:normalize=0[out]",
        "-map", "[out]", "-ac", "1", "-ar", "16000",
    ]
    if cut_at:
        cmd += ["-t", f"{cut_at:.2f}"]
    subprocess.run(cmd + [dst], check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--voices", required=True)
    ap.add_argument("--only", default="", help="comma-separated sample ids to (re)build; others keep their audio")
    args = ap.parse_args()
    k = Kokoro(args.model, args.voices)
    scripts = json.load(open(os.path.join(SAMPLES, "scripts.json")))
    rng = np.random.default_rng(1042)
    index = []
    only = set(filter(None, args.only.split(",")))
    for sc in scripts:
        if only and sc["id"] not in only:
            meta = json.load(open(os.path.join(SAMPLES, f"{sc['id']}.json")))
            meta.update({k2: sc.get(k2) for k2 in ("id", "title", "language", "expected", "summary", "booking", "expectedRootCauses", "expectedSuggestion", "expectedActual", "expectedPenaltyStatus")})
            json.dump(meta, open(os.path.join(SAMPLES, f"{sc['id']}.json"), "w"), ensure_ascii=False, indent=2)
            index.append({k2: meta.get(k2) for k2 in ("id", "title", "language", "expected", "summary", "durationSec", "booking", "expectedRootCauses")})
            continue
        sr = 24000
        audio = np.zeros(int(sr * 0.6), dtype=np.float32)
        segments = []
        poor = sc.get("poor", False)
        for i, (role, text) in enumerate(sc["lines"]):
            speed = 1.05 if role == "DRIVER" else 1.0
            s, sr = k.create(text, voice=sc["voices"][role], speed=speed, lang="en-us")
            s = s.astype(np.float32) * (0.9 if role == "DRIVER" else 0.75)
            gap = rng.uniform(0.25, 0.6)
            start_idx = len(audio) + int(gap * sr)
            if poor and i > 0:
                # overlapping speech: the next speaker starts before the other finishes
                start_idx = len(audio) - int(rng.uniform(0.3, 0.7) * sr)
                # random dropouts
                for _ in range(2):
                    a = rng.integers(0, len(s) - 2000)
                    s[a:a + int(sr * 0.25)] *= 0.05
            end_idx = start_idx + len(s)
            if end_idx > len(audio):
                audio = np.concatenate([audio, np.zeros(end_idx - len(audio), dtype=np.float32)])
            audio[start_idx:end_idx] += s
            segments.append({
                "start": round(start_idx / sr, 2),
                "end": round(end_idx / sr, 2),
                "role": role,
                "text": text,
            })
        audio = np.concatenate([audio, np.zeros(int(sr * 0.5), dtype=np.float32)])
        audio = np.clip(audio, -1, 1)
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            sf.write(tmp.name, audio, sr)
            cut = None
            if poor:
                # call drops in the middle of the last line
                last = segments[-1]
                cut = last["start"] + (last["end"] - last["start"]) * 0.55
                last["end"] = round(cut, 2)
                last["text"] = last["text"].rsplit(" ", 1)[0] + " —"
            out = os.path.join(SAMPLES, f"{sc['id']}.mp3")
            wav = tmp.name + ".phone.wav"
            phone_filter(tmp.name, wav, poor=poor, cut_at=cut)
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-ac", "1", "-b:a", "48k", out], check=True)
            dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out]).decode().strip())
            os.unlink(tmp.name)
            os.unlink(wav)
        meta = {k2: sc[k2] for k2 in ("id", "title", "language", "expected", "summary")}
        meta.update({k2: sc.get(k2) for k2 in ("booking", "expectedRootCauses", "expectedSuggestion", "expectedActual", "expectedPenaltyStatus")})
        meta.update({
            "isSample": True,
            "audioFile": f"{sc['id']}.mp3",
            "durationSec": round(dur, 2),
            "note": "SAMPLE DATA: synthetic voices reading a written script. Not a real call.",
            "transcript": {"language": sc["language"], "segments": segments, "quality": {"overall": "poor" if poor else "good", "notes": ["Overlapping speech", "Call drops before the end"] if poor else []}},
        })
        json.dump(meta, open(os.path.join(SAMPLES, f"{sc['id']}.json"), "w"), ensure_ascii=False, indent=2)
        index.append({k2: meta[k2] for k2 in ("id", "title", "language", "expected", "summary", "durationSec", "booking", "expectedRootCauses")})
        print(sc["id"], round(dur, 1), "s")
    json.dump(index, open(os.path.join(SAMPLES, "index.json"), "w"), ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
