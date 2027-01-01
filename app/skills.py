"""Skill package validation and parsing for HopeXAI's browser-local Skills.

Skills are plain SKILL.md packages, multi-skill ZIP packs, nested folders, and
flat <name>.md files. Nothing in a package is executed; supporting files are
stored read-only by the browser and read on demand with read_skill_file.
"""
from __future__ import annotations

import base64
import hashlib
import io
import mimetypes
import re
import stat
import zipfile
from urllib.parse import urlsplit

try:  # PyYAML is a normal app dependency; the fallback keeps unit tests dependency-free.
    import yaml as _yaml
except Exception:  # pragma: no cover - exercised when PyYAML is not installed
    _yaml = None

MAX_ZIP_BYTES = 10_000_000
MAX_ZIP_BYTES_VERCEL = 4_000_000
MAX_ENTRIES = 200
MAX_UNCOMPRESSED_BYTES = 10_000_000
MAX_FILE_BYTES = 2_000_000
MAX_SKILLS = 50
MAX_NAME_CHARS = 64
MAX_DESCRIPTION_CHARS = 1024
MAX_INSTRUCTIONS_CHARS = 100_000
MAX_PATH_CHARS = 500
MAX_URL_REDIRECTS = 3
URL_TIMEOUT_SECONDS = 20.0

_NAME_RE = re.compile(r"[^a-z0-9]+")
_SKILL_NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class SkillError(ValueError):
    """A user-facing skill package validation or download error."""


def normalize_skill_name(value: object) -> str:
    raw = str(value or "").strip().lower()
    slug = _NAME_RE.sub("-", raw).strip("-")
    if len(slug) > MAX_NAME_CHARS:
        slug = slug[:MAX_NAME_CHARS].rstrip("-")
    if not slug:
        # Keep non-Latin names usable instead of rejecting them.
        digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:8]
        slug = f"skill-{digest}" if digest != "da39a3ee" else ""
    return slug


def _as_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    return str(value).strip()


def _clean_description(raw: object, instructions: str) -> str:
    description = " ".join(_as_text(raw).split())
    if not description:
        for line in instructions.splitlines():
            candidate = line.strip()
            if not candidate or candidate.startswith("```") or candidate.startswith("#"):
                continue
            candidate = re.sub(r"^[>\-*+\d.)\s]+", "", candidate)
            candidate = candidate.replace("**", "").replace("__", "").replace("`", "")
            candidate = " ".join(candidate.split())
            if candidate:
                description = candidate
                break
    if not description:
        description = "No description provided."
    if len(description) > MAX_DESCRIPTION_CHARS:
        description = description[: MAX_DESCRIPTION_CHARS - 1].rstrip() + "…"
    return description


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
        quote = value[0]
        inner = value[1:-1]
        if quote == '"':
            try:
                import json

                return str(json.loads(value))
            except ValueError:
                pass
        return inner.replace("''", "'").replace('\\"', '"')
    return value


