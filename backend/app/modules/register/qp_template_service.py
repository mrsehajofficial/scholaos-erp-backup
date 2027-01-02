"""Create Question Paper — Locked DOCX Template Scanner & Generator.

Admin uploads a school-standard ``.docx`` format per combination of:
- ``paper_type``: UT, TERM, Class Test, Foundation, Class Foundation
- ``level_type``: type_1 (Kindergarten), type_2 (1 to 4), type_3 (5 to 10th)
- ``class_label``: "" (All in type) or specific class name (e.g. "1st")
- ``subject``: "" (All subjects) or specific subject name (e.g. "Hindi")

Editable placeholders inside the DOCX can use ``{{FIELD}}``, ``[[FIELD]]``,
or ``<<FIELD>>``. Everything outside those markers stays permanently locked.
Uses Python stdlib ``zipfile`` + ``xml.etree.ElementTree`` so zero extra pip
dependencies are required and exact Word styling/tables/headers/images survive.
"""

from __future__ import annotations

import copy
import io
import os
import re
import shutil
import subprocess
import tempfile
import uuid
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.register.question_paper_service import (
    self_submit_question_paper,
    upload_question_paper_file,
)
from app.modules.register.service import require_school_id
from app.modules.tenancy.models import SchoolSettings

STORE_KEY = "qp_templates"
DRAFTS_STORE_KEY = "qp_drafts"
TEMPLATE_UPLOAD_DIR = Path(os.getenv("QP_TEMPLATE_UPLOAD_DIR", "/tmp/scholaos_qp_templates"))
MAX_TEMPLATE_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024  # ZIP-bomb guard

ADMIN_ROLES = {"school_admin", "principal", "vice_principal", "exam_controller", "super_admin"}
BLOCKED_ROLES = {"student", "parent"}

PAPER_TYPES = ["UT", "TERM", "Class Test", "Foundation", "Class Foundation"]
LEVEL_TYPES = {
    "type_1": "Type 1: Kindergarten",
    "type_2": "Type 2: 1 to 4",
    "type_3": "Type 3: 5 to 10th",
}

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
XML_SPACE_ATTR = "{http://www.w3.org/XML/1998/namespace}space"
W_P = f"{{{W_NS}}}p"
W_R = f"{{{W_NS}}}r"
W_T = f"{{{W_NS}}}t"
W_BR = f"{{{W_NS}}}br"
W_TBL = f"{{{W_NS}}}tbl"
W_TR = f"{{{W_NS}}}tr"
W_TC = f"{{{W_NS}}}tc"
W_BODY = f"{{{W_NS}}}body"
W_TAB = f"{{{W_NS}}}tab"

TOKEN_RE = re.compile(r"\{\{\s*([^{}]+?)\s*\}\}|\[\[\s*([^\[\]]+?)\s*\]\]|<<\s*([^<>]+?)\s*>>")
XMLNS_RE = re.compile(rb'\bxmlns:([A-Za-z_][\w.-]*)="([^"]+)"')


def _is_admin(principal: AuthPrincipal) -> bool:
    return bool(principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES)


def _require_staff(principal: AuthPrincipal) -> uuid.UUID:
    if principal.user.primary_role in BLOCKED_ROLES:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Staff Only",
            detail="Create Question Paper is accessible only to school staff.",
        )
    return require_school_id(principal)


async def _ensure_settings(session: AsyncSession, school_id: uuid.UUID) -> SchoolSettings:
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if row is None:
        row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(row)
        await session.flush()
    return row


def _read_items(settings_row: SchoolSettings) -> list[dict[str, Any]]:
    nd = settings_row.notification_defaults
    if not isinstance(nd, dict):
        return []
    raw = nd.get(STORE_KEY)
    return [dict(x) for x in raw if isinstance(x, dict)] if isinstance(raw, list) else []


def _template_path(school_id: uuid.UUID, template_id: str) -> Path:
    safe_id = "".join(ch for ch in template_id if ch.isalnum() or ch in {"-", "_"})
    return TEMPLATE_UPLOAD_DIR / str(school_id) / f"{safe_id}.docx"


