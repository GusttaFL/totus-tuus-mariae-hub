"""Caecilia: reconhece o que e cada som (modelo CED, 527 tipos), 100% no PC.

Le uma linha JSON por arquivo no stdin ({"id", "path"}) e responde uma linha JSON por arquivo no stdout.
Uso: python -I sound-tagger.py <pasta do modelo> <ffmpeg>
"""
import csv
import json
import os
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import onnxruntime as ort

RATE = 16000
WINDOW = 10 * RATE
FFT = 512
HOP = 160
MELS = 64
MIN_PROB = 0.08
TOP = 6
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def mel_filters():
    """Filtros triangulares no estilo Kaldi, como o modelo foi exportado."""
    def mel(f):
        return 1127.0 * np.log(1.0 + f / 700.0)
    low, high = mel(0.0), mel(8000.0)
    step = (high - low) / (MELS + 1)
    bins = mel(np.arange(FFT // 2) * RATE / FFT)
    out = np.zeros((MELS, FFT // 2 + 1), dtype=np.float32)
    for m in range(MELS):
        left, center, right = low + m * step, low + (m + 1) * step, low + (m + 2) * step
        up = (bins - left) / (center - left)
        down = (right - bins) / (right - center)
        out[m, :FFT // 2] = np.maximum(0.0, np.minimum(up, down))
    return out


FILTERS = mel_filters()
HANN = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(FFT) / (FFT - 1))).astype(np.float32)


def features(x):
    frames = max(1, (len(x) + HOP // 2) // HOP)
    pad = FFT
    padded = np.pad(x, pad, mode="symmetric" if len(x) >= pad else "constant")
    starts = pad + np.arange(frames) * HOP + HOP // 2 - FFT // 2
    chunk = padded[starts[:, None] + np.arange(FFT)] * HANN
    power = np.abs(np.fft.rfft(chunk, axis=1)) ** 2
    db = 10.0 * np.log10(np.maximum(power @ FILTERS.T, 1e-10))
    return np.maximum(db, db.max() - 120.0).T.astype(np.float32)


def decode(ffmpeg, path, seconds, start=0.0):
    args = [ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "file,pipe"]
    if start > 0:
        args += ["-ss", "%.2f" % start]
    args += ["-t", str(seconds), "-i", path, "-map", "0:a:0", "-vn", "-sn", "-dn", "-ac", "1", "-ar", str(RATE), "-f", "s16le", "pipe:1"]
    done = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          timeout=40, creationflags=NO_WINDOW)
    return np.frombuffer(done.stdout[:len(done.stdout) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768.0


def windows(ffmpeg, req):
    """Som curto: inteiro. Som longo: 3 trechos espalhados."""
    path = req["path"]
    length = float(req.get("durationSec") or 0)
    if length > 40:
        parts = [decode(ffmpeg, path, 10, length * f) for f in (0.12, 0.45, 0.75)]
    else:
        x = decode(ffmpeg, path, 30)
        parts = [x[i:i + WINDOW] for i in range(0, max(1, len(x)), WINDOW)]
    # Sobra muito curta no fim confunde o modelo
    good = [p for p in parts if len(p) >= RATE // 20]
    if len(good) > 1:
        good = [p for p in good if len(p) >= RATE] or good[:1]
    return good


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    model_dir, ffmpeg = sys.argv[1], sys.argv[2]
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = max(1, min(2, (os.cpu_count() or 2) // 4))
    # So CPU: a placa de video fica livre para o Premiere
    session = ort.InferenceSession(os.path.join(model_dir, "model.onnx"), opts, providers=["CPUExecutionProvider"])
    with open(os.path.join(model_dir, "class_labels_indices.csv"), encoding="utf-8") as fh:
        labels = [row["display_name"] for row in csv.DictReader(fh)]

    lock = threading.Lock()

    def say(obj):
        with lock:
            sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
            sys.stdout.flush()

    def work(req):
        try:
            feats = [features(p) for p in windows(ffmpeg, req)]
            if not feats:
                return say({"id": req["id"], "error": "sem audio"})
            probs = np.stack([session.run(None, {"feats": f[None]})[0][0] for f in feats])
            score = 0.5 * probs.max(axis=0) + 0.5 * probs.mean(axis=0)
            best = np.argsort(-score)[:TOP]
            say({"id": req["id"], "tags": [[labels[i], round(float(score[i]), 3)] for i in best if score[i] >= MIN_PROB]})
        except Exception as err:  # um arquivo ruim nao para os outros
            say({"id": req.get("id"), "error": str(err)[:160]})

    say({"ready": True, "labels": len(labels)})
    with ThreadPoolExecutor(4) as pool:
        for line in sys.stdin:
            if line.strip():
                pool.submit(work, json.loads(line))


if __name__ == "__main__":
    main()