def _simple_yaml(text: str) -> dict:
    """Small top-level YAML subset used only when PyYAML is unavailable."""
    data: dict[str, object] = {}
    lines = text.splitlines()
    index = 0
    while index < len(lines):
        line = lines[index]
        match = re.match(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$", line)
        if not match:
            index += 1
            continue
        key, value = match.group(1), match.group(2).strip()
        if value in {"|", "|-", "|+", ">", ">-", ">+"}:
            folded = value.startswith(">")
            block: list[str] = []
            index += 1
            while index < len(lines) and (not lines[index].strip() or lines[index][:1] in {" ", "\t"}):
                block.append(lines[index])
                index += 1
            indent = min((len(item) - len(item.lstrip()) for item in block if item.strip()), default=0)
            cleaned = [item[indent:] if len(item) >= indent else item for item in block]
            if folded:
                data[key] = " ".join(part.strip() for part in cleaned if part.strip())
            else:
                data[key] = "\n".join(cleaned).strip()
            continue
        data[key] = _unquote(value)
        index += 1
    return data


def parse_frontmatter(text: str) -> tuple[dict, str]:
    text = text.replace("\ufeff", "").replace("\r\n", "\n").replace("\r", "\n")
    lines = text.split("\n")
    if lines and lines[0].strip() == "---":
        closing = None
        for index in range(1, len(lines)):
            if lines[index].strip() in {"---", "..."}:
                closing = index
                break
        if closing is not None:
            raw = "\n".join(lines[1:closing])
            body = "\n".join(lines[closing + 1 :])
            meta: object = None
            if _yaml is not None:
                try:
                    meta = _yaml.safe_load(raw)
                except Exception:
                    meta = None
            if not isinstance(meta, dict):
                meta = _simple_yaml(raw)
            return meta, body
    return {}, text


def parse_skill_markdown(text: str, fallback_name: str) -> dict:
    if "\x00" in text:
        raise SkillError("SKILL.md contains a NUL byte and is not valid text.")
    meta, body = parse_frontmatter(text)
    fallback = normalize_skill_name(fallback_name)
    name = normalize_skill_name(meta.get("name") or meta.get("title") or fallback)
    if not name:
        raise SkillError("A skill needs a valid name (letters, digits and hyphens).")
    instructions = body.strip()
    if not instructions:
        raise SkillError(f"Skill {name!r} has no instructions after its frontmatter.")
    if len(instructions) > MAX_INSTRUCTIONS_CHARS:
        raise SkillError(
            f"Skill {name!r} has {len(instructions):,} characters of instructions; "
            f"the limit is {MAX_INSTRUCTIONS_CHARS:,}."
        )
    description = _clean_description(meta.get("description"), instructions)
    return {
        "name": name,
        "description": description,
        "instructions": instructions,
    }


def _check_zip_path(raw: str) -> str:
    if not isinstance(raw, str) or not raw:
        raise SkillError("ZIP contains an empty filename.")
    if "\x00" in raw:
        raise SkillError("ZIP contains a NUL byte in a filename.")
    if "\\" in raw:
        raise SkillError(f"ZIP path uses backslashes: {raw!r}. Repack it with forward slashes.")
    if len(raw) > MAX_PATH_CHARS:
        raise SkillError("ZIP contains a path longer than the safe limit.")
    directory = raw.endswith("/")
    trimmed = raw.rstrip("/")
    if not trimmed or trimmed.startswith("/") or re.match(r"^[A-Za-z]:", trimmed):
        raise SkillError(f"ZIP contains an absolute or invalid path: {raw!r}.")
    parts = trimmed.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        raise SkillError(f"ZIP contains an unsafe path: {raw!r}.")
    return "/".join(parts) + ("/" if directory else "")


def _content_type(path: str) -> str:
    guessed, _ = mimetypes.guess_type(path)
    return guessed or "application/octet-stream"


def _skill_from_parts(md_text: str, fallback_name: str, files: list[dict]) -> dict:
    parsed = parse_skill_markdown(md_text, fallback_name)
    parsed["files"] = files
    return parsed


def parse_zip_skills(
    data: bytes,
    *,
    max_zip_bytes: int = MAX_ZIP_BYTES,
    max_entries: int = MAX_ENTRIES,
    max_total_bytes: int = MAX_UNCOMPRESSED_BYTES,
    max_file_bytes: int = MAX_FILE_BYTES,
    max_skills: int = MAX_SKILLS,
) -> list[dict]:
    if not isinstance(data, (bytes, bytearray)):
        raise SkillError("Skill package must be a ZIP file.")
    if len(data) > max_zip_bytes:
        raise SkillError(f"Skill ZIP must be {max_zip_bytes // 1_000_000} MB or smaller.")
    try:
        archive = zipfile.ZipFile(io.BytesIO(bytes(data)))
    except (zipfile.BadZipFile, OSError):
        raise SkillError("That file is not a valid ZIP archive.") from None
    with archive:
        infos = archive.infolist()
        if not infos:
            raise SkillError("That ZIP archive is empty.")
        if len(infos) > max_entries:
            raise SkillError(f"ZIP has {len(infos)} entries; the limit is {max_entries}.")
        files_by_path: dict[str, zipfile.ZipInfo] = {}
        total_declared = 0
        for info in infos:
            raw_name = info.filename
            path = _check_zip_path(raw_name)
            if info.flag_bits & 0x1:
                raise SkillError("Encrypted ZIP files are not supported.")
            mode = (info.external_attr >> 16) & 0xFFFF
            if stat.S_ISLNK(mode):
                raise SkillError(f"Symbolic links are not allowed in skill packages: {raw_name!r}.")
            if info.is_dir() or path.endswith("/"):
                continue
            if info.compress_type not in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}:
                raise SkillError(f"Unsupported ZIP compression method for {path}.")
            if info.file_size > max_file_bytes:
                raise SkillError(f"{path} is {info.file_size:,} bytes; each file must be {max_file_bytes // 1_000_000} MB or smaller.")
            total_declared += info.file_size
            if total_declared > max_total_bytes:
                raise SkillError(f"Unpacked package exceeds the {max_total_bytes // 1_000_000} MB limit.")
            if path in files_by_path:
                raise SkillError(f"ZIP contains duplicate entry {path!r}.")
            files_by_path[path] = info

        def ignored(path: str) -> bool:
            parts = path.split("/")
            return "__MACOSX" in parts or parts[-1] in {".DS_Store", "Thumbs.db"}

        paths = [path for path in files_by_path if not ignored(path)]
        if not paths:
            raise SkillError("ZIP contains no skill files.")

        total_read = 0

        def read_bytes(path: str) -> bytes:
            nonlocal total_read
            info = files_by_path[path]
            try:
                raw = archive.read(info)
            except (zipfile.BadZipFile, RuntimeError, OSError, NotImplementedError) as exc:
                raise SkillError(f"Could not read {path} from the ZIP: {exc}") from None
            if len(raw) > max_file_bytes:
                raise SkillError(f"{path} expands beyond the {max_file_bytes // 1_000_000} MB per-file limit.")
            total_read += len(raw)
            if total_read > max_total_bytes:
                raise SkillError(f"Unpacked package exceeds the {max_total_bytes // 1_000_000} MB limit.")
            return raw

        def decode_md(path: str) -> str:
            raw = read_bytes(path)
            if b"\x00" in raw:
                raise SkillError(f"{path} contains a NUL byte and is not valid Markdown.")
            try:
                return raw.decode("utf-8-sig")
            except UnicodeDecodeError:
                raise SkillError(f"{path} must be UTF-8 text.") from None

        skill_md_paths = sorted(path for path in paths if path.rsplit("/", 1)[-1].lower() == "skill.md")
        skills: list[dict] = []
        if skill_md_paths:
            roots = sorted(
                ((path.rsplit("/", 1)[0] if "/" in path else "", path) for path in skill_md_paths),
                key=lambda item: len(item[0]),
                reverse=True,
            )
            supporting: dict[str, list[tuple[str, str]]] = {root: [] for root, _ in roots}
            skill_set = set(skill_md_paths)
            for path in paths:
                if path in skill_set:
                    continue
                match = None
                for root, _ in roots:
                    if root == "" or path.startswith(root + "/"):
                        match = root
                        break
                if match is None:
                    continue
                rel = path[len(match) + 1 :] if match else path
                supporting[match].append((rel, path))
            for root, md_path in sorted(roots, key=lambda item: item[1]):
                if len(skills) >= max_skills:
                    raise SkillError(f"ZIP contains more than {max_skills} skills.")
                md_text = decode_md(md_path)
                fallback = root.rsplit("/", 1)[-1] if root else md_path.rsplit("/", 1)[-1].rsplit(".", 1)[0]
                entries: list[dict] = []
                seen_rel: set[str] = set()
                for rel, path in sorted(supporting[root], key=lambda item: item[0]):
                    if rel in seen_rel:
                        continue
                    seen_rel.add(rel)
                    raw = read_bytes(path)
                    entries.append({
                        "path": rel,
                        "content_type": _content_type(rel),
                        "data": raw,
                    })
                skills.append(_skill_from_parts(md_text, fallback, entries))
        else:
            md_paths = [path for path in paths if path.lower().endswith((".md", ".markdown"))]
            non_readme = [path for path in md_paths if path.rsplit("/", 1)[-1].lower() != "readme.md"]
            if non_readme:
                md_paths = non_readme
            if not md_paths:
                raise SkillError("No SKILL.md or flat Markdown skill files were found in the ZIP.")
            if len(md_paths) > max_skills:
                raise SkillError(f"ZIP contains more than {max_skills} skills.")
            for path in sorted(md_paths):
                fallback = path.rsplit("/", 1)[-1].rsplit(".", 1)[0]
                skills.append(_skill_from_parts(decode_md(path), fallback, []))
        if not skills:
            raise SkillError("No usable skills were found in the ZIP.")
        names: set[str] = set()
        for skill in skills:
            if skill["name"] in names:
                raise SkillError(f"ZIP contains two skills named {skill['name']!r}.")
            names.add(skill["name"])
        return skills