def _normalize_key(raw_name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", raw_name.strip()).strip("_").upper()
    return cleaned or "FIELD"


def _human_label(key: str, raw_name: str) -> str:
    src = raw_name.strip().replace("_", " ").replace("-", " ")
    src = re.sub(r"\s+", " ", src).strip()
    if not src:
        return key.replace("_", " ").title()
    return src.title() if src.isupper() else src


def _infer_field_type(key: str) -> str:
    low = key.lower()
    if any(
        kw in low
        for kw in (
            "question",
            "passage",
            "instruction",
            "content",
            "body",
            "answer",
            "section",
            "option",
            "comprehension",
            "paragraph",
            "poem",
            "essay",
            "note",
            "items",
            "list",
        )
    ):
        return "textarea"
    if "date" in low:
        return "date"
    if any(kw in low for kw in ("marks", "mm", "duration", "minutes", "roll")):
        return "text"
    return "text"


def _capture_root_namespaces(xml_bytes: bytes) -> list[tuple[str, str]]:
    """Extract xmlns:prefix='uri' declarations from the root element opening tag."""
    m_root = re.search(rb"<(?![?!])[^>]+>", xml_bytes)
    header = m_root.group(0) if m_root else xml_bytes[:4096]
    pairs: list[tuple[str, str]] = []
    seen: set[str] = set()
    for m in XMLNS_RE.finditer(header):
        prefix = m.group(1).decode("ascii", errors="ignore")
        uri = m.group(2).decode("utf-8", errors="ignore")
        if prefix and uri and prefix not in seen:
            pairs.append((prefix, uri))
            seen.add(prefix)
    return pairs


def _register_xml_namespaces(xml_bytes: bytes) -> list[tuple[str, str]]:
    # Always keep the explicit 'w:' prefix (never register default "" for W_NS).
    pairs = _capture_root_namespaces(xml_bytes)
    ET.register_namespace("w", W_NS)
    for prefix, uri in pairs:
        if prefix == "w":
            continue
        ET.register_namespace(prefix, uri)
    return pairs


def _restore_dropped_namespaces(serialized: bytes, original_pairs: list[tuple[str, str]]) -> bytes:
    """Re-inject any xmlns:prefix attrs dropped by ElementTree (keeps mc:Ignorable valid)."""
    m_root = re.search(rb"<[A-Za-z_][\w:.-]*([^>]*?)(/?)>", serialized[serialized.find(b"?>") + 2 if b"?>" in serialized else 0 :])
    if not m_root:
        return serialized
    offset = serialized.find(b"?>") + 2 if b"?>" in serialized else 0
    tag_start = offset + m_root.start()
    attrs_start = offset + m_root.start(1)
    attrs_end = offset + m_root.end(1)
    attrs_bytes = serialized[attrs_start:attrs_end]
    missing: list[bytes] = []
    for prefix, uri in original_pairs:
        needle = f'xmlns:{prefix}="'.encode("utf-8")
        if needle not in attrs_bytes:
            missing.append(f' xmlns:{prefix}="{uri}"'.encode("utf-8"))
    if not missing or tag_start < 0:
        return serialized
    return serialized[:attrs_end] + b"".join(missing) + serialized[attrs_end:]


def _split_segments(text: str, field_map: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    segments: list[dict[str, Any]] = []
    pos = 0
    for m in TOKEN_RE.finditer(text):
        start, end = m.span()
        if start > pos:
            segments.append({"kind": "locked", "text": text[pos:start]})
        raw_name = next((g for g in m.groups() if g is not None), "")
        key = _normalize_key(raw_name)
        token = m.group(0)
        if key not in field_map:
            field_map[key] = {
                "key": key,
                "label": _human_label(key, raw_name),
                "input_type": _infer_field_type(key),
                "required": True,
                "placeholder": "",
                "default_value": "",
                "tokens": [token],
            }
        elif token not in field_map[key]["tokens"]:
            field_map[key]["tokens"].append(token)
        segments.append(
            {
                "kind": "field",
                "key": key,
                "label": field_map[key]["label"],
                "input_type": field_map[key]["input_type"],
            }
        )
        pos = end
    if pos < len(text):
        segments.append({"kind": "locked", "text": text[pos:]})
    return segments


def _extract_paragraph_text(p_elem: ET.Element) -> str:
    parts: list[str] = []
    for node in p_elem.iter():
        if node.tag == W_T and node.text:
            parts.append(node.text)
        elif node.tag == W_BR:
            parts.append("\n")
        elif node.tag == W_TAB:
            parts.append("    ")
    return "".join(parts)


def scan_docx_template(docx_bytes: bytes) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Scan DOCX bytes for editable fields and build locked preview blocks."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(docx_bytes))
    except zipfile.BadZipFile as exc:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid DOCX File",
            detail="Uploaded file is not a valid .docx document.",
        ) from exc

    with zf:
        total_uncompressed = sum(info.file_size for info in zf.infolist())
        if total_uncompressed > MAX_UNCOMPRESSED_BYTES:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="DOCX Too Large",
                detail="Document expands beyond safe limit (50 MB).",
            )
        if "word/document.xml" not in zf.namelist():
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="Invalid DOCX Structure",
                detail="Missing word/document.xml inside uploaded file.",
            )

        field_map: dict[str, dict[str, Any]] = {}
        blocks: list[dict[str, Any]] = []

        header_parts = sorted(
            n for n in zf.namelist() if re.match(r"^word/header\d*\.xml$", n)
        )
        footer_parts = sorted(
            n for n in zf.namelist() if re.match(r"^word/footer\d*\.xml$", n)
        )

        # Scan headers first so header placeholders appear at top
        for part in header_parts:
            root = ET.fromstring(zf.read(part))
            for p in root.iter(W_P):
                txt = _extract_paragraph_text(p).strip()
                if txt:
                    blocks.append(
                        {"type": "header", "segments": _split_segments(txt, field_map)}
                    )

        doc_root = ET.fromstring(zf.read("word/document.xml"))
        body = doc_root.find(W_BODY)
        if body is not None:
            for child in body:
                if child.tag == W_P:
                    txt = _extract_paragraph_text(child)
                    if txt.strip():
                        blocks.append(
                            {
                                "type": "paragraph",
                                "segments": _split_segments(txt, field_map),
                            }
                        )
                elif child.tag == W_TBL:
                    tbl_rows: list[list[dict[str, Any]]] = []
                    for tr in child.findall(W_TR):
                        cells: list[dict[str, Any]] = []
                        for tc in tr.findall(W_TC):
                            p_texts = [
                                _extract_paragraph_text(p)
                                for p in tc.findall(W_P)
                            ]
                            joined = "\n".join(t for t in p_texts if t.strip())
                            cells.append({"segments": _split_segments(joined, field_map)})
                        if cells:
                            tbl_rows.append(cells)
                    if tbl_rows:
                        blocks.append({"type": "table", "rows": tbl_rows})

        for part in footer_parts:
            root = ET.fromstring(zf.read(part))
            for p in root.iter(W_P):
                txt = _extract_paragraph_text(p).strip()
                if txt:
                    blocks.append(
                        {"type": "footer", "segments": _split_segments(txt, field_map)}
                    )

    return list(field_map.values()), blocks


