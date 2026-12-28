"""Derive browser-specific assets from the same reviewed MV3 sources."""

import json
from pathlib import Path

FIREFOX_ID = "pulse-signals@versoxbt.github.io"


def firefox_files(chromium):
    """Return a new mapping of paths to bytes, leaving Chromium files untouched."""
    files = dict(chromium)
    manifest = json.loads(files["manifest.json"])
    if manifest["background"] != {"service_worker": "background.js"}:
        raise ValueError("Review the background entry point before packaging Firefox")
    if set(manifest["permissions"]) != {"storage", "offscreen", "sidePanel"}:
        raise ValueError("Review new Chromium permissions before packaging Firefox")
    manifest.pop("minimum_chrome_version")
    manifest["permissions"] = ["storage"]
    manifest["background"] = {"page": "background.html", "persistent": False}
    manifest["sidebar_action"] = {
        "default_panel": manifest.pop("side_panel")["default_path"],
        "default_title": manifest["action"]["default_title"],
        "default_icon": manifest["action"]["default_icon"],
        "open_at_install": False,
    }
    manifest["browser_specific_settings"] = {"gecko": {
        "id": FIREFOX_ID,
        "strict_min_version": "140.0",
        # Public token identifiers in history queries and confirmed tracker
        # changes go to Axiom. No analytics or developer-operated endpoint.
        "data_collection_permissions": {"required": ["websiteContent"]},
    }}
    for name in ("offscreen.html", "offscreen.js"):
        del files[name]
    scripts = ["settings.js", "card-history.js", "updates.js", "presets.js", "audio.js", "background.js"]
    if any(name not in files for name in scripts):
        raise ValueError("Missing Firefox background dependency")
    tags = "\n".join(f'<script src="{name}"></script>' for name in scripts)
    files["background.html"] = (
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
        '<title>Lurk</title></head>\n<body>\n' + tags + '\n</body></html>\n'
    ).encode()
    files["manifest.json"] = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode()
    return files


def opera_files(chromium):
    """Opera implements sidebar_action, but uses Chromium's offscreen audio."""
    files = dict(chromium)
    manifest = json.loads(files["manifest.json"])
    manifest["permissions"].remove("sidePanel")
    manifest["sidebar_action"] = {
        "default_panel": manifest.pop("side_panel")["default_path"],
        "default_title": manifest["action"]["default_title"],
        "default_icon": "icons/32.png",
    }
    files["manifest.json"] = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode()
    return files

def overlays(root, chromium, *, write=False):
    # Keep the no-Python installation path in sync with the packaged files.
    for name, convert in (("firefox", firefox_files), ("opera", opera_files)):
        folder = root / "browsers" / name
        target = convert(chromium)
        changed = {key: data for key, data in target.items() if data != chromium.get(key)}
        if write:
            folder.mkdir(parents=True, exist_ok=True)
            for key, data in changed.items():
                (folder / key).write_bytes(data)
        actual = {f.name: f.read_bytes() for f in folder.iterdir() if f.is_file() and not f.is_symlink()}
        if actual != changed or len(list(folder.iterdir())) != len(changed):
            raise ValueError(f"Check browsers/{name} against python tools/browser_targets.py")
        yield name, target


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    source = root / "extension"
    files = {p.relative_to(source).as_posix(): p.read_bytes() for p in source.rglob("*")
             if p.is_file() and "_metadata" not in p.parts}
    for platform, _ in overlays(root, files, write=True):
        print("Updated browsers/" + platform)
