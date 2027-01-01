#!/usr/bin/env python3
"""Fill schedule block `title` and `detail` in a Duo Hub snapshot (schema v2).

Generic helper. It reads and writes only the files you name; it has no built-in paths.

  scripts/schedule_details.py --snapshot IN.json --out OUT.json [--details DETAILS.json]

Environment fallbacks: DUO_HUB_SNAPSHOT, DUO_HUB_OUT, DUO_HUB_SCHEDULE_DETAILS.

For each schedule block:
  * If a details file is given, and it maps "<date> <start>" or "<start>|<label>" to
    {"title": ..., "detail": ...}, those values are used.
  * Otherwise `title` is derived from `label`: the text before the first " · ", ":" or " - ",
    trimmed to about 24 characters.
  * `detail` falls back to the full `label`.
  * Phrases such as "details below" or "see above" are removed from the detail text,
    because the detail is shown inline.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

REF = re.compile(
    r"(?:\b(?:full\s+)?details?\s+(?:are\s+|is\s+)?(?:listed\s+|shown\s+|described\s+)?(?:below|above)"
    r"|\bsee\s+(?:the\s+)?(?:details?\s+)?(?:below|above)"
    r"|\b(?:listed|shown|described)\s+(?:below|above)"
    r"|\(\s*(?:below|above)\s*\))",
    re.I,
)


def squash(text: str) -> str:
    return " ".join((text or "").split())


def clean_reference(text: str) -> str:
    t = re.sub(r"\s*\([^()]*" + REF.pattern + r"[^()]*\)", "", text or "", flags=re.I)
    t = re.sub(r"\s*[:·,;—-]?\s*" + REF.pattern, "", t, flags=re.I)
    t = re.sub(r"\s*·\s*·\s*", " · ", t)
    return squash(t).strip(" ·,;:")


def short_title(label: str, limit: int = 24) -> str:
    head = re.split(r"\s+·\s+|:|\s+-\s+", squash(label), maxsplit=1)[0].strip()
    if len(head) <= limit:
        return head
    cut = head[:limit].rsplit(" ", 1)[0]
    return (cut or head[:limit]).rstrip(" ,;:")


def fill(snapshot: dict, details: dict) -> int:
    changed = 0
    for day in snapshot.get("schedule", {}).get("days", []) or []:
        date = day.get("date", "")
        for block in day.get("blocks", []) or []:
            label = block.get("label", "")
            start = block.get("start", "")
            extra = details.get(f"{date} {start}") or details.get(f"{start}|{label}") or {}
            title = block.get("title") or extra.get("title") or short_title(label)
            detail = block.get("detail") or extra.get("detail") or label
            detail = clean_reference(detail)
            if block.get("title") != title or block.get("detail") != detail:
                changed += 1
            block["title"] = title
            block["detail"] = detail
    return changed


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--snapshot", default=os.environ.get("DUO_HUB_SNAPSHOT"))
    ap.add_argument("--out", default=os.environ.get("DUO_HUB_OUT"))
    ap.add_argument("--details", default=os.environ.get("DUO_HUB_SCHEDULE_DETAILS"))
    args = ap.parse_args()
    if not args.snapshot or not args.out:
        print("Set --snapshot and --out (or DUO_HUB_SNAPSHOT and DUO_HUB_OUT).", file=sys.stderr)
        return 2
    with open(args.snapshot, encoding="utf-8") as f:
        snapshot = json.load(f)
    details = {}
    if args.details:
        with open(args.details, encoding="utf-8") as f:
            details = json.load(f)
    changed = fill(snapshot, details)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(snapshot, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"Updated {changed} schedule block(s); wrote {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
