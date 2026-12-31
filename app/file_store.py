"""Short-lived storage for web-chat file attachments, addressed by opaque IDs."""
from __future__ import annotations

import asyncio
import secrets
import time
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class StoredFile:
    file_id: str
    name: str
    content_type: str
    data: bytes
    created_at: float
    expires_at: float
    workspace_id: str
    stored_size: int | None = None

    def metadata(self) -> dict[str, str | int]:
        return {
            "file_id": self.file_id,
            "name": self.name,
            "content_type": self.content_type,
            "size": len(self.data) if self.stored_size is None else self.stored_size,
        }


class FileStore:
    """Process-local temporary workspace cache for single-instance deployments."""

    def __init__(self, ttl_seconds: int = 3600, max_total_bytes: int = 100_000_000):
        self.ttl_seconds = ttl_seconds
        self.max_total_bytes = max_total_bytes
        self._files: dict[str, StoredFile] = {}
        self._lock = asyncio.Lock()

    def _purge_expired(self, now: float) -> None:
        expired = [file_id for file_id, item in self._files.items() if item.expires_at <= now]
        for file_id in expired:
            self._files.pop(file_id, None)

    async def add(self, name: str, content_type: str, data: bytes, workspace_id: str = "default") -> StoredFile:
        now = time.monotonic()
        async with self._lock:
            self._purge_expired(now)
            used = sum(len(item.data) for item in self._files.values())
            if used + len(data) > self.max_total_bytes:
                raise OverflowError("temporary attachment storage is full; remove an attachment and retry")
            file_id = secrets.token_urlsafe(24)
            item = StoredFile(file_id, name, content_type, bytes(data), now, now + self.ttl_seconds, workspace_id)
            self._files[file_id] = item
            return item

    async def get(self, file_id: str, allowed_ids: set[str] | None = None, workspace_id: str = "default") -> StoredFile | None:
        if allowed_ids is not None and file_id not in allowed_ids:
            return None
        now = time.monotonic()
        async with self._lock:
            self._purge_expired(now)
            item = self._files.get(file_id)
            if item is None or item.workspace_id != workspace_id:
                return None
            item = StoredFile(item.file_id, item.name, item.content_type, item.data, item.created_at, now + self.ttl_seconds, item.workspace_id)
            self._files[file_id] = item
            return item

    async def list(self, allowed_ids: set[str] | None = None, workspace: str = "default") -> list[StoredFile]:
        now = time.monotonic()
        async with self._lock:
            self._purge_expired(now)
            items = (item for item in self._files.values() if item.workspace_id == workspace)
            if allowed_ids is not None:
                items = (item for item in items if item.file_id in allowed_ids)
            return sorted(items, key=lambda item: item.created_at)

    async def delete(self, file_id: str, workspace_id: str = "default") -> bool:
        async with self._lock:
            item = self._files.get(file_id)
            if item is None or item.workspace_id != workspace_id:
                return False
            self._files.pop(file_id, None)
            return True

    async def clear_workspace(self, workspace_id: str) -> None:
        async with self._lock:
            for file_id in [key for key, item in self._files.items() if item.workspace_id == workspace_id]:
                self._files.pop(file_id, None)

    async def touch_workspace(self, workspace_id: str) -> None:
        now = time.monotonic()
        async with self._lock:
            for key, item in list(self._files.items()):
                if item.workspace_id == workspace_id:
                    self._files[key] = StoredFile(item.file_id, item.name, item.content_type, item.data,
                                                  item.created_at, now + self.ttl_seconds, workspace_id)
