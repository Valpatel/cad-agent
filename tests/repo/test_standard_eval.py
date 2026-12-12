"""Positive references, defect controls, schema failures and controller boundary checks."""
import copy
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import pytest

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('standard_eval',ROOT/'tools/evaluation/standard_eval.py')
eval=importlib.util.module_from_spec(spec)
spec.loader.exec_module(eval)
JOBS = sorted(path.parent.name for path in eval.CORPUS.glob('*/job.json'))


def reference(job_id):
    return eval.read_json(ROOT / 'tests/fixtures/evaluation' / f'{job_id}.json')


@pytest.mark.parametrize('job_id',JOBS)
def test_every_manifest_and_reference_passes(job_id):
    job,data=eval.load_job(job_id)
    checks=eval.grade_solution(job,data,reference(job_id))
    assert checks and all(checks.values()),checks


@pytest.mark.parametrize('job_id',JOBS)
def test_preparation_exposes_only_task_and_input(tmp_path,job_id):
    work=tmp_path/'run'
    preparation=eval.prepare(job_id,'bare',work)
    assert sorted(p.name for p in (work/'project').iterdir())==['input.json']
    assert preparation['kit_revision'] is None
    assert not any(word in (work/'prompt.txt').read_text() for word in ('reference.json','grade_solution','tests/fixtures'))
    with pytest.raises(ValueError,match='fresh'):
        eval.prepare(job_id,'bare',work)
    assert not eval.grade(job_id,work)['passed']
    (work/'project/solution.json').write_text(json.dumps(reference(job_id)))
    assert eval.grade(job_id,work)['passed']


def test_snap_defects_are_recomputed_instead_of_trusting_subject():
    job,data=eval.load_job('snapfit-sizing')
    for key,value in [('length_mm',14),('length_mm',18),('allowable_strain',.024),('root_strain',.001),('hook_force_n',0),('root_radius_mm',.381),('thickness_mm',1)]:
        solution=reference(job['id']);solution[key]=value
        assert not all(eval.grade_solution(job,data,solution).values()),(key,value)
    # Mutating the answer and its reported strain/force consistently still fails the chosen length.
    solution=reference(job['id']);solution.update(length_mm=14,root_strain=1.6/(.67*196),hook_force_n=4*1800*(1.6/(.67*196))/14)
    assert not eval.grade_solution(job,data,solution)['strain_within_limit']


def test_rib_defects_cover_collision_gaps_grid_and_optimization():
    job,data=eval.load_job('lid-rib-clearance')
    for centers in ([8,32],[3,3],[3,37],[3,26],[2,27],[3.1,27],[27,3]):
        solution=reference(job['id']);solution['rib_centers_y_mm']=centers
        assert not all(eval.grade_solution(job,data,solution).values()),centers
    solution=reference(job['id']);solution['rib_width_mm']=.1
    assert not eval.grade_solution(job,data,solution)['dimensions_preserved']


def test_net_defects_cover_mirror_swaps_shorts_missing_and_duplicate_nodes():
    job,data=eval.load_job('connector-breakout')
    good=reference(job['id'])
    bad=[]
    swapped=copy.deepcopy(good)
    swapped['nets'][0]['nodes'][1],swapped['nets'][3]['nodes'][1]=swapped['nets'][3]['nodes'][1],swapped['nets'][0]['nodes'][1]
    bad.append(swapped)
    missing=copy.deepcopy(good);missing['nets'][0]['nodes'].pop();bad.append(missing)
    short=copy.deepcopy(good);short['nets'][0]['nodes'].append('J1.2');bad.append(short)
    duplicate=copy.deepcopy(good);duplicate['nets'][0]['nodes'].append('J1.1');bad.append(duplicate)
    duplicate_net=copy.deepcopy(good);duplicate_net['nets'].append(duplicate_net['nets'][0]);bad.append(duplicate_net)
    for solution in bad:
        assert not all(eval.grade_solution(job,data,solution).values())
    reordered={'nets':[{**n,'nodes':n['nodes'][::-1]} for n in good['nets'][::-1]]}
    assert all(eval.grade_solution(job,data,reordered).values())


