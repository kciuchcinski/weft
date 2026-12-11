"""Async job store. Runs the pipeline on an in-process thread pool; a multi-worker
deployment would need an external queue (e.g. RQ/Celery + Redis).

Finished jobs (and the figure data they hold, including protein translations of
the user's input) are dropped by `JobStore.sweep`, which the scratch sweeper calls
on the same TTL as uploads. The client collects a result as soon as its job
finishes, so nothing needs it afterwards.
"""

from __future__ import annotations

import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional

from app.config import settings
from app.core.models import FigureData, JobRequest
from app.pipeline.errors import InputError, brief
from app.pipeline.run import run_pipeline


class JobState(str, Enum):
    queued = "queued"
    running = "running"
    succeeded = "succeeded"
    failed = "failed"
    cancelled = "cancelled"


_TERMINAL = (JobState.succeeded, JobState.failed, JobState.cancelled)


@dataclass
class Job:
    id: str
    request: JobRequest
    paths: list[str]
    status: JobState = JobState.queued
    progress: float = 0.0
    message: str = ""
    result: Optional[FigureData] = None
    error: Optional[str] = None
    created: float = field(default_factory=time.time)
    # When the job reached a terminal state; the sweep ages finished jobs from here
    # (not `created`), since a job can sit in the queue for a while first.
    finished: Optional[float] = None
    cancel_requested: bool = False

    def finish(self, status: JobState, message: Optional[str] = None) -> None:
        if message is not None:
            self.message = message
        self.finished = time.time()
        self.status = status

    def public(self) -> dict:
        return {
            "job_id": self.id,
            "status": self.status.value,
            "progress": self.progress,
            "message": self.message,
            "result": self.result.model_dump() if self.result else None,
            "error": self.error,
        }


class JobStore:
    def __init__(self) -> None:
        self._jobs: dict[str, Job] = {}
        # Guards _jobs against the sweeper thread removing entries while a request
        # adds one.
        self._lock = threading.Lock()
        self._pool = ThreadPoolExecutor(max_workers=settings.max_concurrent_jobs)

    def create(self, request: JobRequest, paths: list[str]) -> Job:
        job = Job(id=str(uuid.uuid4()), request=request, paths=list(paths))
        with self._lock:
            self._jobs[job.id] = job
        self._pool.submit(self._run, job)
        return job

    def get(self, job_id: str) -> Optional[Job]:
        return self._jobs.get(job_id)

    def cancel(self, job_id: str) -> bool:
        job = self._jobs.get(job_id)
        if not job:
            return False
        if job.status in _TERMINAL:
            return True
        job.cancel_requested = True
        if job.status == JobState.queued:
            job.finish(JobState.cancelled, "cancelled")
        return True

    def sweep(self, ttl_seconds: float) -> int:
        """Forget jobs that finished more than `ttl_seconds` ago. Queued and running
        jobs are never touched. Returns how many were removed."""
        cutoff = time.time() - ttl_seconds
        with self._lock:
            stale = [
                jid for jid, job in self._jobs.items()
                if job.status in _TERMINAL and job.finished is not None and job.finished < cutoff
            ]
            for jid in stale:
                del self._jobs[jid]
        return len(stale)

    def _run(self, job: Job) -> None:
        if job.cancel_requested:
            if job.status not in _TERMINAL:
                job.finish(JobState.cancelled, "cancelled")
            return
        job.status = JobState.running
        deadline = (
            time.time() + settings.job_timeout_seconds
            if settings.job_timeout_seconds > 0
            else None
        )
        try:
            def progress(fraction: float, message: str) -> None:
                # Cooperative cancel + timeout: the pipeline calls this frequently
                # during the expensive alignment loop, so raising here stops it
                # promptly without needing to kill the worker thread.
                if job.cancel_requested:
                    raise RuntimeError("job cancelled")
                if deadline is not None and time.time() > deadline:
                    raise TimeoutError(
                        f"Job exceeded the {settings.job_timeout_seconds}s time limit. "
                        "Try a smaller input, a higher identity cutoff, or fewer clusters."
                    )
                job.progress = fraction
                job.message = message

            job.result = run_pipeline(
                job.paths,
                engine=job.request.engine,
                mode=job.request.mode,
                alphabet=job.request.alphabet,
                identity_cutoff=job.request.identity_cutoff,
                evalue_cutoff=job.request.evalue_cutoff,
                separate_records=job.request.separate_records,
                progress=progress,
            )
            if job.cancel_requested:
                job.result = None
                job.finish(JobState.cancelled, "cancelled")
                return
            job.finish(JobState.succeeded)
        except Exception as exc:  # noqa: BLE001 — surface any failure to the client
            if job.cancel_requested:
                job.error = None
                job.finish(JobState.cancelled, "cancelled")
                return
            job.error = _describe(exc)
            job.finish(JobState.failed, "failed")
            traceback.print_exc()


def _describe(exc: Exception) -> str:
    """The job error shown to the user. Input problems and the time limit explain
    themselves; anything else is a fault on our side, so say so and keep the type."""
    if isinstance(exc, (InputError, TimeoutError)):
        return str(exc)
    return f"Unexpected server error ({type(exc).__name__}: {brief(exc)})"


job_store = JobStore()