def _replace_tokens_in_paragraph(
    p_elem: ET.Element,
    values_by_key: dict[str, str],
) -> bool:
    """Replace placeholders inside a single <w:p>, handling split <w:t> runs."""
    t_elems = list(p_elem.iter(W_T))
    if not t_elems:
        return False

    spans: list[tuple[int, int, ET.Element]] = []
    full_parts: list[str] = []
    cursor = 0
    for te in t_elems:
        txt = te.text or ""
        spans.append((cursor, cursor + len(txt), te))
        full_parts.append(txt)
        cursor += len(txt)

    full_text = "".join(full_parts)
    if not TOKEN_RE.search(full_text):
        return False

    matches = list(TOKEN_RE.finditer(full_text))
    changed = False
    # Replace right-to-left so character offsets stay valid
    for m in reversed(matches):
        raw_name = next((g for g in m.groups() if g is not None), "")
        key = _normalize_key(raw_name)
        replacement = values_by_key.get(key)
        if replacement is None:
            continue
        start, end = m.span()
        overlapping = [
            (s, e, el) for s, e, el in spans if e > start and s < end
        ]
        if not overlapping:
            continue
        first_s, first_e, first_el = overlapping[0]
        last_s, last_e, last_el = overlapping[-1]

        prefix = (first_el.text or "")[: max(0, start - first_s)]
        suffix = (last_el.text or "")[max(0, end - last_s) :]

        if len(overlapping) == 1:
            first_el.text = f"{prefix}{replacement}{suffix}"
        else:
            first_el.text = f"{prefix}{replacement}"
            for _, _, mid_el in overlapping[1:-1]:
                mid_el.text = ""
            last_el.text = suffix
            last_el.set(XML_SPACE_ATTR, "preserve")
        first_el.set(XML_SPACE_ATTR, "preserve")
        changed = True

    if changed:
        # Convert '\n' inside any <w:t> into OOXML <w:br/> elements
        for r_elem in list(p_elem.findall(W_R)):
            for child in list(r_elem):
                if child.tag == W_T and child.text and "\n" in child.text:
                    lines = child.text.split("\n")
                    insert_at = list(r_elem).index(child)
                    r_elem.remove(child)
                    for idx, line in enumerate(lines):
                        new_t = ET.Element(W_T)
                        new_t.set(XML_SPACE_ATTR, "preserve")
                        new_t.text = line
                        r_elem.insert(insert_at, new_t)
                        insert_at += 1
                        if idx < len(lines) - 1:
                            r_elem.insert(insert_at, ET.Element(W_BR))
                            insert_at += 1
    return changed


