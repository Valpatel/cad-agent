"""Generate a KiCad database symbol library. Each row binds an installed stock symbol to a footprint."""
import json
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory


def write_database(out, lib, rows, driver):
    """Update selected rows while retaining the other parts from prior builds in this folder."""
    with closing(sqlite3.connect(out / f'{lib}.sqlite3')) as db, db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS parts (part TEXT PRIMARY KEY, symbol TEXT NOT NULL, '
                   'footprint TEXT NOT NULL, description TEXT NOT NULL)')
        db.executemany(
            'INSERT INTO parts (part, symbol, footprint, description) VALUES (?, ?, ?, ?) '
            'ON CONFLICT(part) DO UPDATE SET symbol=excluded.symbol, footprint=excluded.footprint, '
            'description=excluded.description WHERE (symbol, footprint, description) != '
            '(excluded.symbol, excluded.footprint, excluded.description)', rows)
        # Serialize first-time driver selection with concurrent subset builds using the same database lock.
        _write_settings(out, lib, driver)


def _write_settings(out, lib, driver):
    path = out / f'{lib}.kicad_dbl'
    if driver is None and path.is_file():
        return  # Keep the project's configured driver when refreshing its part rows.
    # KiCad resolves ${CWD} against this settings file, including when the project is moved.
    driver = (driver or 'SQLite3').replace('}', '}}')
    settings = {
        'meta': {'version': 0},
        'name': lib,
        'source': {'type': 'odbc', 'connection_string': f'Driver={{{driver}}};Database=${{CWD}}/{lib}.sqlite3'},
        'libraries': [{
            'name': '', 'table': 'parts', 'key': 'part', 'symbols': 'symbol', 'footprints': 'footprint',
            'fields': [], 'properties': {'description': 'description'},
        }],
    }
    content = (json.dumps(settings, indent=2) + '\n').encode('utf-8')
    if path.is_file() and path.read_bytes() == content:
        return
    with TemporaryDirectory(dir=out) as staging:
        temp = Path(staging) / path.name
        temp.write_bytes(content)
        temp.replace(path)
