import threading
import time
import unittest
from unittest import mock

from pydantic import ValidationError

from app.core import cleanup
from app.core.jobs import Job, JobState, JobStore
from app.core.models import FigureData, JobRequest, ParseRequest


def _job(status: JobState, finished_ago: float | None = None, created_ago: float = 0.0) -> Job:
    now = time.time()
    job = Job(id=f"{status.value}-{finished_ago}-{created_ago}", request=JobRequest(), paths=[], status=status)
    job.created = now - created_ago
    job.finished = None if finished_ago is None else now - finished_ago
    return job


def _store(*jobs: Job) -> JobStore:
    store = JobStore()
    for job in jobs:
        store._jobs[job.id] = job
    return store


def _wait(job: Job, timeout: float = 5.0) -> None:
    end = time.time() + timeout
    while job.finished is None and time.time() < end:
        time.sleep(0.01)


class UploadTokenTests(unittest.TestCase):
    def test_paths_are_rejected(self) -> None:
        # The token names a folder under the scratch dir, so it must never be a path.
        for model in (JobRequest, ParseRequest):
            for token in (".", "..", "/etc", "a/b"):
                with self.subTest(model=model.__name__, token=token), self.assertRaises(ValidationError):
                    model(upload_token=token)


class JobSweepTests(unittest.TestCase):
    def test_removes_jobs_finished_before_the_ttl(self) -> None:
        old = [_job(s, finished_ago=3600) for s in (JobState.succeeded, JobState.failed, JobState.cancelled)]
        store = _store(*old)
        self.assertEqual(store.sweep(1800), 3)
        for job in old:
            self.assertIsNone(store.get(job.id))

    def test_keeps_recently_finished_jobs(self) -> None:
        job = _job(JobState.succeeded, finished_ago=60)
        store = _store(job)
        self.assertEqual(store.sweep(1800), 0)
        self.assertIs(store.get(job.id), job)

    def test_ages_from_finish_not_creation(self) -> None:
        # Queued for most of the TTL, then finished just now: the client has yet to collect it.
        job = _job(JobState.succeeded, finished_ago=1, created_ago=3600)
        store = _store(job)
        store.sweep(1800)
        self.assertIs(store.get(job.id), job)

    def test_never_removes_queued_or_running_jobs(self) -> None:
        jobs = [_job(JobState.queued, created_ago=36000), _job(JobState.running, created_ago=36000)]
        store = _store(*jobs)
        self.assertEqual(store.sweep(0), 0)
        for job in jobs:
            self.assertIs(store.get(job.id), job)

    def test_safe_while_jobs_are_being_added(self) -> None:
        store = _store(*[_job(JobState.succeeded, finished_ago=3600, created_ago=i) for i in range(2000)])
        stop = threading.Event()
        errors: list[BaseException] = []

        def add() -> None:
            i = 0
            while not stop.is_set():
                job = _job(JobState.queued, created_ago=-i)
                job.id = f"new-{i}"
                with store._lock:
                    store._jobs[job.id] = job
                i += 1

        def sweep() -> None:
            try:
                for _ in range(50):
                    store.sweep(1800)
            except BaseException as exc:  # noqa: BLE001
                errors.append(exc)

        adder = threading.Thread(target=add)
        adder.start()
        sweep()
        stop.set()
        adder.join()
        self.assertEqual(errors, [])


class JobFinishTimeTests(unittest.TestCase):
    """Every way a job ends records `finished`; without it, the sweep would keep it forever."""

    def test_succeeded(self) -> None:
        with mock.patch("app.core.jobs.run_pipeline", return_value=FigureData()):
            job = JobStore().create(JobRequest(), [])
            _wait(job)
        self.assertEqual(job.status, JobState.succeeded)
        self.assertIsNotNone(job.finished)

    def test_failed(self) -> None:
        with mock.patch("app.core.jobs.run_pipeline", side_effect=ValueError("boom")), \
                mock.patch("app.core.jobs.traceback.print_exc"):
            job = JobStore().create(JobRequest(), [])
            _wait(job)
        self.assertEqual(job.status, JobState.failed)
        self.assertIsNotNone(job.finished)

    def test_cancelled_while_queued(self) -> None:
        store = JobStore()
        release = threading.Event()
        with mock.patch("app.core.jobs.run_pipeline", side_effect=lambda *a, **k: release.wait(5) and FigureData()):
            # Fill every worker so the next job stays queued.
            blockers = [store.create(JobRequest(), []) for _ in range(store._pool._max_workers)]
            queued = store.create(JobRequest(), [])
            store.cancel(queued.id)
            self.assertEqual(queued.status, JobState.cancelled)
            self.assertIsNotNone(queued.finished)
            release.set()
            for job in blockers:
                _wait(job)
            _wait(queued)
        # The worker that later picks it up leaves it as it was.
        self.assertEqual(queued.status, JobState.cancelled)


class CleanupJobSweepTests(unittest.TestCase):
    def test_sweeps_the_job_store_on_the_scratch_ttl(self) -> None:
        store = _store(_job(JobState.succeeded, finished_ago=3600), _job(JobState.succeeded, finished_ago=60))
        with mock.patch.object(cleanup, "job_store", store), \
                mock.patch.object(cleanup.settings, "scratch_ttl_seconds", 1800):
            self.assertEqual(cleanup.sweep_jobs(), 1)

    def test_ttl_zero_disables_it(self) -> None:
        store = _store(_job(JobState.succeeded, finished_ago=3600))
        with mock.patch.object(cleanup, "job_store", store), \
                mock.patch.object(cleanup.settings, "scratch_ttl_seconds", 0):
            self.assertEqual(cleanup.sweep_jobs(), 0)

    def test_a_failing_sweep_does_not_stop_the_loop(self) -> None:
        calls = {"n": 0}

        def flaky() -> int:
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("disk went away")
            raise SystemExit  # second call: leave the infinite loop

        with mock.patch.object(cleanup, "sweep_once", flaky), \
                mock.patch.object(cleanup, "sweep_jobs", return_value=0) as jobs, \
                mock.patch.object(cleanup.time, "sleep"), \
                mock.patch.object(cleanup.traceback, "print_exc"):
            with self.assertRaises(SystemExit):
                cleanup._loop(0)
        self.assertEqual(calls["n"], 2)
        self.assertEqual(jobs.call_count, 1)  # still ran after the first sweep raised


if __name__ == "__main__":
    unittest.main()
