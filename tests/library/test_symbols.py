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
