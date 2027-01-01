#!/usr/bin/env python3
"""Validate a Duo Hub snapshot and stage it (plus images) for deploy.

This is a generic, parameterized helper. It does not read any personal data
source itself: point it at a snapshot JSON file that you built elsewhere.

Configuration comes from CLI flags, then environment variables:

  --snapshot / DUO_HUB_SNAPSHOT   input snapshot.json (required)
  --assets   / DUO_HUB_ASSETS     optional directory of exercise images
  --out      / DUO_HUB_OUT        output directory (default: ./staged-snapshot)
  --schema   / DUO_HUB_SCHEMA     JSON schema (default: schema/snapshot.schema.json)

The output directory receives snapshot.json and, when given, img/.
Keep the output outside version control.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--snapshot", default=os.environ.get("DUO_HUB_SNAPSHOT"))
    ap.add_argument("--assets", default=os.environ.get("DUO_HUB_ASSETS"))
    ap.add_argument("--out", default=os.environ.get("DUO_HUB_OUT", "staged-snapshot"))
    ap.add_argument("--schema", default=os.environ.get("DUO_HUB_SCHEMA", str(ROOT / "schema" / "snapshot.schema.json")))
    args = ap.parse_args()

    if not args.snapshot:
        print("Set --snapshot or DUO_HUB_SNAPSHOT.", file=sys.stderr)
        return 2
    src = Path(args.snapshot)
    if not src.is_file():
        print(f"Snapshot not found: {src}", file=sys.stderr)
        return 2

    try:
        data = json.loads(src.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        print(f"Snapshot is not valid JSON: {exc}", file=sys.stderr)
        return 1

    schema = json.loads(Path(args.schema).read_text(encoding="utf-8"))
    try:
        import jsonschema  # optional
    except ImportError:
        jsonschema = None
    if jsonschema is not None:
        validator = jsonschema.Draft202012Validator(schema)
        errors = sorted(validator.iter_errors(data), key=lambda e: list(e.path))
        if errors:
            for err in errors:
                where = "/".join(str(p) for p in err.path) or "<root>"
                print(f"schema error at {where}: {err.message}", file=sys.stderr)
            return 1
    else:
        # Minimal structural check when the jsonschema package is not installed.
        missing = [k for k in ("schemaVersion", "generatedAt", "today", "schedule", "money", "config") if k not in data]
        if missing or data.get("schemaVersion") != 1:
            print(f"Snapshot failed the basic check. Missing: {missing or 'none'}; schemaVersion must be 1.", file=sys.stderr)
            return 1
        print("note: install jsonschema for full schema validation; ran the basic structural check.")

    for account in data.get("money", {}).get("accounts", []) or []:
        last4 = account.get("last4")
        if last4 is not None and (not isinstance(last4, str) or len(last4) != 4 or not last4.isdigit()):
            print("Account last4 must be exactly four digits or null.", file=sys.stderr)
            return 1

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, out / "snapshot.json")
    if args.assets:
        assets = Path(args.assets)
        if not assets.is_dir():
            print(f"Assets directory not found: {assets}", file=sys.stderr)
            return 2
        dest = out / "img"
        if dest.exists():
            shutil.rmtree(dest)
        shutil.copytree(assets, dest)
    print(f"Staged snapshot in {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