def fill_docx_template(docx_bytes: bytes, values_by_key: dict[str, str]) -> bytes:
    """Fill placeholder fields in a DOCX while locking all surrounding formatting."""
    out_buf = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(docx_bytes), "r") as zin, zipfile.ZipFile(
        out_buf, "w", compression=zipfile.ZIP_DEFLATED
    ) as zout:
        for info in zin.infolist():
            raw = zin.read(info.filename)
            if re.match(r"^word/(document|header\d*|footer\d*)\.xml$", info.filename):
                orig_ns = _register_xml_namespaces(raw)
                root = ET.fromstring(raw)
                modified = False
                for p in root.iter(W_P):
                    if _replace_tokens_in_paragraph(p, values_by_key):
                        modified = True
                if modified:
                    serialized = ET.tostring(root, encoding="utf-8", xml_declaration=True)
                    raw = _restore_dropped_namespaces(serialized, orig_ns)
            zout.writestr(info, raw)
    return out_buf.getvalue()


def _match_score(
    tpl: dict[str, Any],
    paper_type: str,
    level_type: str,
    class_label: str,
    subject: str,
) -> int:
    if str(tpl.get("paper_type") or "").strip().lower() != paper_type.strip().lower():
        return -1
    if str(tpl.get("level_type") or "").strip().lower() != level_type.strip().lower():
        return -1

    tpl_cls = str(tpl.get("class_label") or "").strip().lower()
    tpl_sub = str(tpl.get("subject") or "").strip().lower()
    req_cls = class_label.strip().lower()
    req_sub = subject.strip().lower()

    if tpl_cls and tpl_cls != req_cls:
        return -1
    if tpl_sub and tpl_sub != req_sub:
        return -1

    score = 1
    if tpl_cls and tpl_cls == req_cls:
        score += 4
    if tpl_sub and tpl_sub == req_sub:
        score += 8
    return score


