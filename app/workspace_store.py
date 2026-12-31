"""Private Vercel Blob store adapter for short-lived browser workspaces."""
from __future__ import annotations

import hashlib
import secrets
import time
from urllib.parse import quote, unquote

from .file_store import StoredFile


class BlobWorkspaceStore:
    """Each workspace's objects live under an unguessable, isolated private prefix."""

    ttl_seconds = 86400
    max_total_bytes = 100_000_000

    @staticmethod
    def _prefix(workspace_id: str) -> str:
        return hashlib.sha256(workspace_id.encode()).hexdigest() + "/"

    @staticmethod
    def _sdk():
        try:
            from vercel import blob
            return blob
        except ImportError as exc:
            raise RuntimeError("Vercel Blob support is not installed; configure vercel-blob in requirements.") from exc

    async def add(self, name: str, content_type: str, data: bytes, workspace_id: str) -> StoredFile:
        if len(data) > 50_000_000:
            raise OverflowError("Files must be 50 MB or smaller.")
        file_id = secrets.token_urlsafe(24)
        safe_name = quote(name, safe="._-()")
        pathname = f"{self._prefix(workspace_id)}{file_id}/{safe_name}"
        blob = self._sdk()
        used = 0
        async for item in blob.query_blobs(prefix=self._prefix(workspace_id)):
            if item.pathname != self._prefix(workspace_id) + "_activity":
                used += item.size or 0
        if used + len(data) > self.max_total_bytes:
            raise OverflowError("temporary workspace storage is full; remove a file and retry")
        await blob.put_blob(pathname, data, access="private", content_type=content_type, cache_control_max_age=60)
        now = time.time()
        return StoredFile(file_id, name, content_type, bytes(data), now, now + self.ttl_seconds, workspace_id)

    async def touch_workspace(self, workspace_id: str) -> None:
        blob = self._sdk()
        prefix = self._prefix(workspace_id)
        marker = prefix + "_activity"
        existing = None
        async for item in blob.query_blobs(prefix=marker):
            if item.pathname == marker:
                existing = item
                break
        now = time.time()
        if existing is not None:
            try:
                last_active = existing.uploaded_at.timestamp()
            except (AttributeError, TypeError, ValueError):
                last_active = 0
            if now - last_active >= self.ttl_seconds:
                await self.clear_workspace(workspace_id)
            elif now - last_active < 600:
                return  # writes are a limited quota; refresh the marker rarely
        await blob.put_blob(marker, str(now).encode("ascii"), access="private", content_type="text/plain",
                            allow_overwrite=True, cache_control_max_age=60)

    async def _find(self, file_id: str, workspace_id: str):
        blob = self._sdk()
        prefix = self._prefix(workspace_id)
        async for item in blob.query_blobs(prefix=prefix):
            if item.pathname[len(prefix):].startswith(file_id + "/"):
                return item
        return None

    async def get(self, file_id: str, allowed_ids: set[str] | None = None, workspace_id: str = "default") -> StoredFile | None:
        if allowed_ids is not None and file_id not in allowed_ids:
            return None
        await self.touch_workspace(workspace_id)
        item = await self._find(file_id, workspace_id)
        if item is None:
            return None
        blob = self._sdk()
        try:
            modified = item.uploaded_at.timestamp()
        except (AttributeError, TypeError, ValueError):
            modified = time.time()
        result = await blob.get_blob(item.pathname, access="private")
        parts = item.pathname.split("/", 2)
        name = unquote(parts[2]) if len(parts) == 3 else "attachment"
        content_type = getattr(getattr(result, "metadata", None), "content_type", None) or "application/octet-stream"
        return StoredFile(file_id, name, content_type, result.body, modified, modified + self.ttl_seconds, workspace_id)

    async def list(self, allowed_ids: set[str] | None = None, workspace: str = "default") -> list[StoredFile]:
        await self.touch_workspace(workspace)
        blob = self._sdk()
        prefix = self._prefix(workspace)
        files = []
        now = time.time()
        async for item in blob.query_blobs(prefix=prefix):
            parts = item.pathname[len(prefix):].split("/", 1)
            if len(parts) != 2 or (allowed_ids is not None and parts[0] not in allowed_ids):
                continue
            created = item.uploaded_at.timestamp() if item.uploaded_at else now
            name = unquote(parts[1])
            files.append(StoredFile(parts[0], name, "application/octet-stream", b"",
                                    created, created + self.ttl_seconds, workspace, item.size))
        return sorted(files, key=lambda item: item.created_at)

    async def delete(self, file_id: str, workspace_id: str = "default") -> bool:
        item = await self._find(file_id, workspace_id)
        if item is None:
            return False
        await self._sdk().delete_blob(item.pathname)
        return True

    async def clear_workspace(self, workspace_id: str) -> None:
        blob = self._sdk()
        paths = []
        async for item in blob.query_blobs(prefix=self._prefix(workspace_id)):
            paths.append(item.pathname)
        for start in range(0, len(paths), 1000):
            await blob.delete_blob(paths[start:start + 1000])

    async def sweep_expired(self, now: float | None = None) -> int:
        """Delete idle workspace prefixes; intended for a protected scheduled job."""
        blob = self._sdk()
        current = time.time() if now is None else now
        workspaces: dict[str, dict] = {}
        async for item in blob.query_blobs():
            prefix, separator, _ = item.pathname.partition("/")
            if not separator or len(prefix) != 64 or not set(prefix) <= set("0123456789abcdef"):
                continue
            record = workspaces.setdefault(prefix, {"paths": [], "last_activity": None})
            record["paths"].append(item.pathname)
            if item.uploaded_at is not None:
                try:
                    modified = item.uploaded_at.timestamp()
                except (AttributeError, TypeError, ValueError):
                    continue
                record["last_activity"] = max(record["last_activity"] or 0, modified)

        stale_paths = []
        stale_count = 0
        for record in workspaces.values():
            last_activity = record["last_activity"]
            if last_activity is None or current - last_activity < self.ttl_seconds:
                continue
            stale_paths.extend(record["paths"])
            stale_count += 1
        for start in range(0, len(stale_paths), 1000):
            await blob.delete_blob(stale_paths[start:start + 1000])
        return stale_count
