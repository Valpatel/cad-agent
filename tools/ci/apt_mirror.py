#!/usr/bin/env python3
"""Correct only recognized hosted Ubuntu runner apt mirror/source profiles.

Prefer the registered Pilot Fiber HTTPS mirror outside Canonical's DNS failure
scope. Keep Canonical fallbacks and all source/signature settings; reject unknown
mirror priorities or an inactive mirror file before writing anything.
"""
from pathlib import Path
import json
import re
import sys
import subprocess
import tempfile
import time
import platform
import hashlib
from urllib.parse import urlsplit

AZURE = "http://azure.archive.ubuntu.com/ubuntu/"
# Canonical's EC2 regional mirror for an AWS region name with a two-letter area code: the code, one or more
# hyphenated lowercase words of at most 16 letters, then the region number (us-east-1, ap-southeast-2,
# us-gov-west-1). Longer area codes (eusc-de-east-1) are refused. Matched whole with fullmatch, ASCII classes
# only: http, trailing slash, no userinfo, port, query or fragment (#942).
EC2_MIRROR = re.compile(r"^http://[a-z]{2}(?:-[a-z]{1,16})+-[0-9]{1,2}\.ec2\.archive\.ubuntu\.com/ubuntu/$")
# Provenance: the regions hosted full jobs actually handed out, each captured by the rejection diagnostic
# of the job named beside it before the pattern replaced this exact list (#869, #942).
EC2S = ("http://us-east-2.ec2.archive.ubuntu.com/ubuntu/",  # job 131436221538 (2026-11-12)
        "http://us-west-2.ec2.archive.ubuntu.com/ubuntu/",  # job 140752603300 (2026-11-27)
        "http://us-east-1.ec2.archive.ubuntu.com/ubuntu/")  # job 140825315655 (2026-11-28)
ARCHIVE = "https://archive.ubuntu.com/ubuntu/"
SECURITY = "https://security.ubuntu.com/ubuntu/"
MIRROR = "mirror+file:/etc/apt/apt-mirrors.txt"
# Observed split security stanza in hosted full job 131567345145 (2026-11-12).
# This source remains byte-identical; it is not rewritten or added as a mirror.
SPLIT_SECURITY = "http://security.ubuntu.com/ubuntu"
# Ubuntu Official Archive Mirrors: /ubuntu/+mirror/mirror.pilotfiber.com-archive.
PREFERRED = "https://mirror.pilotfiber.com/ubuntu/"
EXPECTED = {AZURE: "priority:1", PREFERRED: "priority:1", ARCHIVE: "priority:2", SECURITY: "priority:3"}


def expected_priority(uri: str) -> str | None:
    """The one priority a recognized mirror URI may carry, or None for any other URI."""
    if EC2_MIRROR.fullmatch(uri):
        return "priority:1"
    return EXPECTED.get(uri)


def mirror_profile(text: str) -> str:
    """Bounded rejection evidence: omit credentials, queries and nonstandard paths."""
    entries = []
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        tokens = line.split()
        try:
            url = urlsplit(tokens[0])
            host = (url.hostname or "<missing-host>")[:253]
            port = f":{url.port}" if url.port is not None else ""
            path = url.path if url.path in ("", "/", "/ubuntu", "/ubuntu/") else "<other-path>"
            uri = f"{url.scheme[:16]}://{host}{port}{path}"
        except ValueError:
            uri = "<malformed-uri>"
        priority = tokens[1] if len(tokens) > 1 and re.fullmatch(r"priority:[0-9]{1,6}", tokens[1]) else "<invalid-priority>"
        entries.append({"line": number, "uri": uri, "priority": priority, "fields": len(tokens)})
        if len(entries) == 12:
            break
    return json.dumps(entries, sort_keys=True)


def runner_codename(release: dict) -> str:
    if (release.get("ID"), release.get("VERSION_ID"), release.get("VERSION_CODENAME")) != ("ubuntu", "24.04", "noble"):
        raise ValueError("expected the workflow's Ubuntu 24.04 noble runner")
    return release["VERSION_CODENAME"]


