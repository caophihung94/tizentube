#!/usr/bin/env python3
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import urlparse

ORIGINAL_URL = b"https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js"
ORIGINAL_CSP_HOST = b"dearrow-thumb.ajay.app"
BUILTIN_CSP_HOSTS = {
    b"cdn.jsdelivr.net",
    b"api.github.com",
    b"sponsor.ajay.app",
    b"dearrow-thumb.ajay.app",
    b"tizentube.app",
}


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


def pad_csp_host(target_url: str) -> bytes | None:
    host = (urlparse(target_url).hostname or "").encode("ascii")
    if not host:
        raise ValueError(f"Invalid URL host: {target_url}")
    if host in BUILTIN_CSP_HOSTS:
        return None
    if len(host) > len(ORIGINAL_CSP_HOST):
        raise ValueError(
            f"Host too long for CSP allowlist ({len(host)} > {len(ORIGINAL_CSP_HOST)}): {host.decode('ascii')}"
        )
    return b"\x00" + host.ljust(len(ORIGINAL_CSP_HOST), b"\x00") + b"\x00"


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


def patch_apk(
    input_apk: Path,
    output_apk: Path,
    padded_url: bytes,
    padded_csp_host: bytes | None,
) -> tuple[int, int]:
    url_replacements = 0
    csp_replacements = 0
    old_csp_needle = b"\x00" + ORIGINAL_CSP_HOST + b"\x00"

    with tempfile.TemporaryDirectory() as tmp_dir:
        unaligned_apk = Path(tmp_dir) / "unaligned.apk"
        with zipfile.ZipFile(input_apk, "r") as zin, zipfile.ZipFile(unaligned_apk, "w") as zout:
            for info in zin.infolist():
                data = zin.read(info.filename)
                url_count = data.count(ORIGINAL_URL)
                if url_count > 0:
                    data = data.replace(ORIGINAL_URL, padded_url)
                    url_replacements += url_count
                    print(f"Patched {url_count} URL occurrence(s) in {info.filename}")

                if padded_csp_host is not None:
                    csp_count = data.count(old_csp_needle)
                    if csp_count > 0:
                        data = data.replace(old_csp_needle, padded_csp_host)
                        csp_replacements += csp_count
                        print(f"Patched {csp_count} CSP host occurrence(s) in {info.filename}")

                out_info = zipfile.ZipInfo(info.filename, date_time=info.date_time)
                out_info.external_attr = info.external_attr
                out_info.compress_type = info.compress_type
                zout.writestr(out_info, data)

        if url_replacements == 0:
            raise RuntimeError("Original userscript URL not found in APK")
        if padded_csp_host is not None and csp_replacements == 0:
            raise RuntimeError("Original CSP allowlist host not found in APK")

        zipalign_bin = find_build_tool("zipalign")
        subprocess.run(
            [zipalign_bin, "-p", "-f", "4", str(unaligned_apk), str(output_apk)],
            check=True,
        )
    return url_replacements, csp_replacements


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
    padded_csp_host = pad_csp_host(args.url)
    args.output_apk.parent.mkdir(parents=True, exist_ok=True)
    url_count, csp_count = patch_apk(args.input_apk, args.output_apk, padded_url, padded_csp_host)
    print(f"Replaced {url_count} URL(s) with {padded_url.decode('ascii')} and {csp_count} CSP host(s)")

    if args.keystore:
        sign_apk(args.output_apk, args.keystore, args.ks_pass, args.key_alias, args.key_pass)
        print(f"Signed {args.output_apk}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
