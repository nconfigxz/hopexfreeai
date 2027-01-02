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


def text(off: set[str] = frozenset()) -> str:
    parts = [f"## Built-in skill: {name}\n{skill['instructions']}" for name, skill in SKILLS.items() if name not in off]
    return "\n\n".join([HOUSE_RULES, *parts]) if parts else "The user turned every built-in skill off."
