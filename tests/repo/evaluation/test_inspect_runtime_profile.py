"""Offline regression checks for the optional, hash-locked Inspect dependency profile."""
import hashlib
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / 'tools/evaluation'))
import inspect_runtime_profile as profile


def test_selects_normal_edges_and_preserves_the_frozen_requirement_bytes():
    def package(name, version=None, deps=(), extra=None):
        return dict(name=name, version=version, kind={'extra': extra} if extra else 'package',
                    source={'registry': {}} if version else {'editable': '.'},
                    dependencies=[{'id': dep} for dep in deps])

    graph = {
        'inspect': package('inspect-ai', deps=['shared-extra']),
        'dev': package('inspect-ai', deps=['sdk', 'linter'], extra='dev'),
        'sdk': package('openai', '3', ['shared', 'http']),
        'shared-extra': package('shared', '2', ['shared', 'plugin'], extra='plugin'),
        'shared': package('shared', '2'),
        'plugin': package('plugin', '4'),
        'http': package('http', '1'),
        'linter': package('linter', '5'),
    }
    tree = dict(resolution=graph, roots=[{'id': key} for key in ['inspect', 'dev', 'sdk']])

    def record(header):
        return header + b' \\\n    --hash=sha256:' + b'1' * 64 + b' \\\n    --hash=sha256:' + b'2' * 64 + b'\n'

    http, sdk, plugin = map(record, [b'http==1', b'openai==3', b'plugin==4'])
    shared = record(b"shared==2 ; python_full_version >= '3.12'")
    base = record(b"shared==1 ; python_full_version < '3.12'") + shared + plugin
    dev = http + sdk + record(b'shared==2') + record(b'linter==5')
    assert profile.select_profile(tree, base, dev) == http + sdk + plugin + shared


@pytest.mark.parametrize('export,error', [
    (b'other==1\n', 'missing'),
    (b'shared==1\nshared==1\n', 'duplicate'),
])
def test_rejects_missing_or_ambiguous_selected_pins(export, error):
    with pytest.raises(ValueError, match=error):
        profile.selected_records(export, {'shared==1'})


def test_rejects_changed_phase_one_artifacts(tmp_path):
    path = tmp_path / 'uv.lock'
    path.write_bytes(b'original')
    expected = hashlib.sha256(b'original').hexdigest()
    assert profile.verified_bytes(path, expected) == b'original'
    path.write_bytes(b'Original')
    with pytest.raises(ValueError, match='uv.lock differs'):
        profile.verified_bytes(path, expected)


def test_incomplete_target_graph_never_emits_a_profile(tmp_path, monkeypatch):
    monkeypatch.setattr(profile, 'verified_bytes', lambda path, expected: b'openai==3\n')
    tree = {
        'roots': [{'id': 'inspect'}, {'id': 'sdk'}],
        'resolution': {
            'inspect': dict(name='inspect-ai', kind='package', source={'editable': '.'}, dependencies=[]),
            'sdk': dict(name='openai', kind='package', source={'registry': {}}, version='3', dependencies=[]),
        },
    }

    def tree_command(argv, **kwargs):
        from types import SimpleNamespace
        import json
        assert '--frozen' in argv and '--offline' in argv
        assert argv[argv.index('--python-version') + 1] == '3.12.14'
        assert argv[argv.index('--python-platform') + 1] == 'x86_64-unknown-linux-gnu'
        return SimpleNamespace(stdout=json.dumps(tree))

    monkeypatch.setattr(profile.subprocess, 'run', tree_command)
    with pytest.raises(ValueError, match='verified target profile'):
        profile.profile(tmp_path)
