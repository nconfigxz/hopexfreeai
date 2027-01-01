"""On-demand readers for files attached to HopeXAI's web chat."""
from __future__ import annotations

import io
import re
import zipfile
import zlib
from html import unescape
from xml.etree import ElementTree

from .file_store import FileStore, StoredFile

_FILE_REF = re.compile(r"\u2063file:\s*([A-Za-z0-9_-]{16,64})\|")
_MAX_ARCHIVE_MEMBER_BYTES = 50_000_000
_MAX_OFFICE_EXPANDED_BYTES = 100_000_000


def attached_file_ids(messages: list[dict]) -> set[str]:
    ids: set[str] = set()
    for message in messages:
        content = message.get("content")
        if isinstance(content, str):
            ids.update(_FILE_REF.findall(content))
        elif isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and isinstance(part.get("text"), str):
                    ids.update(_FILE_REF.findall(part["text"]))
    return ids


def _natural_key(value: str) -> list[object]:
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", value)]


def _xml_text(xml: bytes) -> str:
    root = ElementTree.fromstring(xml)
    lines: list[str] = []
    for node in root.iter():
        if node.tag.endswith("}p") or node.tag in {"p", "h"}:
            text = "".join(part.text or "" for part in node.iter() if part.tag.endswith("}t") or part.tag in {"t", "span"})
            if text.strip():
                lines.append(text)
    if not lines:
        lines = ["".join(node.itertext()) for node in root.iter() if node.tag.endswith("}t") and (node.text or "").strip()]
    return "\n".join(lines)


