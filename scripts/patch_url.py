#!/usr/bin/env python3
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ORIGINAL_URL = b"https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js"


def pad_url(target_url: str) -> bytes:
    raw = target_url.encode("ascii")
    max_len = len(ORIGINAL_URL)
    if len(raw) > max_len:
        raise ValueError(f"URL too long ({len(raw)} > {max_len}): {target_url}")
    if len(raw) == max_len:
        return raw
    sep = b"&" if b"?" in raw else b"?"
    pad_len = max_len - len(raw) - 1
    return raw + sep + (b"0" * pad_len)


def find_build_tool(name: str) -> str:
    direct = shutil.which(name)
    if direct:
        return direct
    sdk_root = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if sdk_root:
        candidates = sorted(Path(sdk_root).glob(f"build-tools/*/{name}"), reverse=True)
        if candidates:
            return str(candidates[0])
    raise FileNotFoundError(f"Android build tool not found: {name}")


def patch_apk(input_apk: Path, output_apk: Path, padded_url: bytes) -> int:
    total_replacements = 0
    with tempfile.TemporaryDirectory() as tmp_dir:
        unaligned_apk = Path(tmp_dir) / "unaligned.apk"
        with zipfile.ZipFile(input_apk, "r") as zin, zipfile.ZipFile(unaligned_apk, "w") as zout:
            for info in zin.infolist():
                data = zin.read(info.filename)
                count = data.count(ORIGINAL_URL)
                if count > 0:
                    data = data.replace(ORIGINAL_URL, padded_url)
                    total_replacements += count
                    print(f"Patched {count} occurrence(s) in {info.filename}")
                out_info = zipfile.ZipInfo(info.filename, date_time=info.date_time)
                out_info.external_attr = info.external_attr
                out_info.compress_type = info.compress_type
                zout.writestr(out_info, data)

        if total_replacements == 0:
            raise RuntimeError("Original userscript URL not found in APK")

        zipalign_bin = find_build_tool("zipalign")
        subprocess.run(
            [zipalign_bin, "-p", "-f", "4", str(unaligned_apk), str(output_apk)],
            check=True,
        )
    return total_replacements


def sign_apk(
    apk_path: Path,
    keystore: Path,
    ks_pass: str,
    key_alias: str,
    key_pass: str,
) -> None:
    apksigner_bin = find_build_tool("apksigner")
    subprocess.run(
        [
            apksigner_bin,
            "sign",
            "--ks",
            str(keystore),
            "--ks-pass",
            f"pass:{ks_pass}",
            "--ks-key-alias",
            key_alias,
            "--key-pass",
            f"pass:{key_pass}",
            str(apk_path),
        ],
        check=True,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Patch userscript URL inside TizenTube Cobalt APK")
    parser.add_argument("input_apk", type=Path)
    parser.add_argument("output_apk", type=Path)
    parser.add_argument("--url", required=True, help="Replacement URL (max 66 ASCII chars)")
    parser.add_argument("--keystore", type=Path)
    parser.add_argument("--ks-pass", default="android")
    parser.add_argument("--key-alias", default="tizentube")
    parser.add_argument("--key-pass", default="android")
    args = parser.parse_args()

    if not args.input_apk.is_file():
        print(f"Input APK not found: {args.input_apk}", file=sys.stderr)
        return 1

    padded_url = pad_url(args.url)
    args.output_apk.parent.mkdir(parents=True, exist_ok=True)
    count = patch_apk(args.input_apk, args.output_apk, padded_url)
    print(f"Replaced {count} total occurrence(s) with {padded_url.decode('ascii')}")

    if args.keystore:
        sign_apk(args.output_apk, args.keystore, args.ks_pass, args.key_alias, args.key_pass)
        print(f"Signed {args.output_apk}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