async def list_templates(
    session: AsyncSession,
    principal: AuthPrincipal,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    settings_row = await _ensure_settings(session, school_id)
    items = _read_items(settings_row)
    items.sort(key=lambda x: str(x.get("updated_at") or x.get("created_at") or ""), reverse=True)
    return {
        "is_admin": _is_admin(principal),
        "paper_types": PAPER_TYPES,
        "level_types": [{"id": k, "label": v} for k, v in LEVEL_TYPES.items()],
        "items": items,
    }


async def match_template(
    session: AsyncSession,
    principal: AuthPrincipal,
    *,
    paper_type: str,
    level_type: str,
    class_label: str = "",
    subject: str = "",
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    settings_row = await _ensure_settings(session, school_id)
    items = _read_items(settings_row)

    best: dict[str, Any] | None = None
    best_score = -1
    for tpl in items:
        sc = _match_score(tpl, paper_type, level_type, class_label, subject)
        if sc > best_score:
            best = tpl
            best_score = sc

    return {
        "matched": best is not None,
        "match_score": best_score,
        "template": best,
    }


async def upload_template(
    session: AsyncSession,
    principal: AuthPrincipal,
    *,
    name: str,
    paper_type: str,
    level_type: str,
    class_label: str,
    subject: str,
    filename: str,
    content: bytes,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Administrator / Exam Controller can upload DOCX question paper formats.",
        )

    pt = paper_type.strip()
    if pt not in PAPER_TYPES:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Paper Type",
            detail=f"Paper type must be one of: {', '.join(PAPER_TYPES)}.",
        )
    lt = level_type.strip()
    if lt not in LEVEL_TYPES:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Level Type",
            detail="Type must be type_1 (Kindergarten), type_2 (1 to 4), or type_3 (5 to 10th).",
        )
    if not filename.lower().endswith(".docx"):
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="DOCX Required",
            detail="Please upload a Microsoft Word .docx template file.",
        )
    if not content or len(content) > MAX_TEMPLATE_BYTES:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid File Size",
            detail="DOCX template must be non-empty and at most 10 MB.",
        )

    fields, blocks = scan_docx_template(content)
    template_id = str(uuid.uuid4())
    dest = _template_path(school_id, template_id)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(content)

    now_iso = datetime.now(UTC).isoformat()
    clean_cls = class_label.strip()
    clean_sub = subject.strip()
    auto_name = (
        name.strip()
        or f"{pt} • {LEVEL_TYPES[lt]}"
        + (f" • {clean_cls}" if clean_cls else "")
        + (f" • {clean_sub}" if clean_sub else " • All Subjects")
    )

    record: dict[str, Any] = {
        "id": template_id,
        "name": auto_name[:140],
        "paper_type": pt,
        "level_type": lt,
        "level_label": LEVEL_TYPES[lt],
        "class_label": clean_cls[:80],
        "subject": clean_sub[:80],
        "filename": os.path.basename(filename)[:160],
        "size_bytes": len(content),
        "fields": fields,
        "blocks": blocks,
        "created_by": principal.user.full_name,
        "created_at": now_iso,
        "updated_at": now_iso,
    }

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = _read_items(settings_row)
    items.insert(0, record)
    nd[STORE_KEY] = items
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return record


async def update_template_meta(
    session: AsyncSession,
    principal: AuthPrincipal,
    template_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Administrator / Exam Controller can modify DOCX format settings.",
        )

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = _read_items(settings_row)
    target = next((x for x in items if str(x.get("id")) == template_id), None)
    if target is None:
        raise AppError(status_code=404, title="Not Found", detail="Template not found.")

    if "name" in payload and str(payload["name"]).strip():
        target["name"] = str(payload["name"]).strip()[:140]
    if "class_label" in payload:
        target["class_label"] = str(payload["class_label"] or "").strip()[:80]
    if "subject" in payload:
        target["subject"] = str(payload["subject"] or "").strip()[:80]
    if isinstance(payload.get("fields"), list):
        by_key = {str(f.get("key")): f for f in payload["fields"] if isinstance(f, dict)}
        for fld in target.get("fields") or []:
            override = by_key.get(str(fld.get("key")))
            if override:
                if "label" in override and str(override["label"]).strip():
                    fld["label"] = str(override["label"]).strip()[:100]
                if override.get("input_type") in {"text", "textarea", "date"}:
                    fld["input_type"] = override["input_type"]
                if "required" in override:
                    fld["required"] = bool(override["required"])
                if "placeholder" in override:
                    fld["placeholder"] = str(override["placeholder"] or "")[:160]
                if "default_value" in override:
                    fld["default_value"] = str(override["default_value"] or "")[:500]
    target["updated_at"] = datetime.now(UTC).isoformat()

    nd[STORE_KEY] = items
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return target


async def get_template_file(
    session: AsyncSession,
    principal: AuthPrincipal,
    template_id: str,
) -> tuple[Path, str]:
    school_id = _require_staff(principal)
    settings_row = await _ensure_settings(session, school_id)
    target = next((x for x in _read_items(settings_row) if str(x.get("id")) == template_id), None)
    if target is None:
        raise AppError(status_code=404, title="Not Found", detail="Template not found.")
    path = _template_path(school_id, template_id)
    if not path.is_file():
        raise AppError(
            status_code=404,
            title="File Missing",
            detail="Template DOCX file was not found on disk. Please re-upload it.",
        )
    return path, str(target.get("filename") or "question_paper_template.docx")


