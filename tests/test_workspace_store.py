import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from app.workspace_store import BlobWorkspaceStore


class BlobItem:
    def __init__(self, pathname, uploaded_at):
        self.pathname = pathname
        self.uploaded_at = datetime.fromtimestamp(uploaded_at, timezone.utc)


class FakeBlob:
    def __init__(self, items):
        self.items = items
        self.deleted = []

    async def query_blobs(self, prefix=None):
        for item in self.items:
            if prefix is None or item.pathname.startswith(prefix):
                yield item

    async def delete_blob(self, paths):
        self.deleted.extend(paths)
        self.items = [item for item in self.items if item.pathname not in paths]

    async def put_blob(self, pathname, body, **kwargs):
        self.items = [item for item in self.items if item.pathname != pathname]
        self.items.append(BlobItem(pathname, float(body.decode("ascii"))))

    async def get_blob(self, pathname, **kwargs):
        raise AssertionError("workspace activity markers must not be downloaded")


class WorkspaceSweepTests(unittest.IsolatedAsyncioTestCase):
    async def test_touch_uses_fresh_marker_metadata_and_refreshes_lease(self):
        workspace = BlobWorkspaceStore._prefix("test-workspace").rstrip("/")
        marker = f"{workspace}/_activity"
        blob = FakeBlob([BlobItem(marker, 1899)])
        store = BlobWorkspaceStore()
        with patch.object(store, "_sdk", return_value=blob), patch("app.workspace_store.time.time", return_value=1900):
            await store.touch_workspace("test-workspace")
        self.assertEqual(blob.deleted, [])
        self.assertEqual(blob.items[0].pathname, marker)
        self.assertEqual(blob.items[0].uploaded_at.timestamp(), 1900)

    async def test_touch_clears_expired_prefix_using_marker_metadata(self):
        workspace = BlobWorkspaceStore._prefix("test-workspace").rstrip("/")
        marker = f"{workspace}/_activity"
        file_path = f"{workspace}/file-id/old.txt"
        blob = FakeBlob([BlobItem(marker, 100), BlobItem(file_path, 90)])
        store = BlobWorkspaceStore()
        with patch.object(store, "_sdk", return_value=blob), patch("app.workspace_store.time.time", return_value=1900):
            await store.touch_workspace("test-workspace")
        self.assertEqual(set(blob.deleted), {marker, file_path})
        self.assertEqual(len(blob.items), 1)
        self.assertEqual(blob.items[0].pathname, marker)
        self.assertEqual(blob.items[0].uploaded_at.timestamp(), 1900)

    async def test_sweep_deletes_stale_prefix_and_keeps_fresh_and_unrelated_objects(self):
        stale = "a" * 64
        fresh = "b" * 64
        blob = FakeBlob([
            BlobItem(f"{stale}/_activity", 100),
            BlobItem(f"{stale}/file-id/old.txt", 90),
            BlobItem(f"{fresh}/_activity", 1900),
            BlobItem(f"{fresh}/new-id/new.txt", 1890),
            BlobItem("other-prefix/file.txt", 1),
        ])
        store = BlobWorkspaceStore()
        with patch.object(store, "_sdk", return_value=blob):
            count = await store.sweep_expired(now=1900)
        self.assertEqual(count, 1)
        self.assertEqual(set(blob.deleted), {f"{stale}/_activity", f"{stale}/file-id/old.txt"})

    async def test_sweep_uses_latest_object_time_when_activity_marker_is_missing(self):
        prefix = "c" * 64
        blob = FakeBlob([
            BlobItem(f"{prefix}/file-id/old.txt", 100),
            BlobItem(f"{prefix}/file-id/new.txt", 1900),
        ])
        store = BlobWorkspaceStore()
        with patch.object(store, "_sdk", return_value=blob):
            count = await store.sweep_expired(now=1900)
        self.assertEqual(count, 0)
        self.assertEqual(blob.deleted, [])


if __name__ == "__main__":
    unittest.main()
