#!/usr/bin/env python3
# Copyright (c) Thanh Duy-Steve Author (@thanhduykx) - original contributions. https://github.com/thanhduykx
"""
Builds compact Vietnamese and English word-chain dictionaries and extension icons
for the dautri.com Nối Từ Chrome Extension.
"""

from __future__ import annotations

import json
import math
import os
import re
import struct
import unicodedata
import urllib.request
import zlib
from collections import defaultdict
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
ICONS_DIR = ROOT_DIR / "icons"

VI_UNDERTHESEA_URL = (
    "https://raw.githubusercontent.com/undertheseanlp/dictionary/master/dictionary/words.txt"
)
VI_VIET74K_URL = (
    "https://raw.githubusercontent.com/duyet/vietnamese-wordlist/master/Viet74K.txt"
)
EN_GOOGLE10K_URL = (
    "https://raw.githubusercontent.com/first20hours/google-10000-english/master/google-10000-english-no-swears.txt"
)
EN_POPULAR_URL = (
    "https://raw.githubusercontent.com/dolph/dictionary/master/popular.txt"
)
EN_ENABLE1_URL = (
    "https://raw.githubusercontent.com/dolph/dictionary/master/enable1.txt"
)

VI_SYLLABLE_RE = re.compile(
    r"^[abcdeghiklmnopqrstuvxyàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]{1,7}$"
)
EN_WORD_RE = re.compile(r"^[a-z]{3,14}$")

OA_OE_UY_MAP = {
    "oà": "òa",
    "oá": "óa",
    "oả": "ỏa",
    "oã": "õa",
    "oạ": "ọa",
    "oè": "òe",
    "oé": "óe",
    "oẻ": "ỏe",
    "oẽ": "õe",
    "oẹ": "ọe",
}

UY_MAP = {
    "uỳ": "ùy",
    "uý": "úy",
    "uỷ": "ủy",
    "uỹ": "ũy",
    "uỵ": "ụy",
}

QUY_MAP = {
    "qùy": "quỳ",
    "qúy": "quý",
    "qủy": "quỷ",
    "qũy": "quỹ",
    "qụy": "quỵ",
}


def normalize_vi_tone(syllable: str) -> str:
    """Canonicalize Vietnamese old/new tone placement (e.g. hoà <-> hòa, thuỷ <-> thủy)."""
    s = unicodedata.normalize("NFC", syllable).strip().lower()
    for src, dst in OA_OE_UY_MAP.items():
        if src in s:
            s = s.replace(src, dst)
    for src, dst in QUY_MAP.items():
        if src in s:
            s = s.replace(src, dst)
    if not s.startswith("qu"):
        for src, dst in UY_MAP.items():
            if src in s:
                s = s.replace(src, dst)
    return s


def fetch_text(url: str) -> str:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "dautri-auto-extension-builder/1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8", errors="replace")