async def delete_template(
    session: AsyncSession,
    principal: AuthPrincipal,
    template_id: str,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Administrator / Exam Controller can delete DOCX formats.",
        )

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = _read_items(settings_row)
    kept = [x for x in items if str(x.get("id")) != template_id]
    if len(kept) == len(items):
        raise AppError(status_code=404, title="Not Found", detail="Template not found.")
    path = _template_path(school_id, template_id)
    if path.exists():
        path.unlink(missing_ok=True)

    nd[STORE_KEY] = kept
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return {"deleted": True, "id": template_id}


async def generate_filled_docx(
    session: AsyncSession,
    principal: AuthPrincipal,
    template_id: str,
    values: dict[str, Any],
) -> tuple[bytes, str, dict[str, Any]]:
    school_id = _require_staff(principal)
    settings_row = await _ensure_settings(session, school_id)
    target = next((x for x in _read_items(settings_row) if str(x.get("id")) == template_id), None)
    if target is None:
        raise AppError(status_code=404, title="Not Found", detail="Template not found.")

    path = _template_path(school_id, template_id)
    if not path.is_file():
        raise AppError(
            status_code=404,
            title="File Missing",
            detail="Template DOCX file was not found on disk. Please re-upload it.",
        )

    allowed_keys = {str(f.get("key")) for f in (target.get("fields") or [])}
    clean_values: dict[str, str] = {}
    for k, v in (values or {}).items():
        nk = _normalize_key(str(k))
        if nk in allowed_keys or str(k) in allowed_keys:
            clean_values[nk] = str(v if v is not None else "")

    filled_bytes = fill_docx_template(path.read_bytes(), clean_values)
    base_name = re.sub(r"[^A-Za-z0-9_-]+", "_", str(target.get("name") or "question_paper"))
    out_name = f"{base_name.strip('_')[:80]}_{datetime.now(UTC).strftime('%Y%m%d')}.docx"
    return filled_bytes, out_name, target


async def generate_and_submit_to_admin(
    session: AsyncSession,
    principal: AuthPrincipal,
    template_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    values = payload.get("values") if isinstance(payload.get("values"), dict) else {}
    filled_bytes, out_name, tpl = await generate_filled_docx(session, principal, template_id, values)

    exam_name = str(payload.get("exam_name") or tpl.get("paper_type") or "Question Paper").strip()
    class_label = str(payload.get("class_label") or tpl.get("class_label") or "").strip()
    subject = str(payload.get("subject") or tpl.get("subject") or "").strip()
    copies = max(0, int(payload.get("copies") or 0))
    deadline_at = str(payload.get("deadline_at") or "").strip()
    note = str(payload.get("submission_note") or "").strip()

    if not class_label or not subject:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Missing Class or Subject",
            detail="Please select both Class and Subject before submitting to Admin.",
        )

    qp = await self_submit_question_paper(
        session,
        principal,
        {
            "exam_name": exam_name,
            "class_label": class_label,
            "subject": subject,
            "copies": copies,
            "deadline_at": deadline_at,
            "submission_note": note or f"Created using locked format: {tpl.get('name')}",
        },
    )
    updated_qp = await upload_question_paper_file(
        session,
        principal,
        str(qp["id"]),
        filename=out_name,
        content=filled_bytes,
        submission_note=note or f"Created using locked format: {tpl.get('name')}",
    )
    return updated_qp