def _parse_file_list(raw: object) -> list[dict]:
    files: list[dict] = []
    if raw is None:
        return files
    if isinstance(raw, dict):
        items = [{"path": path, "content": content} for path, content in raw.items()]
    elif isinstance(raw, list):
        items = raw
    else:
        raise SkillError("files must be a list of {path, content} objects or a path-to-content object.")
    total = 0
    seen: set[str] = set()
    for item in items:
        if isinstance(item, str):
            raise SkillError("Each supporting file needs a path and content.")
        if not isinstance(item, dict):
            raise SkillError("Each supporting file must be an object with path and content.")
        path = str(item.get("path", "")).strip()
        if not path:
            raise SkillError("Each supporting file needs a path.")
        checked = _check_zip_path(path)
        if checked.endswith("/"):
            raise SkillError(f"Supporting file path cannot be a directory: {path!r}.")
        if checked in seen:
            raise SkillError(f"Duplicate supporting file path: {checked!r}.")
        seen.add(checked)
        content = item.get("content", "")
        if not isinstance(content, (str, bytes, bytearray)):
            content = str(content)
        encoded = content.encode("utf-8") if isinstance(content, str) else bytes(content)
        if len(encoded) > MAX_FILE_BYTES:
            raise SkillError(f"{checked} is larger than the 2 MB supporting-file limit.")
        total += len(encoded)
        if total > MAX_UNCOMPRESSED_BYTES:
            raise SkillError("Supporting files exceed the 10 MB total limit.")
        declared_type = _as_text(item.get("content_type"))
        files.append({
            "path": checked,
            "content_type": declared_type[:120] or _content_type(checked),
            "data": encoded,
        })
    if len(files) > MAX_ENTRIES - 1:
        raise SkillError(f"A skill can have at most {MAX_ENTRIES - 1} supporting files.")
    return files