def build_vi_dictionary() -> dict[str, list[str]]:
    print("Downloading Vietnamese dictionary...")
    raw_entries: list[tuple[str, list[str]]] = []
    try:
        content = fetch_text(VI_UNDERTHESEA_URL)
        for line in content.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            text = obj.get("text", "")
            sources = obj.get("source", [])
            if isinstance(text, str) and isinstance(sources, list):
                raw_entries.append((text, sources))
    except Exception as exc:
        print(f"Underthesea download failed ({exc}), falling back to Viet74K...")
        content = fetch_text(VI_VIET74K_URL)
        for line in content.splitlines():
            text = line.strip()
            if text:
                raw_entries.append((text, ["viet74k"]))

    # Deduplicate by canonical (s1, s2), keeping the highest-priority spelling.
    best_pairs: dict[tuple[str, str], tuple[int, str, str]] = {}

    for raw_text, sources in raw_entries:
        nfc = unicodedata.normalize("NFC", raw_text).strip()
        # Exclude proper nouns / capitalized entries
        if not nfc or nfc != nfc.lower():
            continue
        parts = nfc.split(" ")
        if len(parts) != 2:
            continue
        s1, s2 = parts
        if not VI_SYLLABLE_RE.match(s1) or not VI_SYLLABLE_RE.match(s2):
            continue
        # Reject meaningless single-letter consonants or invalid repeat noise
        if len(s1) == 1 and s1 not in {"a", "à", "á", "ả", "ã", "ạ", "e", "ê", "i", "í", "o", "ô", "ơ", "u", "ư", "y", "ý"}:
            continue
        if len(s2) == 1 and s2 not in {"a", "à", "á", "ả", "ã", "ạ", "e", "ê", "i", "í", "o", "ô", "ơ", "u", "ư", "y", "ý"}:
            continue

        k1 = normalize_vi_tone(s1)
        k2 = normalize_vi_tone(s2)

        has_tudientv = "tudientv" in sources
        has_wikt = "wiktionary" in sources
        src_count = len(sources)
        if has_tudientv and src_count >= 3:
            rank = 0
        elif has_tudientv and src_count >= 2:
            rank = 1
        elif has_tudientv:
            rank = 2
        elif src_count >= 2 or has_wikt:
            rank = 3
        else:
            rank = 4

        # Slight preference for canonical spelling if same rank
        is_canonical = 0 if s2 == k2 else 1
        score = rank * 10 + is_canonical

        pair_key = (k1, k2)
        prev = best_pairs.get(pair_key)
        if prev is None or score < prev[0]:
            best_pairs[pair_key] = (score, s1, s2)

    grouped_t1: dict[str, list[tuple[int, str]]] = defaultdict(list)
    grouped_t2: dict[str, list[tuple[int, str]]] = defaultdict(list)

    for (k1, _k2), (score, _s1, s2) in best_pairs.items():
        if score < 40:
            grouped_t1[k1].append((score, s2))
        else:
            grouped_t2[k1].append((score, s2))

    result: dict[str, list[str]] = {}
    all_keys = sorted(set(grouped_t1.keys()) | set(grouped_t2.keys()))
    total_t1 = 0
    total_t2 = 0
    for k in all_keys:
        t1_items = sorted(grouped_t1.get(k, []), key=lambda x: (x[0], x[1]))
        t2_items = sorted(grouped_t2.get(k, []), key=lambda x: (x[0], x[1]))
        t1_words = [w for _, w in t1_items]
        t2_words = [w for _, w in t2_items]
        total_t1 += len(t1_words)
        total_t2 += len(t2_words)
        result[k] = [" ".join(t1_words), " ".join(t2_words)]

    print(f"Vietnamese dict ready: {len(result)} heads, {total_t1} Tier-1 pairs, {total_t2} Tier-2 pairs.")
    return result


def build_en_dictionary() -> dict[str, list[str]]:
    print("Downloading English dictionaries...")
    google_raw = fetch_text(EN_GOOGLE10K_URL).splitlines()
    popular_raw = fetch_text(EN_POPULAR_URL).splitlines()
    enable1_raw = fetch_text(EN_ENABLE1_URL).splitlines()

    enable1_set = {
        w.strip().lower()
        for w in enable1_raw
        if EN_WORD_RE.match(w.strip().lower())
    }
    google_rank: dict[str, int] = {}
    for idx, line in enumerate(google_raw):
        w = line.strip().lower()
        if w in enable1_set and w not in google_rank:
            google_rank[w] = idx

    popular_set = {
        w.strip().lower()
        for w in popular_raw
        if w.strip().lower() in enable1_set
    }

    # Add top google words that are in enable1 into Tier 1 as well
    tier1_set = popular_set | {w for w, r in google_rank.items() if r < 8000}

    def tier1_sort_key(w: str) -> tuple[int, int, str]:
        gr = google_rank.get(w, 999999)
        len_penalty = 0 if 4 <= len(w) <= 8 else (1 if len(w) == 3 else 2)
        return (gr, len_penalty, w)

    tier1_by_letter: dict[str, list[str]] = defaultdict(list)
    tier1_by_prefix2: dict[str, list[str]] = defaultdict(list)
    for w in tier1_set:
        tier1_by_letter[w[0]].append(w)
        tier1_by_prefix2[w[:2]].append(w)

    # Supplement rare 2-letter prefixes from enable1 so 2-letter mode never starves
    enable1_by_prefix2: dict[str, list[str]] = defaultdict(list)
    for w in enable1_set:
        if w not in tier1_set:
            enable1_by_prefix2[w[:2]].append(w)

    tier2_by_letter: dict[str, list[str]] = defaultdict(list)
    for p2, candidates in enable1_by_prefix2.items():
        t1_count = len(tier1_by_prefix2.get(p2, []))
        need = max(0, 30 - t1_count)
        if need == 0:
            # Still include top short-medium extras if prefix is moderately small
            if t1_count < 60:
                need = 15
            else:
                continue
        candidates.sort(key=lambda w: (0 if 4 <= len(w) <= 8 else 1, len(w), w))
        for w in candidates[:need]:
            tier2_by_letter[w[0]].append(w)

    result: dict[str, list[str]] = {}
    total_t1 = 0
    total_t2 = 0
    for ch in "abcdefghijklmnopqrstuvwxyz":
        t1 = sorted(tier1_by_letter.get(ch, []), key=tier1_sort_key)
        t2 = sorted(tier2_by_letter.get(ch, []), key=lambda w: (0 if 4 <= len(w) <= 8 else 1, len(w), w))
        total_t1 += len(t1)
        total_t2 += len(t2)
        result[ch] = [" ".join(t1), " ".join(t2)]

    print(f"English dict ready: {total_t1} Tier-1 words, {total_t2} Tier-2 words.")
    return result


