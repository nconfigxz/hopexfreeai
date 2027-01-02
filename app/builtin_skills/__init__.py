"""Skills shipped with Hope, copied from their sources so they cannot change underneath it."""
from __future__ import annotations

import re
from pathlib import Path

# The user's instructions win, and these keep the skills from fighting Hope's own tools.
HOUSE_RULES = (
    "How to apply these here: the user's instructions and AGENTS.md win over any skill. Use grill-me only when a "
    "task is unclear, ask with ask_user, and never stall a clear task. There are no sub-agents. caveman shortens "
    "chat replies only, never code, files or warnings."
)


def _load() -> dict[str, dict]:
    out = {}
    for path in sorted(Path(__file__).parent.glob("*.md")):
        match = re.match(r"\A---\nname: (.+)\ndescription: (.+)\n---\n(.*)\Z", path.read_text(encoding="utf-8"), re.S)
        name, description, text = match.groups()
        out[name] = {"name": name, "description": description, "instructions": text.strip(), "files": []}
    return out


SKILLS = _load()


def payload() -> list[dict]:
    return [{**skill, "builtin": True} for skill in SKILLS.values()]


# Read with every request for built-ins, ahead of whatever else was chosen.
PRIORITY = ("karpathy-guidelines", "antislop-code", "caveman", "grill-me")


def _on(off: set[str]) -> dict[str, dict]:
    return {name: skill for name, skill in SKILLS.items() if name not in off}


def catalog(off: set[str] = frozenset()) -> str:
    return "\n".join(f"- {name}: {skill['description'][:100]}" for name, skill in _on(off).items())


def one(name: object, off: set[str] = frozenset()) -> str:
    """One chosen built-in skill in full, so each read is its own step."""
    key = str(name or "").strip().lower()
    skill = _on(off).get(key)
    if not skill:
        return ""
    return "\n\n".join([HOUSE_RULES, f"## Built-in skill: {key}\n{skill['instructions']}"])


def text(names: object, off: set[str] = frozenset()) -> str:
    """The chosen skills in full; names may be a list or a comma separated string."""
    items = names if isinstance(names, list) else re.split(r"[,\s]+", str(names or ""))
    chosen, parts, size = _on(off), [], 0
    for name in dict.fromkeys([*PRIORITY, *(str(item).strip().lower() for item in items)]):
        if name in chosen and size < 80_000:
            parts.append(f"## Built-in skill: {name}\n{chosen[name]['instructions']}")
            size += len(parts[-1])
    return "\n\n".join([HOUSE_RULES, *parts]) if parts else ""