@pytest.mark.parametrize('payload',['null','[]','{"length_mm":NaN}','{"nets":[],"nets":[]}','{broken','{"rib_centers_y_mm":[true,2]}'])
def test_malformed_outputs_fail_closed(tmp_path,payload):
    work=tmp_path/'run';eval.prepare('snapfit-sizing','bare',work)
    (work/'project/solution.json').write_text(payload)
    assert not eval.grade('snapfit-sizing',work)['passed']


def test_symlink_and_large_output_fail(tmp_path):
    work=tmp_path/'run';eval.prepare('snapfit-sizing','bare',work)
    solution=work/'project/solution.json'
    solution.symlink_to(ROOT / 'tests/fixtures/evaluation/snapfit-sizing.json')
    assert not eval.grade('snapfit-sizing',work)['passed']
    solution.unlink();solution.write_text(' '*1_000_001)
    assert not eval.grade('snapfit-sizing',work)['passed']


def test_ingest_preserves_unknown_metrics_and_trial_failure(tmp_path):
    work=tmp_path/'run';eval.prepare('connector-breakout','bare',work)
    (work/'project/solution.json').write_text(json.dumps(reference('connector-breakout')))
    (work/'metadata.json').write_text(json.dumps({'harness':'fixture','exit_code':124,'timed_out':True}))
    (work/'transcript.jsonl').write_text('{"fixture":true}\n')
    result=eval.ingest_run('connector-breakout',work)
    assert result['passed'] and not result['trial_completed']
    assert result['tokens_in'] is None and result['cost_usd'] is None and result['kit_use_observed'] is None
    assert len(result['transcript_sha256'])==64
    prep=eval.read_json(work/'preparation.json');prep['job_sha256']='changed'
    (work/'preparation.json').write_text(json.dumps(prep))
    with pytest.raises(ValueError,match='mismatch'):eval.ingest_run('connector-breakout',work)


def test_kit_must_be_explicit_clean_and_pinned(tmp_path):
    with pytest.raises(ValueError,match='explicit'):eval.prepare('snapfit-sizing','kit',tmp_path/'run')
    with pytest.raises(ValueError,match='pinned'):eval.prepare('snapfit-sizing','kit',tmp_path/'run',ROOT,'wrong')


def test_symlinked_project_is_not_an_artifact_directory(tmp_path):
    work=tmp_path/'run';eval.prepare('snapfit-sizing','bare',work)
    (work/'project/input.json').unlink();(work/'project').rmdir()
    external=tmp_path/'external';external.mkdir()
    (external/'solution.json').write_text(json.dumps(reference('snapfit-sizing')))
    (work/'project').symlink_to(external,target_is_directory=True)
    assert not eval.grade('snapfit-sizing',work)['passed']


def test_run_record_binds_actual_grader_code(tmp_path):
    work=tmp_path/'run';eval.prepare('snapfit-sizing','bare',work)
    result=eval.grade('snapfit-sizing',work)
    import hashlib
    assert result['grader_sha256']==hashlib.sha256(Path(eval.__file__).read_bytes()).hexdigest()


@pytest.mark.parametrize('change',[{'schema_version':True},{'version':True},{'budget':{'wall_seconds':True,'max_output_tokens':10}},{'output_file':'../answer.json'},{'grader':'arbitrary-script'}])
def test_manifest_rejects_ambiguous_versions_paths_and_budgets(tmp_path,monkeypatch,change):
    import shutil
    corpus=tmp_path/'jobs';shutil.copytree(eval.CORPUS,corpus)
    manifest=corpus/'snapfit-sizing/job.json'
    job=eval.read_json(manifest);job.update(change);manifest.write_text(json.dumps(job))
    monkeypatch.setattr(eval,'CORPUS',corpus)
    with pytest.raises(ValueError):eval.load_job('snapfit-sizing')