def parse_create_skill(args: dict) -> dict:
    if not isinstance(args, dict):
        raise SkillError("Install arguments must be an object.")
    raw_name = args.get("name")
    name = normalize_skill_name(raw_name)
    if not name:
        raise SkillError("A skill needs a name with at least one letter or digit.")
    instructions = args.get("instructions")
    if isinstance(instructions, (dict, list)):
        raise SkillError("instructions must be text.")
    instructions = "" if instructions is None else str(instructions).strip()
    if not instructions:
        raise SkillError("A skill needs instructions.")
    if "\x00" in instructions:
        raise SkillError("instructions contains a NUL byte.")
    if len(instructions) > MAX_INSTRUCTIONS_CHARS:
        raise SkillError(f"instructions exceeds the {MAX_INSTRUCTIONS_CHARS:,} character limit.")
    description = _clean_description(args.get("description"), instructions)
    files = _parse_file_list(args.get("files"))
    return {
        "name": name,
        "description": description,
        "instructions": instructions,
        "files": files,
    }


def serialize_skill(skill: dict) -> dict:
    files = []
    for item in skill.get("files", []):
        data = item.get("data", b"")
        if isinstance(data, str):
            encoded = data
        else:
            encoded = base64.b64encode(bytes(data)).decode("ascii")
        files.append({
            "path": str(item["path"]),
            "content_type": str(item.get("content_type") or _content_type(str(item["path"]))),
            "data": encoded,
        })
    return {
        "name": skill["name"],
        "description": skill["description"],
        "instructions": skill["instructions"],
        "files": files,
    }


