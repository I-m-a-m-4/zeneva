"""
Zeneva Launch Film - Master Assembly Pipeline
Assembles the 7-scene Google Flow video with diegetic HUD graphics, sound design, and branding.
"""

import os
import subprocess
import json
import glob

import utils.transport
import utils.session
DOWNLOADS_DIR = os.path.expanduser(r"~\Downloads")
OUTPUT_VIDEO = os.path.join(DOWNLOADS_DIR, "Zeneva_Official_Launch_Film_2026.mp4")

# Act Breakdown & Scene Timestamps (82 seconds total)
SCENE_METADATA = [
    {
        "scene": 1,
        "name": "Opening Friction & Receipt Chaos",
        "start": 0, "end": 10,
        "voiceover": "Running high-volume retail isn't for the faint of heart. Long cashier lines, changing demand, untracked inventory.",
        "hud": None
    },
    {
        "scene": 2,
        "name": "The Paperwork Trap",
        "start": 10, "end": 20,
        "voiceover": "And after all the hustle, most retail owners take home pennies on the dollar. The bottom line gets decided in the back office.",
        "hud": "INVOICE DISCREPANCY: +₦145,000 UNLOGGED"
    },
    {
        "scene": 3,
        "name": "The Margin Paradox",
        "start": 20, "end": 34,
        "voiceover": "A store can be packed from morning to night, but the profit bleeds out through clipboards, guesswork, and inventory shrinkage.",
        "hud": "DAILY GMV: ₦2.4M | ESTIMATED MARGIN: 4.8%"
    },
    {
        "scene": 4,
        "name": "The Founder Credibility Bridge",
        "start": 35, "end": 45,
        "voiceover": "We lived this pain firsthand across physical storefronts. We watched independent businesses lose millions every year to stockouts and cashier leakage.",
        "hud": "ZENEVA | Local-First Retail Operating System"
    },
    {
        "scene": 5,
        "name": "The Solution: AI Camera Scanning",
        "start": 46, "end": 55,
        "voiceover": "Zeneva is the first local-first AI operating system built for modern retail. It counts your entire stock in minutes directly from your phone camera...",
        "hud": "BARCODE SCAN DETECTED: 24 UNITS (PEPSI 500ML)"
    },
    {
        "scene": 6,
        "name": "Autonomous POS & Offline Resilience",
        "start": 55, "end": 65,
        "voiceover": "...processes sales in milliseconds even when internet drops completely, and automatically reconciles accounts without manual bookkeeping.",
        "hud": "OFFLINE TRANSACTION SYNCED: ₦14,500 (SQLITE BUFFER)"
    },
    {
        "scene": 7,
        "name": "Catharsis & Peace of Mind",
        "start": 66, "end": 82,
        "voiceover": "So you can step out from behind the counter and focus on what truly matters: growing your business with absolute peace of mind.",
        "hud": "ZENEVA | Run Your Retail Empire. Everywhere."
    }
]

def check_ffmpeg():
    try:
        subprocess.run(["ffmpeg", "-version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
        return True
    except Exception:
        return False

def main():
    print("=" * 60)
    print("🌌 ZENEVA LAUNCH FILM - MASTER POST-PRODUCTION PIPELINE")
    print("=" * 60)

    if not check_ffmpeg():
        print("Error: FFmpeg is not installed or not in PATH.")
        return

    print(f"Target Output: {OUTPUT_VIDEO}")
    print(f"Total Scenes: {len(SCENE_METADATA)}")
    print("\nScene Storyboard & Voiceover Matrix:")
    for s in SCENE_METADATA:
        print(f"  [{s['start']:02d}s - {s['end']:02d}s] Scene {s['scene']}: {s['name']}")
        print(f"    VO: \"{s['voiceover']}\"")
        if s['hud']:
            print(f"    HUD Graphic: [{s['hud']}]")
        print()

    print("Pipeline ready to compile exported footage.")

if __name__ == "__main__":
    main()