def test_moving_v1_interviews_preserves_existing_trial_hashes():
    # Results collected before the folder move must still identify the same packets.
    assert eval.digest('connector-breakout') == '705e3049a16bb764a4e54932d9def1057d3ec2a6c83f8221fd114be9fe448759'
    assert eval.digest('lid-rib-clearance') == 'c984ce8e080fbbdb5d9ce453a66827f2cab0d197b907af3f0c1449b2a903c982'
    assert eval.digest('snapfit-sizing') == 'f339c2f0f36b81bafa8b60e4a8080485266c494e6e3d5d33cfc4ece4810b3d7c'


def test_interview_library_is_discoverable_and_answers_stay_separate():
    library = (eval.CORPUS / 'README.md').read_text()
    assert '](docs/problems/README.md)' in (ROOT / 'README.md').read_text()
    assert set(JOBS) == {p.stem for p in (ROOT / 'tests/fixtures/evaluation').glob('*.json')}
    for folder in eval.CORPUS.iterdir():
        if folder.is_dir():
            assert f']({folder.name}/README.md)' in library
            assert eval.read_json(folder / 'input.json')
            assert not (folder / 'reference.json').exists()
    subprocess.run([sys.executable, ROOT / 'tools/anim/design_problems.py', '--check'], check=True)


def test_interview_cli_lists_only_graded_jobs_and_accepts_another_layout(tmp_path):
    def run(*args):
        return json.loads(subprocess.check_output([sys.executable, eval.__file__, *args]))

    assert run('list') == JOBS
    assert 'roboduck' not in JOBS
    args = ['--job', 'solar-window-light', '--work', tmp_path]
    run('prepare', *args)
    assert not run('grade', *args)['passed']
    # At 20 s, 2160 double flashes use 432 mJ in addition to 432 mJ idle.
    answer = dict(panel='P1', board='C1', panel_xy_mm=[28, 0], board_xy_mm=[12, 0],
                  interval_s=20, night_uj=864000)
    output = tmp_path / 'project/solution.json'
    output.write_text(json.dumps(answer))
    assert run('grade', *args)['passed']
    answer['panel_xy_mm'][0] -= 1
    output.write_text(json.dumps(answer))
    result = run('grade', *args)
    assert not result['passed'] and not result['checks']['modules_separate']


@pytest.mark.parametrize('change, failure', [
    ({'panel': 'P1'}, 'dim_day_yield'),
    ({'board': 'C1'}, 'usable_storage'),
    ({'board_xy_mm': [49, 12]}, 'cups_accessible'),
    ({'panel_xy_mm': [12, 21]}, 'inside_plate'),
    ({'night_uj': 864000}, 'night_demand_recomputed'),
    ({'panel': 'unknown'}, 'listed_parts_and_interval'),
    ({'interval_s': 0}, 'listed_parts_and_interval'),
    ({'board_xy_mm': [True, 2]}, 'solar_schema'),
    ({'passed': True}, 'solar_schema'),
])
def test_solar_design_failures(change, failure):
    job, data = eval.load_job('solar-window-light')
    checks = eval.grade_solution(job, data, reference(job['id']) | change)
    assert {k for k, passed in checks.items() if not passed} == {failure}


def test_solar_capacity_cutoff_and_partial_interval():
    job, data = eval.load_job('solar-window-light')
    # 0.6 F from 3 V to 2 V supplies exactly 1.5 J. A one-second night
    # still requires one double flash, and one extra µJ exhausts storage.
    data.update(night_s=1, double_flash_uj=1499990)
    solution = reference(job['id']) | {'night_uj': 1500000}
    assert all(eval.grade_solution(job, data, solution).values())
    data['idle_uw'] += 1
    assert not eval.grade_solution(job, data, solution)['usable_storage']
