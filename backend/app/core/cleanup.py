"""TTL cleanup for uploaded data and finished jobs.

Per-upload scratch dirs hold user-submitted sequences, and finished jobs hold the
figure data computed from them (protein translations included). On a hosted beta
neither may accumulate — to bound disk and memory, and so unpublished data doesn't
linger. A daemon thread sweeps scratch dirs older than ``scratch_ttl_seconds`` and
jobs that finished longer ago than that; the scratch sweep also runs once at boot
to clear anything left by a previous process.
"""

from __future__ import annotations

import shutil
import threading
import time
import traceback

from app.config import settings
from app.core.jobs import job_store


def sweep_once() -> int:
    """Delete scratch subdirs whose mtime is older than the TTL. Returns count removed."""
    root = settings.scratch_dir
    ttl = settings.scratch_ttl_seconds
    if ttl <= 0 or not root.exists():
        return 0
    cutoff = time.time() - ttl
    removed = 0
    for child in root.iterdir():
        try:
            if child.is_dir() and child.stat().st_mtime < cutoff:
                shutil.rmtree(child, ignore_errors=True)
                removed += 1
        except OSError:
            pass
    return removed


def sweep_jobs() -> int:
    """Forget jobs that finished more than the TTL ago. Returns count removed."""
    ttl = settings.scratch_ttl_seconds
    if ttl <= 0:
        return 0
    return job_store.sweep(ttl)


def _loop(interval: float) -> None:
    while True:
        time.sleep(interval)
        # One failed sweep must not end the thread: nothing would be cleaned up
        # again until the next restart.
        for sweep in (sweep_once, sweep_jobs):
            try:
                sweep()
            except Exception:  # noqa: BLE001
                traceback.print_exc()


_started = False


def start_scratch_sweeper() -> None:
    """Ensure the scratch dir exists, clear stale dirs, and start the sweeper thread
    (scratch dirs and finished jobs)."""
    global _started
    settings.scratch_dir.mkdir(parents=True, exist_ok=True)
    if _started or settings.scratch_ttl_seconds <= 0:
        return
    _started = True
    sweep_once()  # clear anything left over from a previous run
    interval = min(max(settings.scratch_ttl_seconds / 2, 60), 600)
    threading.Thread(target=_loop, args=(interval,), daemon=True).start()