def source_profile(text: str) -> str:
    """Failure evidence only: bounded known fields, no credentials or arbitrary values."""
    visible_paths = {"/etc/apt/apt-mirrors.txt", "/etc/apt/mirrors/ubuntu.list",
                     "/etc/apt/mirrors/ubuntu.sources"}  # Visibility, NOT accepted source URIs.
    words = {"types": {"deb", "deb-src"}, "suites": {"noble", "noble-updates", "noble-backports", "noble-security"},
             "components": {"main", "universe", "restricted", "multiverse"},
             "enabled": {"yes", "no"}, "trusted": {"yes", "no"}}
    result = {"sha256": hashlib.sha256(text.encode()).hexdigest(), "fields": [], "truncated": False}
    current = None
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        continuation = line[0].isspace() and current is not None
        if continuation:
            key, value = current, line.strip()
        else:
            key, separator, value = line.partition(":")
            key = key.lower() if separator else "<malformed-field>"
            current = key
        tokens = value.split()
        values = []
        for token in tokens[:8]:
            if key == "uris":
                try:
                    uri = urlsplit(token)
                    if uri.scheme in ("file", "mirror+file"):
                        values.append(uri.scheme + ":" + (uri.path if uri.path in visible_paths else "<other-path>"))
                    else:
                        profile = json.loads(mirror_profile(token + " priority:1"))
                        values.append(profile[0]["uri"] if profile else "<malformed-uri>")
                except ValueError:
                    values.append("<malformed-uri>")
            elif key == "signed-by":
                values.append(token if token == "/usr/share/keyrings/ubuntu-archive-keyring.gpg" else "<other-keyring>")
            elif key in words:
                values.append(token if token in words[key] else "<other-value>")
        record = {"line": number, "field": key if key in {*words, "uris", "signed-by"} else "<other-field>",
                  "continuation": bool(continuation), "tokens": len(tokens), "values": values}
        candidate = {**result, "fields": result["fields"] + [record]}
        if len(result["fields"]) == 24 or len(json.dumps(candidate)) > 8000:
            result["truncated"] = True
            break
        result = candidate
    return json.dumps(result, sort_keys=True)


def validate_source(text: str, codename: str) -> None:
    expected_suites = {codename, *(codename + "-" + suffix for suffix in ("updates", "backports", "security"))}
    seen_suites = set()
    active = 0
    split_security = False
    for stanza in text.split("\n\n"):
        fields = {}
        current = None
        for line in stanza.splitlines():
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            if line[0].isspace() and current:
                fields[current] += " " + line.strip()
            else:
                key, separator, value = line.partition(":")
                if not separator or key.lower() in fields:
                    raise ValueError("unexpected Ubuntu deb822 source shape")
                current = key.lower()
                fields[current] = value.strip()
        if not fields:
            continue
        allowed = {"types", "uris", "suites", "components", "signed-by", "enabled"}
        if set(fields) - allowed or fields.get("enabled", "yes").lower() != "yes":
            raise ValueError("unsupported Ubuntu source fields or enabled state")
        suites = fields.get("suites", "").split()
        uris = fields.get("uris", "").split()
        if uris == [SPLIT_SECURITY] and suites == [codename + "-security"]:
            split_security = True
        elif uris != [MIRROR]:
            raise ValueError("active Ubuntu source must use the expected mirror file")
        components = fields.get("components", "").split()
        if (fields.get("types", "").split() != ["deb"] or
                fields.get("signed-by") != "/usr/share/keyrings/ubuntu-archive-keyring.gpg" or
                set(components) != {"main", "universe", "restricted", "multiverse"} or len(components) != 4 or
                not suites or len(set(suites)) != len(suites) or
                not set(suites) <= expected_suites or seen_suites.intersection(suites)):
            raise ValueError("unsupported Ubuntu runner source values")
        seen_suites.update(suites)
        active += 1
    if not active or seen_suites != expected_suites:
        raise ValueError("expected the complete active Ubuntu runner suite set")
    if split_security and active != 2:
        raise ValueError("expected the observed two-stanza split security source profile")


def hosted_profile(path: Path, source: Path, codename: str) -> tuple[str, str, str]:
    original = path.read_text()
    lines = original.splitlines(keepends=True)
    seen = set()
    for line in lines:
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        tokens = line.split()
        if len(tokens) != 2 or expected_priority(tokens[0]) != tokens[1] or tokens[0] in seen:
            raise ValueError("unexpected hosted runner mirror entry or priority; observed=" + mirror_profile(original))
        seen.add(tokens[0])
    # Every entry passed the priority check, so exactly one priority:1 primary plus both fallbacks remains.
    if len(seen) != 3 or not {ARCHIVE, SECURITY} <= seen:
        raise ValueError("runner mirror list lacks the expected Canonical HTTPS fallbacks; observed=" + mirror_profile(original))
    source_text = source.read_text()
    try:
        validate_source(source_text, codename)
    except ValueError:
        print("Rejected Ubuntu source; observed=" + source_profile(source_text), file=sys.stderr)
        raise
    (primary,) = seen - {ARCHIVE, SECURITY}
    return original, source_text, primary


