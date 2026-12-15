from __future__ import annotations

import base64
import csv
import io
import json
import re
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

_INT_FLOAT_RE = re.compile(r"^-?\d+\.0+$")


def parse_legacy_payload(source_format: str, content: str) -> list[dict[str, Any]]:
    """Parse CSV, JSON, SQL INSERTs, or base64-encoded XLSX into normalized row dicts."""
    fmt = source_format.lower().strip()
    if fmt == "csv":
        cleaned = content.lstrip("\ufeff").strip()
        reader = csv.DictReader(io.StringIO(cleaned))
        return [{str(k).strip(): v for k, v in row.items() if k is not None} for row in reader]

    if fmt == "json":
        parsed = json.loads(content)
        if isinstance(parsed, dict):
            for key in ("records", "data", "rows", "items"):
                if isinstance(parsed.get(key), list):
                    parsed = parsed[key]
                    break
        if not isinstance(parsed, list):
            raise ValueError("JSON export must be an array of objects or contain a 'records' list.")
        return [dict(item) for item in parsed if isinstance(item, dict)]

    if fmt == "xlsx":
        b64_payload = content.strip()
        if "," in b64_payload and b64_payload.lower().startswith("data:"):
            b64_payload = b64_payload.split(",", 1)[1]
        raw_bytes = base64.b64decode(b64_payload)
        return _parse_xlsx_bytes(raw_bytes)

    if fmt == "sql":
        return _parse_sql_inserts(content)

    raise ValueError(f"Unsupported migration format: {source_format}")


def _excel_col_index(cell_ref: str) -> int | None:
    """Convert Excel cell coordinate like 'A1', 'J715', 'AA2' into 0-based column index."""
    letters = "".join(ch for ch in cell_ref if ch.isalpha()).upper()
    if not letters:
        return None
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - 64)
    return idx - 1


def _parse_xlsx_bytes(data: bytes) -> list[dict[str, Any]]:
    """Pure-Python XLSX worksheet parser preserving column alignment across sparse empty cells."""
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    texts = [
                        t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"
                    ]
                    shared_strings.append("".join(texts))

        sheet_names = sorted(
            n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        if not sheet_names:
            return []

        sroot = ET.fromstring(zf.read(sheet_names[0]))
        rows_matrix: list[list[str]] = []
        for row_el in sroot.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            row_cells: dict[int, str] = {}
            next_col = 0
            for cell in row_el:
                if not (cell.tag.endswith("}c") or cell.tag == "c"):
                    continue
                ref = cell.attrib.get("r", "")
                parsed_col = _excel_col_index(ref) if ref else None
                col_idx = parsed_col if parsed_col is not None else next_col
                next_col = col_idx + 1

                ctype = cell.attrib.get("t", "")
                val_text = ""
                for child in cell:
                    if child.tag.endswith("}v") or child.tag == "v":
                        raw_v = child.text or ""
                        if ctype == "s" and raw_v.isdigit():
                            idx = int(raw_v)
                            val_text = shared_strings[idx] if idx < len(shared_strings) else raw_v
                        else:
                            val_text = raw_v
                            if ctype in ("", "n") and _INT_FLOAT_RE.match(val_text):
                                val_text = val_text.split(".", 1)[0]
                    elif child.tag.endswith("}is") or child.tag == "is":
                        val_text = "".join(
                            t.text or ""
                            for t in child.iter()
                            if t.tag.endswith("}t") or t.tag == "t"
                        )
                row_cells[col_idx] = val_text

            if row_cells:
                max_col = max(row_cells)
                row_vals = [row_cells.get(i, "") for i in range(max_col + 1)]
                if any(v.strip() for v in row_vals):
                    rows_matrix.append(row_vals)

        if len(rows_matrix) < 2:
            return []
        headers = [h.strip() for h in rows_matrix[0]]
        out: list[dict[str, Any]] = []
        for row in rows_matrix[1:]:
            rec = {
                headers[i]: (row[i] if i < len(row) else "")
                for i in range(len(headers))
                if headers[i]
            }
            out.append(rec)
        return out


def _parse_sql_inserts(sql_text: str) -> list[dict[str, Any]]:
    """Parse standard SQL INSERT INTO table (col1, col2) VALUES (...), (...) statements."""
    pattern = re.compile(
        r"INSERT\s+INTO\s+[`\"\w.]+\s*\(([^)]+)\)\s*VALUES\s*(.+?);",
        re.IGNORECASE | re.DOTALL,
    )
    rows: list[dict[str, Any]] = []
    for m in pattern.finditer(sql_text):
        cols = [c.strip().strip("`\"'") for c in m.group(1).split(",")]
        tuples_raw = re.findall(r"\(([^)]+)\)", m.group(2))
        for tup in tuples_raw:
            vals = [v.strip().strip("'\"") for v in tup.split(",")]
            rec = {
                cols[i]: (None if vals[i].upper() == "NULL" else vals[i])
                for i in range(min(len(cols), len(vals)))
            }
            rows.append(rec)
    return rows
