"""KiCad's database library pairs stock symbols with cad-agent footprints."""
import json
import sqlite3
from contextlib import closing

from cadagent.library import parts

# The fuse board uses these stock symbol IDs. R_Shunt's power pins are 1 and 4,
# its sense pins 2 and 3. Checked against the KiCad 9 and 10 stock libraries.
STOCK_SYMBOLS = {
    'fuseholder_mini_fl1': 'Device:Fuse',
    'shunt_css2h_3920': 'Device:R_Shunt',
    'lug_stud_m4': 'Connector_Generic:Conn_01x01',
    'lug_stud_m6': 'Connector_Generic:Conn_01x01',
    'bond_hole_m5': 'Mechanical:MountingHole_Pad',
    'slot_4x10': 'Mechanical:MountingHole',
}


def test_database_symbols_reference_stock_and_generated_footprints(tmp_path):
    parts.build(tmp_path, lib='MyParts', models=False)
    config = json.loads((tmp_path / 'MyParts.kicad_dbl').read_text())
    assert config['source']['connection_string'] == 'Driver={SQLite3};Database=${CWD}/MyParts.sqlite3'
    table, = config['libraries']
    with closing(sqlite3.connect(tmp_path / 'MyParts.sqlite3')) as db:
        rows = db.execute(
            f'SELECT "{table["key"]}", "{table["symbols"]}", "{table["footprints"]}" FROM "{table["table"]}"'
        ).fetchall()
    assert dict((key, symbol) for key, symbol, _ in rows) == STOCK_SYMBOLS
    for key, _, footprint in rows:
        assert footprint == 'MyParts:' + parts.PARTS[key].footprint().name
        assert (tmp_path / 'MyParts.pretty' / (footprint.split(':')[1] + '.kicad_mod')).is_file()


def test_subset_builds_preserve_other_rows_and_repair_stale_bindings(tmp_path):
    shunt, fuse = 'shunt_css2h_3920', 'fuseholder_mini_fl1'
    first = parts.build(tmp_path, keys=[fuse], models=False)
    assert first['symbols'] == [fuse]
    db_path = tmp_path / 'cad-agent.sqlite3'
    with closing(sqlite3.connect(db_path)) as db, db:
        assert db.execute('SELECT part FROM parts').fetchall() == [(fuse,)]
        db.execute("UPDATE parts SET symbol='Device:R' WHERE part=?", (fuse,))
    parts.build(tmp_path, keys=[shunt], models=False)
    with closing(sqlite3.connect(db_path)) as db:
        assert dict(db.execute('SELECT part, symbol FROM parts')) == {fuse: 'Device:R', shunt: STOCK_SYMBOLS[shunt]}
    parts.build(tmp_path, keys=[fuse], models=False)
    with closing(sqlite3.connect(db_path)) as db:
        assert dict(db.execute('SELECT part, symbol FROM parts')) == {k: STOCK_SYMBOLS[k] for k in (shunt, fuse)}
    before = db_path.read_bytes()
    parts.build(tmp_path, keys=[shunt, fuse], models=False)
    assert db_path.read_bytes() == before


def test_concurrent_subset_builds_share_database_and_driver(tmp_path):
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=2) as executor:
        chosen = executor.submit(parts.build, tmp_path, keys=['bond_hole_m5'], models=False, odbc_driver='Local SQLite')
        default = executor.submit(parts.build, tmp_path, keys=['slot_4x10'], models=False)
        chosen.result()
        default.result()
    config = json.loads((tmp_path / 'cad-agent.kicad_dbl').read_text())
    assert 'Driver={Local SQLite};' in config['source']['connection_string']
    with closing(sqlite3.connect(tmp_path / 'cad-agent.sqlite3')) as db:
        assert set(db.execute('SELECT part FROM parts')) == {('slot_4x10',), ('bond_hole_m5',)}


def test_project_table_entries_survive_moving_library_and_keep_user_tables(tmp_path, capsys):
    from cadagent.cli import main
    from cadagent.library.sexp import first, parse

    project = tmp_path / 'Source Project'
    project.mkdir()
    original_tables = {
        'sym-lib-table': '(sym_lib_table (lib (name "mine")(type "KiCad")(uri "mine.kicad_sym")))\n',
        'fp-lib-table': '(fp_lib_table (lib (name "mine")(type "KiCad")(uri "mine.pretty")))\n',
    }
    for name, original in original_tables.items():
        (project / name).write_text(original)
    out = project / 'Generated Parts'
    assert main(['library', 'build', str(out), '--project', str(project), '--no-models',
                 '--model-dir', '${CUSTOM_MODELS}', '--parts', 'lug_stud_m4',
                 '--odbc-driver', 'SQLite3 ODBC Driver']) == 0
    entries = [parse(line) for line in capsys.readouterr().out.splitlines() if line.strip().startswith('(lib')]
    assert len(entries) == 2
    parts.build(out, keys=['lug_stud_m4'], models=False, model_dir='${CUSTOM_MODELS}')
    moved = project.rename(tmp_path / 'Relocated Project')
    for name, original in original_tables.items():
        assert (moved / name).read_text() == original
    targets = {}
    for entry in entries:
        assert first(entry, 'name')[1] == 'cad-agent'
        uri = first(entry, 'uri')[1]
        assert uri.startswith('${KIPRJMOD}/Generated Parts/')
        targets[first(entry, 'type')[1]] = moved / uri.removeprefix('${KIPRJMOD}/')
    config = json.loads(targets['Database'].read_text())
    prefix = 'Driver={SQLite3 ODBC Driver};Database=${CWD}/'
    connection = config['source']['connection_string']
    assert connection.startswith(prefix)
    db_path = targets['Database'].parent / connection.removeprefix(prefix)
    assert db_path.is_file()
    with closing(sqlite3.connect(db_path)) as db:
        (footprint,), = db.execute('SELECT footprint FROM parts')
    module = targets['KiCad'] / (footprint.split(':')[1] + '.kicad_mod')
    assert first(parse(module.read_text()), 'model')[1] == '${CUSTOM_MODELS}/LugStud_M4.step'