def configure(path: Path, source: Path, codename: str = "noble") -> None:
    original, _, primary = hosted_profile(path, source, codename)
    lines = original.splitlines(keepends=True)
    updated = "".join(line.replace(primary, PREFERRED, 1) if line.strip() and line.split()[0] == primary else line
                      for line in lines)
    if updated != original:
        path.write_text(updated)
    print(f"Ubuntu apt source/profile verified (input primary: {primary}); "
          "registered HTTPS mirror preferred, Canonical fallbacks retained")


APT_OPTIONS = ("-o", "Acquire::Retries=0", "-o", "Acquire::http::Timeout=5", "-o", "Acquire::https::Timeout=5")
LIBRARIES = ("libglu1-mesa", "libxrender1", "libxcursor1", "libxft2", "libxinerama1", "libgl1", "libegl1")


def report_transport() -> None:
    # Exact package from the affected Noble runner logs (#914). HTTP status is diagnostic only.
    package = "pool/main/libg/libglvnd/libegl1_1.7.0-1build1_amd64.deb"
    for origin in (PREFERRED, ARCHIVE, SECURITY):
        result = subprocess.run(
            ["curl", "-q", "--silent", "--noproxy", "*", "--proto", "=https", "--connect-timeout", "3",
             "--max-time", "5", "--range", "0-0", "--output", "/dev/null", "--write-out",
             "http=%{http_code} time=%{time_total}s", origin + package], capture_output=True, text=True)
        print(f"Direct HTTPS {origin}{package} {result.stdout} curl={result.returncode}", flush=True)


def canonical_source(path: Path, source: Path, directory: Path, codename: str, origin: str) -> Path:
    if origin not in (ARCHIVE, SECURITY):
        raise ValueError("expected a Canonical HTTPS archive from the verified mirror list")
    _, source_text, _ = hosted_profile(path, source, codename)
    # Use the direct APT method on this retry. Both validated fallbacks mirror all four Noble suites.
    direct = directory / source.name
    direct.write_text(source_text.replace(MIRROR, origin).replace(SPLIT_SECURITY, origin))
    return direct


def install_libraries(path: Path, source: Path, codename: str) -> int:
    configure(path, source, codename)
    report_transport()
    for attempt, origin in enumerate((None, ARCHIVE, SECURITY), 1):
        with tempfile.TemporaryDirectory(prefix="cad-apt-", dir="/tmp") as scratch:
            options = list(APT_OPTIONS)
            update = ["update", "-q"]
            if origin:
                directory = Path(scratch)
                directory.chmod(0o755)  # APT drops privileges to _apt for downloads.
                direct = canonical_source(path, source, directory, codename, origin)
                lists = directory / "lists"
                lists.mkdir()
                options.extend(("-o", f"Dir::Etc::sourcelist={direct}", "-o", "Dir::Etc::sourceparts=-",
                                "-o", f"Dir::State::lists={lists}", "-o", "Dir::Cache::pkgcache=",
                                "-o", "Dir::Cache::srcpkgcache="))
                update.append("--error-on=any")
            print(f"APT attempt {attempt} using {origin or 'the validated runner mirror list'}", flush=True)
            apt = ["timeout", "90", "apt-get", *options]
            if (subprocess.run([*apt, *update]).returncode == 0 and
                    subprocess.run([*apt, "install", "-yq", "--no-install-recommends", *LIBRARIES]).returncode == 0):
                return 0
            print(f"APT attempt {attempt} failed or timed out", flush=True)
        if attempt < 3:
            time.sleep(10)
        subprocess.run(["timeout", "60", "dpkg", "--configure", "-a"])
    return 1


if __name__ == "__main__":
    paths = (Path("/etc/apt/apt-mirrors.txt"), Path("/etc/apt/sources.list.d/ubuntu.sources"))
    codename = runner_codename(platform.freedesktop_os_release())
    if sys.argv[1:] == ["--install"]:
        raise SystemExit(install_libraries(*paths, codename))
    if len(sys.argv) not in (1, 3):
        raise SystemExit("usage: apt_mirror.py [--install | MIRROR_FILE UBUNTU_SOURCES]")
    if len(sys.argv) == 3:
        paths = tuple(map(Path, sys.argv[1:]))
    configure(*paths, codename=codename)