def _office_text(data: bytes, extension: str) -> str:
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        names = archive.namelist()
        total_size = 0
        def read_part(name: str) -> bytes:
            nonlocal total_size
            info = archive.getinfo(name)
            if info.file_size > _MAX_ARCHIVE_MEMBER_BYTES:
                raise ValueError("Office document contains an XML part exceeding the safe extraction size")
            total_size += info.file_size
            if total_size > _MAX_OFFICE_EXPANDED_BYTES:
                raise ValueError("Office document exceeds the safe total extraction size")
            return archive.read(info)
        if extension == "docx":
            selected = [name for name in names if re.fullmatch(r"word/(document|header\d*|footer\d*|footnotes)\.xml", name)]
            return "\n\n".join(f"[{name}]\n{_xml_text(read_part(name))}" for name in sorted(selected, key=_natural_key))
        if extension == "pptx":
            selected = [name for name in names if re.fullmatch(r"ppt/(slides/slide|notesSlides/notesSlide)\d+\.xml", name)]
            return "\n\n".join(f"[{name}]\n{_xml_text(read_part(name))}" for name in sorted(selected, key=_natural_key))
        if extension == "xlsx":
            shared: list[str] = []
            if "xl/sharedStrings.xml" in names:
                root = ElementTree.fromstring(read_part("xl/sharedStrings.xml"))
                shared = ["".join(node.itertext()) for node in root]
            selected = [name for name in names if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", name)]
            sheets: list[str] = []
            for name in sorted(selected, key=_natural_key):
                root = ElementTree.fromstring(read_part(name))
                rows: list[str] = []
                for row in (node for node in root.iter() if node.tag.endswith("}row")):
                    values: list[str] = []
                    for cell in (node for node in row if node.tag.endswith("}c")):
                        kind = cell.attrib.get("t", "")
                        value = cell.find("{*}v")
                        raw = value.text if value is not None and value.text is not None else ""
                        if kind == "s" and raw.isdigit():
                            raw = shared[int(raw)] if int(raw) < len(shared) else ""
                        elif kind == "inlineStr":
                            raw = "".join(cell.itertext())
                        values.append(raw)
                    rows.append("\t".join(values))
                sheets.append(f"[{name}]\n" + "\n".join(rows))
            return "\n\n".join(sheets)
        if extension in {"odt", "ods", "odp"} and "content.xml" in names:
            return _xml_text(read_part("content.xml"))
        if extension == "epub":
            html_files = sorted((name for name in names if name.lower().endswith((".html", ".htm", ".xhtml"))), key=_natural_key)
            return "\n\n".join(f"[{name}]\n{_plain_html(read_part(name))}" for name in html_files)
    raise ValueError(f"unsupported or empty {extension.upper()} document")


def _plain_html(data: bytes) -> str:
    source = data.decode("utf-8", errors="replace")
    source = re.sub(r"(?is)<(script|style)\b[^>]*>.*?</\1\s*>", "", source)
    source = re.sub(r"(?i)<br\s*/?>|</(?:p|div|li|tr|h[1-6])\s*>", "\n", source)
    source = re.sub(r"<[^>]*>", " ", source)
    return unescape(re.sub(r"[ \t]+", " ", source))


def _pdf_fallback(data: bytes) -> str:
    raw = data.decode("latin-1")
    out: list[str] = []
    for match in re.finditer(r"stream\r?\n", raw):
        end = raw.find("endstream", match.end())
        if end < 0:
            break
        header = raw[max(0, match.start() - 500):match.start()]
        body = raw[match.end():end].rstrip("\r\n")
        if "FlateDecode" in header:
            try:
                start = match.end()
                length = len(raw[match.end():end].rstrip("\r\n"))
                body = zlib.decompress(data[start:start + length]).decode("latin-1")
            except (zlib.error, UnicodeDecodeError):
                continue
        for block in re.findall(r"\bBT\b([\s\S]*?)\bET\b", body):
            for value in re.findall(r"\(((?:\\[\s\S]|[^\\)])*)\)|T\*|T[dD]\b", block):
                if not value:
                    out.append(" ")
                    continue
                value = re.sub(r"\\([0-7]{1,3}|[\s\S])", lambda m: chr(int(m.group(1), 8)) if m.group(1)[:1].isdigit() else {"n": "\n", "r": "", "t": "\t"}.get(m.group(1), m.group(1)), value)
                out.append(value)
            out.append("\n")
    return "".join(out)


def read_attachment(file: StoredFile) -> str:
    extension = file.name.rsplit(".", 1)[-1].lower() if "." in file.name else ""
    data = file.data
    if data.startswith(b"%PDF") or extension == "pdf":
        try:
            from pypdf import PdfReader
            pages = PdfReader(io.BytesIO(data)).pages
            text = "\n\n".join(page.extract_text() or "" for page in pages)
        except ImportError:
            text = _pdf_fallback(data)
        if not text.strip():
            raise ValueError("no selectable text found in this PDF; scanned pages need OCR")
        return text
    if extension in {"docx", "pptx", "xlsx", "odt", "ods", "odp", "epub"}:
        return _office_text(data, extension)
    if data.startswith(b"PK\x03\x04") or extension == "zip":
        raise ValueError("this is a ZIP archive; use zip_list and zip_read to inspect its files")
    if data.startswith(b"\x1f\x8b"):
        raise ValueError("GZIP archives are not supported yet; unzip it before attaching")
    if b"\x00" in data[:8192]:
        raise ValueError("this appears to be a binary file, not readable text")
    if data.startswith(b"\xef\xbb\xbf"):
        return data.decode("utf-8-sig")
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode("cp1252")


def extract_local(name: str, data: bytes, mode: str = "text", member: str = "", archive_member: str = "") -> str:
    """Stateless extraction for files the browser keeps locally; nothing is stored server-side."""
    file = StoredFile("local0000000000", name, "application/octet-stream", data, 0, 0, "local")
    if mode == "text":
        return read_attachment(file)
    if mode == "zip_list":
        with _get_zip(file, archive_member) as archive:
            entries = archive.infolist()
            return f"{len(entries)} entries in {archive_member or name}:\n" + "\n".join(
                f"{entry.filename}\t{entry.file_size} bytes" for entry in entries
            )
    if mode in {"zip_read", "extract_zip"}:
        if not member:
            raise ValueError("member must be the exact path of an archive entry")
        with _get_zip(file, archive_member) as archive:
            try:
                info = archive.getinfo(member)
            except KeyError:
                raise ValueError(f"archive has no entry named {member!r}") from None
            if info.is_dir():
                raise ValueError("selected archive entry is a directory")
            if info.file_size > _MAX_ARCHIVE_MEMBER_BYTES:
                raise ValueError("archive entry exceeds the safe extraction size")
            member_data = archive.read(info)
        extracted = StoredFile("local0000000000", member, "application/octet-stream", member_data, 0, 0, "local")
        return read_attachment(extracted)
    raise ValueError("Unknown extraction mode.")


def _zip_bytes(file: StoredFile, archive_member: str) -> bytes:
    if not archive_member:
        return file.data
    with zipfile.ZipFile(io.BytesIO(file.data)) as archive:
        try:
            info = archive.getinfo(archive_member)
        except KeyError:
            raise ValueError(f"archive has no entry named {archive_member!r}") from None
        if info.file_size > _MAX_ARCHIVE_MEMBER_BYTES:
            raise ValueError("nested archive member exceeds the safe extraction size")
        return archive.read(info)


def _get_zip(file: StoredFile, archive_member: str) -> zipfile.ZipFile:
    data = _zip_bytes(file, archive_member)
    try:
        return zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ValueError("selected file is not a valid ZIP archive") from exc


async def run_file_tool(
    name: str,
    args: dict,
    store: FileStore | None,
    allowed_ids: set[str],
    workspace_id: str = "default",
) -> tuple[bool, str]:
    if store is None:
        return False, "File tools are unavailable in this chat."
    if name == "file_list":
        files = await store.list(allowed_ids, workspace=workspace_id)
        if not files:
            return True, "No active file attachments were found."
        return True, "Attached files (use these IDs with file tools):\n" + "\n".join(
            f"{item.file_id}\t{item.name}\t{item.content_type}\t{item.metadata()['size']} bytes" for item in files
        )
    file_id = str(args.get("file_id", ""))
    file = await store.get(file_id, allowed_ids, workspace_id)
    if file is None:
        return False, "That attachment is unavailable or expired. Ask the user to attach it again."
    try:
        if name == "file_read":
            return True, read_attachment(file)
        if name == "file_read_lines":
            start = int(args.get("start_line", ""))
            end = int(args.get("end_line", ""))
            if start < 1 or end < start:
                raise ValueError("line numbers are one-based; end_line must be at least start_line")
            lines = read_attachment(file).splitlines()
            selected = [f"{number}: {lines[number - 1]}" for number in range(start, min(end, len(lines)) + 1)]
            if not selected:
                return True, f"The file has {len(lines)} lines; no lines fall in the requested range."
            return True, f"Lines {start}-{min(end, len(lines))} of {len(lines)}:\n" + "\n".join(selected)
        if name == "file_search":
            query = str(args.get("query", ""))
            if not query:
                raise ValueError("query must not be empty")
            case_sensitive = str(args.get("case_sensitive", "false")).lower() == "true"
            needle = query if case_sensitive else query.casefold()
            lines = read_attachment(file).splitlines()
            hits = [f"{number}: {line}" for number, line in enumerate(lines, 1)
                    if needle in (line if case_sensitive else line.casefold())]
            if not hits:
                return True, f"No matches for {query!r} in {file.name}."
            return True, f"{len(hits)} matching lines in {file.name}:\n" + "\n".join(hits)
        if name == "zip_list":
            archive_member = str(args.get("archive_member", ""))
            with _get_zip(file, archive_member) as archive:
                entries = archive.infolist()
                return True, f"{len(entries)} entries in {archive_member or file.name}:\n" + "\n".join(
                    f"{entry.filename}\t{entry.file_size} bytes" for entry in entries
                )
        if name in {"zip_read", "extract_zip"}:
            archive_member = str(args.get("archive_member", ""))
            member = str(args.get("member", ""))
            if not member:
                raise ValueError("member must be the exact path of an archive entry")
            with _get_zip(file, archive_member) as archive:
                info = archive.getinfo(member)
                if info.is_dir():
                    raise ValueError("selected archive entry is a directory")
                if info.file_size > _MAX_ARCHIVE_MEMBER_BYTES:
                    raise ValueError("archive entry exceeds the safe extraction size")
                data = archive.read(info)
            extracted = StoredFile(file.file_id, member, "application/octet-stream", data, file.created_at, file.expires_at, workspace_id)
            return True, read_attachment(extracted)
        return False, "Unknown file tool."
    except Exception as exc:
        return False, f"File tool could not complete: {exc}"