async def download_zip(url: object, guard, client, *, max_bytes: int = MAX_ZIP_BYTES) -> bytes:
    value = str(url or "").strip()
    if not value:
        raise SkillError("Provide a public HTTPS .zip URL.")
    parsed = urlsplit(value)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise SkillError("Skill downloads must use a public HTTPS URL.")
    try:
        response = await guard.safe_stream(
            client,
            "GET",
            value,
            allow_private_network=False,
            timeout=URL_TIMEOUT_SECONDS,
            max_redirects=MAX_URL_REDIRECTS,
            headers={
                "Accept": "application/zip, application/octet-stream;q=0.9, */*;q=0.1",
                "User-Agent": "HopeXAI-Skills/1.0",
            },
        )
    except Exception as exc:
        message = str(exc) or type(exc).__name__
        raise SkillError(f"Could not download that skill URL: {message[:200]}") from None
    try:
        if response.status_code in {301, 302, 303, 307, 308}:
            raise SkillError("Skill URL redirected to a disallowed or too many destinations.")
        if response.status_code != 200:
            raise SkillError(f"Skill download failed (HTTP {response.status_code}).")
        length = response.headers.get("content-length")
        if length:
            try:
                if int(length) > max_bytes:
                    raise SkillError(f"Skill ZIP must be {max_bytes // 1_000_000} MB or smaller.")
            except ValueError:
                pass
        chunks = bytearray()
        async for chunk in response.aiter_bytes():
            chunks.extend(chunk)
            if len(chunks) > max_bytes:
                raise SkillError(f"Skill ZIP must be {max_bytes // 1_000_000} MB or smaller.")
        return bytes(chunks)
    finally:
        try:
            await response.aclose()
        except Exception:
            pass


async def prepare_install(args: dict, guard, client, *, max_zip_bytes: int = MAX_ZIP_BYTES) -> list[dict]:
    url = args.get("url") if isinstance(args, dict) else None
    if url:
        data = await download_zip(url, guard, client, max_bytes=max_zip_bytes)
        return parse_zip_skills(data, max_zip_bytes=max_zip_bytes)
    return [parse_create_skill(args)]


def normalize_file_catalog(raw: object) -> list[dict]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise SkillError("Files catalog must be a list.")
    files: list[dict] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            raise SkillError("Invalid Files entry.")
        file_id = str(item.get("id") or item.get("file_id") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", file_id) or file_id in seen:
            raise SkillError("Invalid or duplicate file ID.")
        name = str(item.get("name", ""))
        parts = name.split("/")
        if (
            not name
            or len(name) > 500
            or any(ord(char) < 32 or ord(char) == 127 for char in name)
            or "\\" in name
            or name.startswith("/")
            or any(part in {"", ".", ".."} for part in parts)
            or name.startswith((".part/", ".skills/"))
        ):
            raise SkillError("Invalid workspace file name.")
        content_type = str(item.get("type") or item.get("content_type") or "application/octet-stream")[:120] or "application/octet-stream"
        size = item.get("size")
        if isinstance(size, bool) or not isinstance(size, int) or not 0 <= size <= 50_000_000:
            raise SkillError("Invalid workspace file size.")
        seen.add(file_id)
        files.append({"id": file_id, "name": name, "type": content_type, "size": size})
    return files


def normalize_skill_catalog(raw: object) -> list[dict]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise SkillError("Skills catalog must be a list.")
    if len(raw) > MAX_SKILLS:
        raise SkillError(f"Installed skills exceed the {MAX_SKILLS} limit.")
    skills: list[dict] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            raise SkillError("Invalid skill entry.")
        name = str(item.get("name", "")).strip()
        if not _SKILL_NAME_RE.fullmatch(name) or len(name) > MAX_NAME_CHARS or name in seen:
            raise SkillError("Invalid or duplicate skill name in catalog.")
        description = _as_text(item.get("description"))[:MAX_DESCRIPTION_CHARS] or "No description provided."
        seen.add(name)
        skills.append({"name": name, "description": description})
    return skills


def file_list_text(files: list[dict]) -> str:
    if not files:
        return "No files are in the user's browser Files yet."
    image_exts = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"}
    lines = []
    for item in files:
        name = item["name"]
        ext = ("." + name.rsplit(".", 1)[1].lower()) if "." in name else ""
        hint = " [image]" if item["type"].lower().startswith("image/") or ext in image_exts else ""
        lines.append(f"{item['id']}\t{name}\t{item['type']}\t{item['size']} bytes{hint}")
    return "Files in the user's browser Files (use these IDs with file tools):\n" + "\n".join(lines)


def skill_list_text(skills: list[dict]) -> str:
    if not skills:
        return "No skills are installed in the user's browser yet."
    return "Installed skills in the user's browser (call use_skill with an exact name before applying one):\n" + "\n".join(
        f"{item['name']}\t{item['description'][:300]}" for item in skills
    )
