from __future__ import annotations

import io
import unittest
import zipfile

from app.file_tools import extract_local
from app.skills import (
    SkillError,
    file_list_text,
    normalize_file_catalog,
    normalize_skill_catalog,
    parse_create_skill,
    parse_skill_markdown,
    parse_zip_skills,
    serialize_skill,
    skill_list_text,
)


def make_zip(entries: dict[str, bytes | str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, value in entries.items():
            archive.writestr(name, value)
    return buffer.getvalue()


class SkillParsingTests(unittest.TestCase):
    def test_frontmatter_description_and_fallback_name(self):
        skill = parse_skill_markdown(
            "---\nname: Study Buddy\ndescription: Helps build flashcards\n---\n# Steps\n1. Read notes.\n",
            "ignored",
        )
        self.assertEqual(skill["name"], "study-buddy")
        self.assertEqual(skill["description"], "Helps build flashcards")
        self.assertIn("# Steps", skill["instructions"])

        fallback = parse_skill_markdown("# Steps\nSummarize the page first.\n", "My Guide.md")
        self.assertEqual(fallback["name"], "my-guide-md")
        self.assertEqual(fallback["description"], "Summarize the page first.")

    def test_zip_skill_md_packages_one_skill_with_supporting_files(self):
        data = make_zip({
            "helper/SKILL.md": "---\nname: Helper\ndescription: Formats notes\n---\nFollow these steps.",
            "helper/references/style.txt": "short lines",
            "helper/scripts/run.py": "print('read only')",
            "__MACOSX/helper/._SKILL.md": "ignored",
        })
        skills = parse_zip_skills(data)
        self.assertEqual([skill["name"] for skill in skills], ["helper"])
        paths = [item["path"] for item in skills[0]["files"]]
        self.assertEqual(paths, ["references/style.txt", "scripts/run.py"])
        self.assertEqual(skills[0]["files"][0]["data"], b"short lines")
        self.assertEqual(skills[0]["files"][1]["content_type"], "text/x-python")

    def test_zip_multi_skill_pack_and_flat_markdown(self):
        pack = make_zip({
            "first/SKILL.md": "---\nname: First\ndescription: One\n---\nDo one.",
            "first/ref.txt": "one ref",
            "second/SKILL.md": "---\nname: Second\ndescription: Two\n---\nDo two.",
            "second/notes/a.md": "nested ref",
        })
        skills = parse_zip_skills(pack)
        self.assertEqual([skill["name"] for skill in skills], ["first", "second"])
        self.assertEqual([item["path"] for item in skills[1]["files"]], ["notes/a.md"])

        flat = make_zip({
            "alpha.md": "---\nname: Alpha\ndescription: A\n---\nAlpha body",
            "beta.markdown": "Beta body",
            "README.md": "Not a skill",
        })
        skills = parse_zip_skills(flat)
        self.assertEqual([skill["name"] for skill in skills], ["alpha", "beta"])
        self.assertEqual(skills[1]["description"], "Beta body")

    def test_zip_validation_rejects_unsafe_and_duplicate_packages(self):
        with self.assertRaisesRegex(SkillError, "unsafe path"):
            parse_zip_skills(make_zip({"../evil/SKILL.md": "nope"}))
        with self.assertRaisesRegex(SkillError, "backslashes"):
            parse_zip_skills(make_zip({"bad\\SKILL.md": "nope"}))
        duplicate = make_zip({
            "a/SKILL.md": "---\nname: Same\ndescription: A\n---\nOne",
            "b/SKILL.md": "---\nname: Same\ndescription: B\n---\nTwo",
        })
        with self.assertRaisesRegex(SkillError, "two skills named"):
            parse_zip_skills(duplicate)
        symlink = io.BytesIO()
        with zipfile.ZipFile(symlink, "w") as archive:
            info = zipfile.ZipInfo("evil/SKILL.md")
            info.external_attr = (0o120777 << 16)
            archive.writestr(info, "---\nname: Evil\n---\nBody")
        with self.assertRaisesRegex(SkillError, "Symbolic links"):
            parse_zip_skills(symlink.getvalue())
        with self.assertRaisesRegex(SkillError, "not a valid ZIP"):
            parse_zip_skills(b"not a zip")

    def test_create_skill_serializes_binary_files_as_base64(self):
        skill = parse_create_skill({
            "name": "Notes Helper",
            "description": "Formats notes",
            "instructions": "Keep the notes short.",
            "files": [{"path": "templates/card.txt", "content": "Q: {q}\nA: {a}"}],
        })
        self.assertEqual(skill["name"], "notes-helper")
        payload = serialize_skill(skill)
        self.assertEqual(payload["files"][0]["path"], "templates/card.txt")
        self.assertEqual(payload["files"][0]["content_type"], "text/plain")
        import base64

        self.assertEqual(base64.b64decode(payload["files"][0]["data"]), b"Q: {q}\nA: {a}")

    def test_catalog_normalization_and_prompt_text(self):
        files = normalize_file_catalog([
            {"id": "a" * 24, "name": "notes/plan.md", "type": "text/markdown", "size": 120},
            {"id": "b" * 24, "name": "photo.png", "type": "image/png", "size": 800},
        ])
        text = file_list_text(files)
        self.assertIn("notes/plan.md", text)
        self.assertIn("photo.png", text)
        self.assertIn("[image]", text)
        self.assertIn("No files are in the user's browser Files yet.", file_list_text([]))

        skills = normalize_skill_catalog([{"name": "study-buddy", "description": "  Helps  study  "}])
        self.assertEqual(skills[0]["description"], "Helps  study")
        self.assertIn("study-buddy", skill_list_text(skills))
        self.assertIn("No skills are installed", skill_list_text([]))

        with self.assertRaises(SkillError):
            normalize_file_catalog([{"id": "a" * 24, "name": "../escape.txt", "type": "text/plain", "size": 1}])
        with self.assertRaises(SkillError):
            normalize_skill_catalog([{"name": "Bad Name"}])

        many = [{"id": f"{index:024x}", "name": f"file-{index}.txt", "type": "text/plain", "size": 1} for index in range(250)]
        self.assertEqual(len(normalize_file_catalog(many)), 250)
        self.assertIn("file-249.txt", file_list_text(normalize_file_catalog(many)))

    def test_extract_local_reads_text_and_nested_zip_members(self):
        self.assertEqual(extract_local("notes.txt", b"hello\nworld", "text"), "hello\nworld")
        inner = make_zip({"docs/readme.txt": "inner payload"})
        outer = make_zip({"bundle/inner.zip": inner, "top.txt": "top level"})
        listing = extract_local("bundle.zip", outer, "zip_list")
        self.assertIn("bundle/inner.zip", listing)
        self.assertIn("top.txt", listing)
        inner_list = extract_local("bundle.zip", outer, "zip_list", archive_member="bundle/inner.zip")
        self.assertIn("docs/readme.txt", inner_list)
        nested = extract_local("bundle.zip", outer, "zip_read", member="docs/readme.txt", archive_member="bundle/inner.zip")
        self.assertEqual(nested, "inner payload")
        with self.assertRaises(ValueError):
            extract_local("bundle.zip", outer, "unknown")
        with self.assertRaises(ValueError):
            extract_local("bundle.zip", outer, "zip_read", member="missing.txt")


if __name__ == "__main__":
    unittest.main()