def test_native_kicad_resolves_kelvin_symbol_and_detects_wrong_stock(tmp_path):
    """ERC compares the live database symbol against KiCad's independent stock drawing and pins."""
    import os
    from pathlib import Path
    import re
    import subprocess
    from uuid import uuid4

    import pytest
    from cadagent.library.sexp import q

    if not (stock_path := os.environ.get('CADAGENT_KICAD_SYMBOL_DIR')):
        pytest.skip('set CADAGENT_KICAD_SYMBOL_DIR to run with KiCad and its SQLite3 ODBC driver')
    cli = os.environ.get('CADAGENT_KICAD_CLI', 'kicad-cli')
    major = subprocess.check_output([cli, 'version'], text=True).split('.')[0]
    project = tmp_path / 'Project With Spaces'
    out = project / 'Generated Parts'
    key = 'shunt_css2h_3920'
    parts.build(out, keys=[key], models=False)
    symbol_uri = '${KIPRJMOD}/Generated Parts/cad-agent.kicad_dbl'
    footprint_uri = '${KIPRJMOD}/Generated Parts/cad-agent.pretty'
    (project / 'sym-lib-table').write_text(f'(sym_lib_table (version 7){parts.sym_lib_table_entry(uri=symbol_uri)})')
    (project / 'fp-lib-table').write_text(f'(fp_lib_table (version 7){parts.fp_lib_table_entry(uri=footprint_uri)})')

    # Build the expected cache from the installed stock drawing instead of redistributing its graphics.
    stock = Path(stock_path)
    device = stock / 'Device.kicad_symdir'
    if device.is_dir():
        drawing = device / 'R_Shunt.kicad_sym'
    else:
        device = drawing = stock / 'Device.kicad_sym'
    settings = tmp_path / 'config' / f'{major}.0'
    settings.mkdir(parents=True)
    (settings / 'sym-lib-table').write_text(
        f'(sym_lib_table (version 7)(lib (name "Device")(type "KiCad")(uri {q(device.as_posix())})(options "")(descr "")))')
    (settings / 'fp-lib-table').write_text('(fp_lib_table (version 7))')
    cell = re.search(r'^\t\(symbol "R_Shunt"\n.*?^\t\)$', drawing.read_text(encoding='utf-8'), re.M | re.S).group()
    cell = cell.replace('(symbol "R_Shunt"', f'(symbol "cad-agent:{key}"', 1)
    cell = cell.replace('(symbol "R_Shunt_', f'(symbol "{key}_')
    fp = parts.PARTS[key].footprint()
    for name, value in [('Footprint', 'cad-agent:' + fp.name), ('ki_fp_filters', 'cad-agent:' + fp.name),
                        ('Description', fp.descr)]:
        cell, n = re.subn(r'(\(property "' + name + r'" )"(?:[^"\\]|\\.)*"',
                          lambda m: m[1] + q(value), cell, count=1)
        assert n == 1

    sheet = uuid4()
    schematic = project / 'probe.kicad_sch'
    (project / 'probe.kicad_pro').write_text('{}')
    schematic.write_text(f'''(kicad_sch (version 20250114) (generator eeschema) (uuid "{sheet}") (paper "A4")
        (lib_symbols {cell})
        (symbol (lib_id "cad-agent:{key}") (at 50.8 50.8 0) (unit 1) (uuid "{uuid4()}")
          (property "Reference" "R1" (at 50.8 55.88 0) (effects (font (size 1.27 1.27))))
          (property "Value" "R_Shunt" (at 50.8 58.42 0) (effects (font (size 1.27 1.27))))
          (property "Footprint" "cad-agent:{fp.name}" (at 50.8 60.96 0) (effects (font (size 1.27 1.27))))
          (instances (project "probe" (path "/{sheet}" (reference "R1") (unit 1)))))
        (sheet_instances (path "/" (page "1"))))''', encoding='utf-8')

    def library_findings():
        report = tmp_path / 'erc.json'
        subprocess.run([cli, 'sch', 'erc', '--format', 'json', '--severity-all', '-o', str(report), str(schematic)],
                       cwd=tmp_path, env={**os.environ, 'KICAD_CONFIG_HOME': str(settings.parent)}, check=True)
        return [v['type'] for page in json.loads(report.read_text(encoding='utf-8'))['sheets']
                for v in page['violations'] if v['type'].startswith(('lib_symbol', 'footprint_link'))]

    assert library_findings() == []
    with closing(sqlite3.connect(out / 'cad-agent.sqlite3')) as db, db:
        db.execute("UPDATE parts SET symbol='Device:R' WHERE part=?", (key,))
    assert library_findings() == ['lib_symbol_mismatch']
