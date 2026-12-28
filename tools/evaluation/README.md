# Evaluation controllers

`standard_eval.py` prepares and grades the [design problems](../../docs/problems/README.md). It does not run subject code while grading. See [design and testing](../../docs/practice/standard-evaluation.md).

Its whole-checkout kit access is legacy smoke-test behavior. New controlled CAD studies need the
[planned subject boundary and qualification tests](../../docs/practice/standard-evaluation.md#planned-cad-design-evaluations);
the optional adapter implementation is tracked in
[#647](https://github.com/Valpatel/cad-agent/issues/647). Runtime qualification is not established yet.
The draft has a verified Python installation and a loopback provider check. The sandbox image and
retained-service trials remain open. The metadata probe requires a separately reviewed action packet before execution.

## Inspect runtime preflight and qualification

Before optional runtime provisioning, run `python tools/evaluation/inspect_runner.py preflight`.
This read-only command checks Python, Linux/cgroup v2, the user service manager, the explicitly local
Docker daemon and Compose plugin. It needs no work directory or installed Inspect package; add
`--inspect-source PATH` to also check the pinned import source. Unavailable prerequisites produce
structured JSON and exit 1; omitted source checks remain `not_checked`. A running or degraded
user manager only establishes availability, never the required retained-service behavior.
`runtime_qualified` is always false. An executor with an offline user manager needs a suitable
execution host before the retained suite; direct subprocess or mocked runs cannot replace it.

Full qualification still requires the real-case driver, retained positive/negative evidence,
failed-cleanup controls and preservation of an unrelated resource. The current eight case definitions
alone do not establish all of those boundaries. After checking the available cases, `qualify` reports the two missing lifecycle controls and returns a nonzero exit status.

## File ownership

```mermaid
flowchart TD
    J["Job corpus"] --> P["prepare"]
    P --> W["Fresh project<br/>task and input only"]
    W --> G["grade / ingest-run"]
    classDef here fill:#fffdf5,stroke:#173d3c,color:#173d3c
    classDef near fill:#eef1e4,stroke:#6f8a80,color:#173d3c
    classDef out fill:#ffe1cc,stroke:#bd3a12,color:#173d3c
    class P,G here
    class J near
    class W out
```

| File | Purpose |
|---|---|
| [standard_eval.py](standard_eval.py) | Validate the corpus, prepare subject inputs, independently grade artifacts and ingest run metadata. |
| [candidates.yaml](candidates.yaml) | Planning catalog. Each runnable entry links its repository-relative manifest. |
| [runner.py](runner.py) | Collect fresh Codex or Claude CLI conversations; finalize outside the retained service only after its cgroup stops, then grade settled artifacts and transcript bytes. |
| [inspect_runner.py](inspect_runner.py) | Read-only prerequisite diagnostics and draft optional inert Inspect collector/finalizer, bounded stopped-container snapshots and loopback-provider controls; requires the full retained negative-control suite before qualification. |
| [inspect_runtime_profile.py](inspect_runtime_profile.py) | Generate the platform-specific Inspect and OpenAI registry requirements from verified phase-one artifacts. |
| [inspect_runtime_probe.py](inspect_runtime_probe.py) | Hash-bound metadata-only setup probe with offline frozen exports; no environment installation or image operations. Execution remains subject to action review. |

## Frozen Inspect and OpenAI dependencies

The verified registry profile for CPython 3.12.14 on x86-64 GNU/Linux is 150,412 bytes with SHA-256
`437e136945ad8f64101fcf879fc38cf39a049efee9c44b3f2753214c62c5ee38`.
The [installation receipt](https://github.com/Valpatel/cad-agent/issues/647#issuecomment-7250273531)
records the editable source and the offline installation of this profile.

<details>
<summary>Reproduce the frozen dependency profile</summary>

Generate the registry requirements from a completed phase-one metadata probe. Set `probe_dir` to the
directory containing its isolated uv 0.13.4 binary, pinned Inspect metadata and frozen exports.

```sh
python tools/evaluation/inspect_runtime_profile.py "$probe_dir" > runtime.requirements.txt
sha256sum runtime.requirements.txt
```

The generator verifies the executable, both exports, the project metadata and the lock for Inspect
revision `ff0acb3de3cb2fec0b1b35d0f46d40e234289dc8`. It reads uv's offline frozen tree for the
target and copies matching requirements with their original hashes and markers. Inspect's base uses
80 registry distributions. OpenAI 3.46.0 brings the total to 85 by adding the SDK, httpx2, httpcore2,
jiter and truststore. The editable Inspect source and its build requirements need separate provisioning.

The metadata probe uses its invoking Python interpreter and inherited HTTPS proxy/CA trust; it does not assume a
system Python path or bypass a managed network proxy. The Docker client is resolved before the child PATH is
narrowed. Failed commands retain their primary outcome even if an output hash or receipt write also fails.
These portability checks do not replace the required retained user-service and Docker settlement evidence.

</details>

<details>
<summary>Run the loopback provider check</summary>

With the verified environment active, set `inspect_source` to the pinned editable checkout and `work_dir`
to a scratch directory. Run the compatible-provider check in a process with proxy variables unset.

```sh
env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u http_proxy -u https_proxy -u all_proxy \
  python tools/evaluation/inspect_runner.py wire --inspect-source "$inspect_source" --work "$work_dir"
```

The installed SDK sends exactly five requests to a local scripted server. The final HTTP 500 must
reach the caller with its original error. Both Inspect and the OpenAI client have retries disabled.
The result also checks that omitted usage stays unknown, the repeated input reaches the server and
the tool call and its reply keep the same ID.

</details>

[Repository tools](../README.md)
