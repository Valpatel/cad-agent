#!/usr/bin/env python3
"""Print the frozen Inspect + OpenAI registry requirements for CPython 3.12.14 on x86-64 Linux."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

from inspect_runtime_probe import SOURCE_HASHES

# The extracted executable and headerless exports from the pinned phase-one probe.
UV_BINARY_SHA256 = '5b2a2df4ef04c5d778d50702d6e1d1ff22909fc883086b4ef406a4f115e3c4fb'
BASE_SHA256 = '29715413fb4761c10a135d75c7315e5671d68e1357f689271f64efc647e3d4d5'
DEV_SHA256 = '69e9585519719047cb99e2640eb0519869221ff8ca14a5904ce2b4f8f7ce4a89'
PROFILE_SHA256 = '437e136945ad8f64101fcf879fc38cf39a049efee9c44b3f2753214c62c5ee38'


def verified_bytes(path, expected):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f'{path.name} differs from the pinned phase-one artifact')
    return data


def registry_pins(resolution, root):
    """Follow the normal edges already filtered by uv for the requested target."""
    pending = [root]
    seen, pins = set(), set()
    while pending:
        package_id = pending.pop()
        if package_id in seen:
            continue
        seen.add(package_id)
        node = resolution[package_id]
        if node['kind'] == 'package' and 'registry' in node['source']:
            pins.add(f"{node['name']}=={node['version']}")
        pending.extend(edge['id'] for edge in node['dependencies'])
    return pins


def selected_records(export, pins):
    # The verified uv exports use one unindented requirement followed by its hash lines.
    records = {}
    for record in re.split(rb'\n(?=\S)', export.rstrip(b'\n')):
        pin = record.split(maxsplit=1)[0].decode('ascii')
        if pin in pins:
            if pin in records:
                raise ValueError(f'duplicate frozen export entry for {pin}')
            records[pin] = record + b'\n'
    missing = pins - records.keys()
    if missing:
        raise ValueError(f'missing frozen export entries: {", ".join(sorted(missing))}')
    return records


def select_profile(tree, base_export, dev_export):
    graph = tree['resolution']
    roots = {}
    for item in tree['roots']:
        node = graph[item['id']]
        if node['kind'] == 'package':
            roots[node['name']] = item['id']
    if set(roots) != {'inspect-ai', 'openai'}:
        raise ValueError('expected the base Inspect and OpenAI package roots')
    base = registry_pins(graph, roots['inspect-ai'])
    sdk = registry_pins(graph, roots['openai'])
    records = selected_records(base_export, base)
    records.update(selected_records(dev_export, sdk - base))
    return b''.join(records[pin] for pin in sorted(records))


def profile(phase_one):
    source = phase_one / 'source'
    for name in ('uv.lock', 'pyproject.toml'):
        verified_bytes(source / name, SOURCE_HASHES[name])
    uv = phase_one / 'tool/uv'
    verified_bytes(uv, UV_BINARY_SHA256)
    base = verified_bytes(phase_one / 'base.requirements.txt', BASE_SHA256)
    dev = verified_bytes(phase_one / 'dev-extra.requirements.txt', DEV_SHA256)
    # The target and interpreter implementation determine marker evaluation.
    if sys.implementation.name != 'cpython':
        raise ValueError('run the profile generator with CPython')
    tree = subprocess.run(
        [uv, '--no-config', 'tree', '--offline', '--frozen', '--no-default-groups',
         '--no-cache', '--no-python-downloads', '--python', sys.executable,
         '--python-version', '3.12.14', '--python-platform', 'x86_64-unknown-linux-gnu',
         '--package', 'inspect-ai', '--package', 'openai', '--format', 'json'],
        cwd=source, env={'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8'},
        check=True, timeout=15, stdout=subprocess.PIPE,
    )
    requirements = select_profile(json.loads(tree.stdout), base, dev)
    if hashlib.sha256(requirements).hexdigest() != PROFILE_SHA256:
        raise ValueError('generated requirements differ from the verified target profile')
    return requirements


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase_one', type=Path, help='directory from inspect_runtime_probe.py')
    try:
        sys.stdout.buffer.write(profile(parser.parse_args().phase_one.resolve()))
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        parser.exit(1, f'{exc}\n')
