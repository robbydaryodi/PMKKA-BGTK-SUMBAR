#!/usr/bin/env python3
"""
Sinkronisasi harian rekaman Google Meet (sekolahmodelsumbar@gmail.com) -> arsip_rekaman_baseline.json.
Menarik video baru via `gdrive readonly search`, memetakan kode BOR via `rekap_bor_kombel.json`,
lalu commit & push ke GitHub jika ada rekaman baru.
"""

import argparse
import datetime
import json
import os
import re
import subprocess
import sys

REPO_DIR = "/home/bgtksumbar/PMKKA-BGTK-SUMBAR"
BASELINE_PATH = os.path.join(REPO_DIR, "arsip_rekaman_baseline.json")
BOR_PATH = os.path.join(REPO_DIR, "rekap_bor_kombel.json")
GDRIVE_BIN = "gdrive"
OWNER_EMAIL = "sekolahmodelsumbar@gmail.com"
END_DATE = datetime.date(2026, 12, 31)


def load_bor_map():
    bor_map = {}
    if not os.path.exists(BOR_PATH):
        return bor_map
    with open(BOR_PATH, "r", encoding="utf-8") as f:
        bor_list = json.load(f)
    for k in bor_list:
        for b in k.get("bor_links", []):
            bor_map[b["code"]] = f"{k['nama']} (BOR {b['nomor']})"
    return bor_map


def fmt_size(b):
    try:
        b = int(b)
    except Exception:
        return ""
    if b >= 1024**3:
        return f"{b / (1024**3):.2f} GB"
    if b >= 1024**2:
        return f"{b / (1024**2):.0f} MB"
    return f"{b / 1024:.0f} KB"


def to_wib(iso_str):
    if not iso_str:
        return "", ""
    s = iso_str.replace("Z", "+00:00")
    dt = datetime.datetime.fromisoformat(s)
    wib = dt.astimezone(datetime.timezone(datetime.timedelta(hours=7)))
    return wib.strftime("%Y-%m-%d"), wib.strftime("%H:%M")


def classify_and_clean(name, bor_map):
    m_code = re.match(r"^([a-z]{3}-[a-z]{4}-[a-z]{3})\b(.*)$", name)
    upper = name.upper()
    if "PM-KKA" in upper:
        m_k = re.match(r"^PM-KKA\s*2026\s*-\s*(.+?)\s*-\s*\d{4}/\d{2}/\d{2}", name, re.I)
        sumber = m_k.group(1).strip() if m_k else "PM-KKA Reguler"
        judul = re.sub(r"\s*-\s*Recording$", "", name, flags=re.I).strip()
        return "PM-KKA Reguler", sumber, judul
    if m_code:
        code = m_code.group(1)
        rest = m_code.group(2).strip()
        mapped = bor_map.get(code)
        if mapped:
            return "PM-KKA Reguler", mapped, f"{mapped} [{code}] {rest}".strip()
        return "Lainnya", f"Room {code}", name
    if any(k in upper for k in ["HGN", "KLINIK", "APRESIASI"]):
        judul = re.sub(r"\s*-\s*Recording$", "", name, flags=re.I).strip()
        return "HGN / Klinik", "HGN / Klinik Pendampingan", judul
    if any(k in upper for k in ["PENDAMPINGAN", "SEKOLAH MODEL", "SMK", "SMAN", "SMP", "SD", "TK", "SLB"]):
        judul = re.sub(r"\s*-\s*Recording$", "", name, flags=re.I).strip()
        return "Sekolah Model", "Sekolah Model", judul
    judul = re.sub(r"\s*-\s*Recording$", "", name, flags=re.I).strip()
    return "Lainnya", "BGTK Sumbar", judul


def search_window(start_dt, end_dt):
    cmd = [
        GDRIVE_BIN,
        "readonly",
        "search",
        "--owner",
        OWNER_EMAIL,
        "--modified-after",
        start_dt.strftime("%Y-%m-%dT%H:%M:%S"),
        "--modified-before",
        end_dt.strftime("%Y-%m-%dT%H:%M:%S"),
        "--max",
        "100",
        "--json",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"gdrive search error: {res.stderr}")
    data = json.loads(res.stdout) if res.stdout.strip() else []
    return data if isinstance(data, list) else data.get("files", [])


def collect_videos(start_dt, end_dt):
    items = search_window(start_dt, end_dt)
    if len(items) >= 100 and (end_dt - start_dt).total_seconds() > 3600:
        mid = start_dt + (end_dt - start_dt) / 2
        return collect_videos(start_dt, mid) + collect_videos(mid, end_dt)
    return [x for x in items if "video/" in (x.get("mimeType") or "")]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="Jangan commit/push ke GitHub")
    parser.add_argument("--days", type=int, default=5, help="Rentang hari ke belakang untuk dicek")
    args = parser.parse_args()

    today = datetime.date.today()
    if today > END_DATE:
        print(f"Melewati batas akhir {END_DATE}. Tidak menjalankan update.")
        return 0

    with open(BASELINE_PATH, "r", encoding="utf-8") as f:
        records = json.load(f)

    existing_ids = {r["id"]: r for r in records if r.get("id")}
    bor_map = load_bor_map()

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    start_utc = now_utc - datetime.timedelta(days=args.days)
    vids = collect_videos(start_utc, now_utc + datetime.timedelta(hours=1))

    added = 0
    for v in vids:
        vid_id = v.get("id")
        if not vid_id or vid_id in existing_ids:
            continue
        name = v.get("name", "Rekaman GMeet")
        tgl, jam = to_wib(v.get("createdTime") or v.get("modifiedTime"))
        kat, sumber, judul = classify_and_clean(name, bor_map)
        rec = {
            "id": vid_id,
            "judul": judul,
            "tanggal": tgl,
            "jam": jam,
            "kategori": kat,
            "sumber": sumber,
            "ukuran": fmt_size(v.get("size")),
            "link": f"https://drive.google.com/file/d/{vid_id}/view",
        }
        existing_ids[vid_id] = rec
        added += 1

    print(f"Checked {len(vids)} recent videos, newly added: {added}, total: {len(existing_ids)}")
    if added == 0:
        return 0

    if args.dry_run:
        print("Dry-run: tidak menulis file atau push.")
        return 0

    updated = sorted(existing_ids.values(), key=lambda x: (x.get("tanggal", ""), x.get("jam", "")), reverse=True)
    with open(BASELINE_PATH, "w", encoding="utf-8") as f:
        json.dump(updated, f, ensure_ascii=False, separators=(",", ":"))

    subprocess.run(["git", "-C", REPO_DIR, "add", "arsip_rekaman_baseline.json"], check=True)
    msg = f"Auto-update arsip rekaman (+{added} video, total {len(updated)}) [{today.isoformat()}]"
    subprocess.run(["git", "-C", REPO_DIR, "commit", "-m", msg], check=True)
    subprocess.run(["git", "-C", REPO_DIR, "push", "origin", "main"], check=True)
    print("Berhasil commit & push ke origin main.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