def write_png(path: Path, width: int, height: int, rgba_bytes: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw_rows = bytearray()
    stride = width * 4
    for y in range(height):
        raw_rows.append(0)
        raw_rows.extend(rgba_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    path.write_bytes(png)


def render_icon(size: int) -> bytes:
    """Render a crisp rounded-tile teal+gold 'Đ' icon with anti-aliased edges."""
    buf = bytearray(size * size * 4)
    cx = (size - 1) / 2.0
    cy = (size - 1) / 2.0
    radius = size * 0.22
    half = size * 0.45

    def clamp01(v: float) -> float:
        return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)

    def rounded_rect_sdf(x: float, y: float, w: float, h: float, r: float) -> float:
        dx = abs(x - cx) - (w - r)
        dy = abs(y - cy) - (h - r)
        ox = max(dx, 0.0)
        oy = max(dy, 0.0)
        return math.hypot(ox, oy) + min(max(dx, dy), 0.0) - r

    # Draw stylized chain link / 'Đ' tile glyph using normalized coordinates [-1, 1]
    for py in range(size):
        for px in range(size):
            dist = rounded_rect_sdf(px, py, half, half, radius)
            alpha = clamp01(0.5 - dist)
            if alpha <= 0.0:
                continue

            u = (px - cx) / half
            v = (py - cy) / half

            # Gradient background: deep slate-teal (#0f2936 -> #155e75)
            t = clamp01((u + v + 2.0) / 4.0)
            r = 14 + t * 14
            g = 52 + t * 76
            b = 72 + t * 88

            # Inner subtle gold border
            if -size * 0.08 < dist < -size * 0.01:
                r, g, b = 94, 200, 229

            # Stylized link / 'D' + bar glyph in crisp off-white / gold
            in_glyph = False
            in_accent = False

            # Left vertical stem of 'Đ'
            if -0.44 <= u <= -0.24 and -0.48 <= v <= 0.48:
                in_glyph = True
            # Horizontal crossbar of 'Đ'
            if -0.60 <= u <= -0.06 and -0.08 <= v <= 0.08:
                in_accent = True
            # Right D-curve
            if -0.26 <= u <= 0.48 and -0.48 <= v <= 0.48:
                ell_x = (u + 0.24) / 0.70
                ell_y = v / 0.48
                d_ell = math.hypot(ell_x, ell_y)
                if 0.60 <= d_ell <= 1.0 and u >= -0.24:
                    in_glyph = True

            if in_accent:
                r, g, b = 250, 204, 21
            elif in_glyph:
                r, g, b = 248, 250, 252

            idx = (py * size + px) * 4
            buf[idx] = int(round(r))
            buf[idx + 1] = int(round(g))
            buf[idx + 2] = int(round(b))
            buf[idx + 3] = int(round(alpha * 255))

    return bytes(buf)


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    ICONS_DIR.mkdir(parents=True, exist_ok=True)

    vi_dict = build_vi_dictionary()
    vi_path = DATA_DIR / "vi_dict.js"
    vi_path.write_text(
        "// Auto-generated Vietnamese 2-syllable compound dictionary for dautri.com\n"
        "globalThis.__DAUTRI_VI_DICT__ = "
        + json.dumps(vi_dict, ensure_ascii=False, separators=(",", ":"))
        + ";\n",
        encoding="utf-8",
    )

    en_dict = build_en_dictionary()
    en_path = DATA_DIR / "en_dict.js"
    en_path.write_text(
        "// Auto-generated English word-chain dictionary for dautri.com\n"
        "globalThis.__DAUTRI_EN_DICT__ = "
        + json.dumps(en_dict, ensure_ascii=True, separators=(",", ":"))
        + ";\n",
        encoding="utf-8",
    )

    for sz in (16, 48, 128):
        write_png(ICONS_DIR / f"icon{sz}.png", sz, sz, render_icon(sz))

    print(
        f"Generated:\n"
        f"  {vi_path} ({vi_path.stat().st_size / 1024:.1f} KB)\n"
        f"  {en_path} ({en_path.stat().st_size / 1024:.1f} KB)\n"
        f"  icons: 16, 48, 128"
    )


if __name__ == "__main__":
    main()
