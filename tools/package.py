"""Build the Chrome/Brave, Opera and Firefox ZIPs from one reviewed extension tree."""

import argparse
import hashlib
import json
import re
from pathlib import Path
from zipfile import ZipFile, ZipInfo

from browser_targets import overlays

ROOT = Path(__file__).resolve().parents[1]
EXT = ROOT / "extension"
SHEETS = [f"motion/{effect}-{side}.webp" for effect in ("spill", "scatter") for side in ("buy", "sell")]
SHEETS.append("presets/solana/portraits.webp")
SIGNALS = {"glass.mp3", "bass.mp3", "bell.mp3", "whoosh.mp3", "mc-hit.mp3", "its-over.mp3"}
RUNTIME = """
manifest.json popup.html offscreen.html popup.css signal.css cards.css
audio.js background.js badge.js bridge.js card-history.js card-meta.js
cards.js dev-meter.js group-feed.js messages.js offscreen.js picker.js placement.js
popup.js pulse.js quote-icons.js settings.js updates.js wallets.js
kol-icons.js portraits.js preset-tab.js presets.js
presets/solana/axiom-kols.json presets/solana/devs.json
icons/16.png icons/32.png icons/48.png icons/128.png icons/brand.svg
""".split()
# These 17 fixed identifiers map public quote assets to icons in cards.js.
# A new address anywhere else in the shipment requires a manual review.
QUOTES_DIGEST = (
    "eed3e1e8d64d1ad5199e506d36946553"
    "9c90e9ec9b56ce69e522c32c2e481dd5"
)
# Public Solana KOL board snapshot. Pin all names and metadata, not just the
# number of addresses. Any replacement requires a new review of the entire file.
KOLS_DIGEST = (
    "5863362cc16336ab6a5759d8625f80ef"
    "d945ee491f843ac96a5fbfb1de4ff9de"
)
DEPLOYERS_DIGEST = (
    "9799e998baab20cf16dcc78296a7caa1"
    "352713c8ad2c8412cfccae2f64e61319"
)
# Each tile belongs to a fixed position in that exact catalog.
PORTRAITS_DIGEST = (
    "3044485bd4b93b104c4faf81e6c15986"
    "752617bd5186c04dba369fe95a51a241"
)
ADDRESS = re.compile(r"(?<!\w)(?:[1-9A-HJ-NP-Za-km-z]{32,100}|0x[0-9a-fA-F]{40})(?!\w)")
SENSITIVE = re.compile(
    r"(?<![a-f0-9])(?:0x)?[a-f0-9]{64}(?![a-f0-9])"
    r"|\[\s*(?:\d{1,3}\s*,\s*){63}\d{1,3}\s*\]"
    r"|(?:[a-z]:[/\\]users[/\\]|/users/|/home/)[\w.-]+[/\\]"
    r"|-----BEGIN [\w ]*PRIVATE KEY-----",
    re.I,
)


def audit(paths):
    if hashlib.sha256(paths["presets/solana/portraits.webp"].read_bytes()).hexdigest() != PORTRAITS_DIGEST:
        raise ValueError("Review the portrait sheet and its positions against the KOL snapshot")
    for name, path in paths.items():
        if path.suffix in {".png", ".webp", ".mp3"}:
            continue
        text = path.read_text("utf-8")
        addresses = sorted(ADDRESS.findall(text))
        if name == "cards.js":
            digest = hashlib.sha256("\n".join(addresses).encode()).hexdigest()
            if len(addresses) != 17 or digest != QUOTES_DIGEST:
                raise ValueError("Review quote address changes in cards.js")
        elif name in {"presets/solana/axiom-kols.json", "presets/solana/devs.json"}:
            deployers = name.endswith("/devs.json")
            expected = DEPLOYERS_DIGEST if deployers else KOLS_DIGEST
            if hashlib.sha256(text.encode()).hexdigest() != expected:
                raise ValueError(f"Review the named public preset before packaging {name}")
            entries = json.loads(text)["entries"]
            count = 186 if deployers else 369
            if len(entries) != count or len(set(addresses)) != count or sorted(e["address"] for e in entries) != sorted(set(addresses)):
                raise ValueError(f"Invalid wallet preset {name}")
            if deployers and sum("parent" in e for e in entries) != 133:
                raise ValueError("Review the number of linked side wallets")
        elif addresses:
            raise ValueError(f"Unexpected address-like value in {name}")
        if SENSITIVE.search(text):
            raise ValueError(f"Potential sensitive value in {name}")


def inputs():
    files = set(RUNTIME)
    files.update(SHEETS)
    files.update("sounds/" + name for name in SIGNALS)
    files.update(f"_locales/{lang}/messages.json" for lang in ("en", "de", "fr", "ru"))
    actual = {p.relative_to(EXT).as_posix() for p in EXT.rglob("*")
              if p.is_file() and "_metadata" not in p.parts}
    if files != actual:
        raise ValueError(f"Unexpected or missing extension files: {sorted(files ^ actual)}")
    paths = {name: EXT / name for name in sorted(files)}
    for name in ("README.md", "PRIVACY.md"):
        paths[name] = ROOT / name
    for path in paths.values():
        if path.is_symlink() or path.resolve() != path:
            raise ValueError(f"Expected a regular tracked file: {path.name}")
    return paths


def write_archive(out, version, platform, files, prefix="lurk"):
    package = out / f"{prefix}-{platform}-{version}.zip"
    # Stable byte order and metadata make checksums reproducible on each OS.
    with ZipFile(package, "w") as archive:
        for name, data in files.items():
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data)
    with ZipFile(package) as archive:
        if archive.testzip() or any(archive.read(k) != data for k, data in files.items()):
            raise ValueError("Archive verification failed")
    return f"{hashlib.sha256(package.read_bytes()).hexdigest()}  {package.name}\n"


def build(legacy_names=False):
    paths = inputs()
    audit(paths)
    manifest = json.loads(paths["manifest.json"].read_bytes())
    version = manifest["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Expected a numeric three-part version")
    settings = paths["settings.js"].read_text("utf-8")
    if f'const version = "{version}"' not in settings:
        raise ValueError("Bump both the manifest and the runtime version")
    if set(re.findall(r'file: "([^"]+)"', settings)) != SIGNALS:
        raise ValueError("Unexpected packaged sounds")
    if manifest.get("web_accessible_resources") != [{"resources": SHEETS, "matches": ["https://axiom.trade/*"]}]:
        raise ValueError("Review new media before packaging the public build")
    if set(manifest["permissions"]) != {"storage", "offscreen", "sidePanel"} or any(
        k in manifest for k in ("host_permissions", "optional_host_permissions", "update_url")
    ):
        raise ValueError("Review any permission changes before releasing")
    if any(entry["matches"] != ["https://axiom.trade/*"] for entry in manifest["content_scripts"]):
        raise ValueError("Unexpected content script scope")

    out = ROOT / "dist"
    out.mkdir(exist_ok=True)
    chromium = {name: path.read_bytes() for name, path in paths.items()}
    builds = {"public": chromium, **dict(overlays(ROOT, chromium))}
    hashes = "".join(write_archive(out, version, target, files) for target, files in builds.items())
    if legacy_names:
        # Older installations only detect their original asset names.
        hashes += "".join(write_archive(out, version, target, files, "axiom-pulse-signals")
                          for target, files in builds.items())
    (out / "SHA256SUMS.txt").write_text(hashes, encoding="ascii", newline="\n")
    print(hashes, end="")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--legacy-names", action="store_true",
                        help="Include identical ZIPs under the filenames recognized by older installations")
    build(parser.parse_args().legacy_names)
