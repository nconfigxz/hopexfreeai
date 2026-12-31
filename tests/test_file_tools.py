from __future__ import annotations

import io
import zipfile
import unittest

from app.file_store import FileStore, StoredFile
from app.file_tools import attached_file_ids, run_file_tool
from app.tools import TOOLS, run_tool


class AttachmentToolsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.store = FileStore(ttl_seconds=60, max_total_bytes=2_000_000)

    async def test_reference_parser_extracts_only_opaque_attachment_ids(self):
        ref = "\u2063file:Abcdefghijklmnop_1234567890|report.txt"
        ids = attached_file_ids([{"role": "user", "content": f"Review\n{ref}"}])
        self.assertEqual(ids, {"Abcdefghijklmnop_1234567890"})

    async def test_file_list_reports_metadata_size_without_loading_blob_content(self):
        item = StoredFile("OpaqueFileId012345", "beginning.html", "text/html", b"", 1, 999, "workspace", 243)

        class MetadataOnlyStore:
            async def list(self, allowed_ids=None, workspace="default"):
                return [item]

        ok, listing = await run_file_tool("file_list", {}, MetadataOnlyStore(), {item.file_id}, "workspace")
        self.assertTrue(ok)
        self.assertIn("beginning.html\ttext/html\t243 bytes", listing)
        self.assertNotIn("0 bytes", listing)

    async def test_full_read_has_no_old_character_cap(self):
        data = ("line content\n" * 40_000).encode()
        file = await self.store.add("large.txt", "text/plain", data)
        ok, text = await run_file_tool("file_read", {"file_id": file.file_id}, self.store, {file.file_id})
        self.assertTrue(ok)
        self.assertEqual(text, data.decode())

    async def test_line_ranges_and_search_return_numbered_matches(self):
        file = await self.store.add("notes.txt", "text/plain", b"Alpha\nNeedle one\nBeta\nneedle two")
        ok, lines = await run_file_tool("file_read_lines", {"file_id": file.file_id, "start_line": "2", "end_line": "3"}, self.store, {file.file_id})
        self.assertTrue(ok)
        self.assertEqual(lines, "Lines 2-3 of 4:\n2: Needle one\n3: Beta")
        ok, matches = await run_file_tool("file_search", {"file_id": file.file_id, "query": "needle", "case_sensitive": "false"}, self.store, {file.file_id})
        self.assertTrue(ok)
        self.assertIn("2: Needle one", matches)
        self.assertIn("4: needle two", matches)

    async def test_archive_list_and_extract(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("docs/readme.txt", "ZIP payload\nsecond line")
        file = await self.store.add("bundle.zip", "application/zip", buffer.getvalue())
        ok, listing = await run_file_tool("zip_list", {"file_id": file.file_id, "archive_member": ""}, self.store, {file.file_id})
        self.assertTrue(ok)
        self.assertIn("docs/readme.txt", listing)
        ok, text = await run_file_tool("zip_read", {"file_id": file.file_id, "archive_member": "", "member": "docs/readme.txt"}, self.store, {file.file_id})
        self.assertTrue(ok)
        self.assertEqual(text, "ZIP payload\nsecond line")
        tool_names = {tool["function"]["name"] for tool in TOOLS}
        self.assertIn("extract_zip", tool_names)
        ok, extracted = await run_tool("extract_zip", {"file_id": file.file_id, "archive_member": "", "member": "docs/readme.txt"}, file_store=self.store, allowed_file_ids={file.file_id})
        self.assertTrue(ok)
        self.assertEqual(extracted, text)

    async def test_tools_reject_files_not_referenced_by_this_chat(self):
        file = await self.store.add("private.txt", "text/plain", b"secret")
        ok, result = await run_file_tool("file_read", {"file_id": file.file_id}, self.store, set())
        self.assertFalse(ok)
        self.assertIn("unavailable or expired", result)

    async def test_store_enforces_capacity_and_delete(self):
        file = await self.store.add("one.txt", "text/plain", b"1234")
        with self.assertRaises(OverflowError):
            await self.store.add("too-large.txt", "text/plain", b"x" * 2_000_000)
        self.assertTrue(await self.store.delete(file.file_id))
        self.assertFalse(await self.store.delete(file.file_id))

    async def test_workspaces_are_isolated_and_can_be_wiped(self):
        first = await self.store.add("private.txt", "text/plain", b"alpha", "workspace-one")
        second = await self.store.add("private.txt", "text/plain", b"beta", "workspace-two")
        self.assertIsNone(await self.store.get(first.file_id, {first.file_id}, "workspace-two"))
        self.assertEqual([item.file_id for item in await self.store.list(workspace="workspace-one")], [first.file_id])
        await self.store.clear_workspace("workspace-one")
        self.assertIsNone(await self.store.get(first.file_id, {first.file_id}, "workspace-one"))
        self.assertIsNotNone(await self.store.get(second.file_id, {second.file_id}, "workspace-two"))


if __name__ == "__main__":
    unittest.main()