def convert_docx_bytes_to_pdf(docx_bytes: bytes, base_stem: str = "question_paper") -> bytes:
    """Write temp DOCX, convert to PDF via LibreOffice headless, and delete temp files."""
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        raise AppError(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            title="PDF Converter Unavailable",
            detail=(
                "LibreOffice is not installed in the backend container yet. "
                "Rebuild the backend image to enable exact DOCX-to-PDF conversion, "
                "or download the .docx directly."
            ),
        )
    safe_stem = re.sub(r"[^A-Za-z0-9_-]+", "_", base_stem).strip("_")[:60] or "question_paper"
    with tempfile.TemporaryDirectory(prefix="scholaos_qp_") as tmpdir:
        tmp_path = Path(tmpdir)
        docx_path = tmp_path / f"{safe_stem}.docx"
        pdf_path = tmp_path / f"{safe_stem}.pdf"
        lo_profile = tmp_path / "lo_profile"
        lo_profile.mkdir(parents=True, exist_ok=True)
        docx_path.write_bytes(docx_bytes)
        cmd = [
            soffice,
            f"-env:UserInstallation=file://{lo_profile}",
            "--headless",
            "--norestore",
            "--nodefault",
            "--convert-to",
            "pdf",
            "--outdir",
            str(tmp_path),
            str(docx_path),
        ]
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise AppError(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                title="PDF Conversion Timeout",
                detail="LibreOffice took too long converting the question paper. Try again or download .docx.",
            ) from exc
        if proc.returncode != 0 or not pdf_path.is_file():
            err_msg = (proc.stderr or proc.stdout or "").strip()[:300]
            raise AppError(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                title="PDF Conversion Failed",
                detail=f"Failed to convert DOCX to PDF.{f' ({err_msg})' if err_msg else ''}",
            )
        return pdf_path.read_bytes()


async def generate_filled_pdf(
    session: AsyncSession,
    principal: AuthPrincipal,
    template_id: str,
    values: dict[str, Any],
) -> tuple[bytes, str, dict[str, Any]]:
    import asyncio

    docx_bytes, docx_name, tpl = await generate_filled_docx(
        session, principal, template_id, values
    )
    stem = docx_name[:-5] if docx_name.lower().endswith(".docx") else docx_name
    pdf_bytes = await asyncio.to_thread(convert_docx_bytes_to_pdf, docx_bytes, stem)
    return pdf_bytes, f"{stem}.pdf", tpl


