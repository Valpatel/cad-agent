"""Guard the required core matrix and its two serial Python 3.10 suites (#898)."""
from pathlib import Path
import shutil
import subprocess

import pytest
import yaml


WORKFLOW = Path(__file__).resolve().parents[3] / ".github/workflows/ci.yml"
INSTALL = "pip install -e .[dev]"
PYTEST = "python -m pytest -q"
FLOORS = "pip install numpy==1.22.0 pyyaml==6.0 pytest==9.0.3"


@pytest.fixture(scope="module")
def core():
    return yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"]["core"]


def test_core_check_names_conditions_and_deadlines(core):
    assert "name" not in core  # GitHub names the checks core (3.10) and core (3.12).
    assert core["strategy"]["matrix"] == {"python": ["3.10", "3.12"]}
    assert "if" not in core
    assert core["timeout-minutes"] == "${{ matrix.python == '3.10' && 22 || 15 }}"
    checkout, setup, install, ordinary, smoke, minimum = core["steps"]
    assert checkout["uses"].startswith("actions/checkout@")
    assert setup["uses"].startswith("actions/setup-python@")
    assert setup["with"]["python-version"] == "${{ matrix.python }}"
    assert smoke["run"] == "cad-agent --help"
    assert ordinary["timeout-minutes"] == "${{ matrix.python == '3.10' && 10 || 15 }}"
    assert minimum["timeout-minutes"] == 10
    assert minimum["if"] == "matrix.python == '3.10'"
    assert all("if" not in step for step in (checkout, setup, install, ordinary, smoke))
    # A failed or expired Actions step must reach the required job conclusion.
    assert all(item.get("continue-on-error", False) is False for item in [core, *core["steps"]])


@pytest.mark.parametrize(("phase", "fail", "calls"), [
    ("install", "pip", [INSTALL]),
    ("ordinary", "python", [PYTEST]),
    ("minimum", "pip", [FLOORS]),
    ("minimum", "python", [FLOORS, PYTEST]),
    ("minimum", "", [FLOORS, PYTEST]),
], ids=["install-error", "ordinary-failure", "floor-install-error", "floor-failure", "floor-success"])
def test_core_shell_propagates_exit_code(core, tmp_path, phase, fail, calls):
    # Use the workflow's Linux bash -e semantics. Log actual argv and inject errors
    # into the original step bodies without installing packages or recursing into pytest.
    bash = shutil.which("bash")
    if bash is None:
        pytest.skip("core steps run in bash on GitHub's Ubuntu runner")
    stubs = """
record() {
    printf '%s\\n' "$*"
    if [[ "$1" == "$FAIL" ]]; then return 17; fi
}
pip() { record pip "$@"; }
python() { record python "$@"; }
"""
    _, _, install, ordinary, _, minimum = core["steps"]
    step = {"install": install, "ordinary": ordinary, "minimum": minimum}[phase]
    result = subprocess.run(
        [bash, "-e", "-c", stubs + step["run"]],
        cwd=tmp_path, env={"PATH": str(tmp_path), "FAIL": fail},
        capture_output=True, text=True, timeout=10,
    )
    assert result.stdout.splitlines() == calls
    assert result.returncode == (17 if fail else 0), result.stderr