async def generate_and_submit_to_admin_v2(
    session: AsyncSession,
    principal: AuthPrincipal,
    template_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Generate filled DOCX, convert to PDF (deleting temp DOCX) when LibreOffice is available, and submit."""
    import asyncio

    values = payload.get("values") if isinstance(payload.get("values"), dict) else {}
    docx_bytes, docx_name, tpl = await generate_filled_docx(
        session, principal, template_id, values
    )
    stem = docx_name[:-5] if docx_name.lower().endswith(".docx") else docx_name
    attach_name = docx_name
    attach_bytes = docx_bytes
    used_pdf = False
    if shutil.which("soffice") or shutil.which("libreoffice"):
        try:
            attach_bytes = await asyncio.to_thread(convert_docx_bytes_to_pdf, docx_bytes, stem)
            attach_name = f"{stem}.pdf"
            used_pdf = True
        except AppError:
            used_pdf = False

    exam_name = str(payload.get("exam_name") or tpl.get("paper_type") or "Question Paper").strip()
    class_label = str(payload.get("class_label") or tpl.get("class_label") or "").strip()
    subject = str(payload.get("subject") or tpl.get("subject") or "").strip()
    copies = max(0, int(payload.get("copies") or 0))
    deadline_at = str(payload.get("deadline_at") or "").strip()
    note = str(payload.get("submission_note") or "").strip()
    default_note = (
        f"Created using locked format: {tpl.get('name')} ({'PDF from DOCX' if used_pdf else 'DOCX'})"
    )

    if not class_label or not subject:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Missing Class or Subject",
            detail="Please select both Class and Subject before submitting to Admin.",
        )

    qp = await self_submit_question_paper(
        session,
        principal,
        {
            "exam_name": exam_name,
            "class_label": class_label,
            "subject": subject,
            "copies": copies,
            "deadline_at": deadline_at,
            "submission_note": note or default_note,
        },
    )
    updated_qp = await upload_question_paper_file(
        session,
        principal,
        str(qp["id"]),
        filename=attach_name,
        content=attach_bytes,
        submission_note=note or default_note,
    )
    draft_id = str(payload.get("draft_id") or "").strip()
    if draft_id:
        await delete_draft(session, principal, draft_id, ignore_missing=True)
    return {**updated_qp, "submitted_format": "pdf" if used_pdf else "docx"}


def _read_drafts(settings_row: SchoolSettings) -> list[dict[str, Any]]:
    nd = settings_row.notification_defaults
    if not isinstance(nd, dict):
        return []
    raw = nd.get(DRAFTS_STORE_KEY)
    return [dict(x) for x in raw if isinstance(x, dict)] if isinstance(raw, list) else []


async def list_drafts(
    session: AsyncSession,
    principal: AuthPrincipal,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    uid = str(principal.user.id)
    settings_row = await _ensure_settings(session, school_id)
    mine = [d for d in _read_drafts(settings_row) if str(d.get("user_id") or "") == uid]
    mine.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
    return {"items": mine}


async def save_draft(
    session: AsyncSession,
    principal: AuthPrincipal,
    template_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    uid = str(principal.user.id)
    settings_row = await _ensure_settings(session, school_id)
    tpl = next((x for x in _read_items(settings_row) if str(x.get("id")) == template_id), None)
    if tpl is None:
        raise AppError(status_code=404, title="Not Found", detail="Template not found.")

    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    all_drafts = _read_drafts(settings_row)
    now_iso = datetime.now(UTC).isoformat()

    req_draft_id = str(payload.get("draft_id") or "").strip()
    class_label = str(payload.get("class_label") or "").strip()[:80]
    subject = str(payload.get("subject") or "").strip()[:80]
    raw_values = payload.get("values") if isinstance(payload.get("values"), dict) else {}
    clean_values = {str(k): str(v if v is not None else "")[:8000] for k, v in raw_values.items()}

    existing_idx: int | None = None
    if req_draft_id:
        existing_idx = next(
            (
                i
                for i, d in enumerate(all_drafts)
                if str(d.get("id")) == req_draft_id and str(d.get("user_id")) == uid
            ),
            None,
        )
    if existing_idx is None:
        existing_idx = next(
            (
                i
                for i, d in enumerate(all_drafts)
                if str(d.get("user_id")) == uid
                and str(d.get("template_id")) == template_id
                and str(d.get("class_label") or "").strip().lower() == class_label.lower()
                and str(d.get("subject") or "").strip().lower() == subject.lower()
            ),
            None,
        )

    record: dict[str, Any] = {
        "id": str(all_drafts[existing_idx]["id"]) if existing_idx is not None else str(uuid.uuid4()),
        "user_id": uid,
        "template_id": template_id,
        "template_name": str(tpl.get("name") or ""),
        "paper_type": str(payload.get("paper_type") or tpl.get("paper_type") or ""),
        "level_type": str(payload.get("level_type") or tpl.get("level_type") or ""),
        "class_label": class_label,
        "subject": subject,
        "exam_name": str(payload.get("exam_name") or "")[:120],
        "copies": str(payload.get("copies") or "")[:20],
        "deadline_at": str(payload.get("deadline_at") or "")[:30],
        "submission_note": str(payload.get("submission_note") or "")[:500],
        "values": clean_values,
        "updated_at": now_iso,
    }

    if existing_idx is not None:
        all_drafts[existing_idx] = record
    else:
        all_drafts.insert(0, record)

    # Keep at most 40 drafts per user
    mine_kept: list[dict[str, Any]] = []
    others: list[dict[str, Any]] = []
    for d in all_drafts:
        if str(d.get("user_id") or "") == uid:
            mine_kept.append(d)
        else:
            others.append(d)
    mine_kept.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
    nd[DRAFTS_STORE_KEY] = mine_kept[:40] + others
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return record


async def delete_draft(
    session: AsyncSession,
    principal: AuthPrincipal,
    draft_id: str,
    *,
    ignore_missing: bool = False,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    uid = str(principal.user.id)
    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    all_drafts = _read_drafts(settings_row)
    kept = [
        d
        for d in all_drafts
        if not (str(d.get("id")) == draft_id and str(d.get("user_id") or "") == uid)
    ]
    if len(kept) == len(all_drafts):
        if ignore_missing:
            return {"deleted": False, "id": draft_id}
        raise AppError(status_code=404, title="Not Found", detail="Draft not found.")

    nd[DRAFTS_STORE_KEY] = kept
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return {"deleted": True, "id": draft_id}
