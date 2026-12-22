"""Replay the scraper journal on current Git data and save the checkpoint."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile

from scripts.job_archive_paths import ARCHIVE_DIRECTORY


TEMP_FILE = Path("temp_new_jobs.json")
SHARD_PATHS = ("data/jobs", "data/index", ARCHIVE_DIRECTORY.as_posix())
JOB_PATHS = (*SHARD_PATHS, ":(glob)all_jobs_*.json", "role_index.json", "jobs_by_role")


def git(*args, cwd=None):
    return subprocess.check_output(["git", *args], cwd=cwd, encoding="utf-8")


def replay_jobs(root, jobs):
    import storage

    previous_root = storage.ROOT_DIR, storage.DATA_DIR, storage.INDEX_DIR, storage.JOBS_DIR
    previous_mode = os.environ.get("IS_MERGING_TEMP")
    storage.ROOT_DIR = str(root)
    storage.DATA_DIR = str(root / "data")
    storage.INDEX_DIR = str(root / "data/index")
    storage.JOBS_DIR = str(root / "data/jobs")
    os.environ["IS_MERGING_TEMP"] = "1"
    try:
        storage.archived_keys(refresh=True)
        storage.store_jobs_batch(jobs)
        expected = {storage.archive_key(job) for job in jobs}
        if not expected.issubset(storage.archived_keys()):
            raise RuntimeError("Some journaled jobs are missing from the archive")
        print(f"Verified {len(expected)} journaled jobs in the archive.", flush=True)
    finally:
        storage.ROOT_DIR, storage.DATA_DIR, storage.INDEX_DIR, storage.JOBS_DIR = previous_root
        if previous_mode is None:
            os.environ.pop("IS_MERGING_TEMP")
        else:
            os.environ["IS_MERGING_TEMP"] = previous_mode


def publish_checkpoint(branch, message, checkpoint_paths, jobs, expire_walkins):
    baseline = git("rev-parse", "HEAD").strip()
    changes = {}
    if checkpoint_paths:
        tracked = git("diff", "--name-only", "-z", baseline, "--", *checkpoint_paths)
        untracked = git("ls-files", "--others", "--exclude-standard", "-z", "--", *checkpoint_paths)
        for name in set((tracked + untracked).split("\0")) - {""}:
            path = Path(name)
            changes[name] = path.read_bytes() if path.exists() else None
    for attempt in range(4):
        git("fetch", "--depth=1", "origin", f"refs/heads/{branch}")
        latest = git("rev-parse", "FETCH_HEAD").strip()
        if changes and git("diff", "--name-only", baseline, latest, "--", *changes):
            raise RuntimeError("Another run advanced this scraper's checkpoint. Its newer progress is preserved.")
        with tempfile.TemporaryDirectory(prefix="scraper-checkpoint-") as parent:
            root = Path(parent).resolve() / "checkout"
            git("worktree", "add", "--no-checkout", "--detach", str(root), latest)
            try:
                git("read-tree", latest, cwd=root)
                inputs = [*SHARD_PATHS, ":(glob)all_jobs_*.json"]
                if expire_walkins:
                    inputs.append("scraped_image_walkin_jobs.json")
                if jobs or expire_walkins:
                    present = [path for path in inputs if git("ls-files", "--", path, cwd=root)]
                    if present:
                        git("restore", "--worktree", "--", *present, cwd=root)
                if jobs:
                    replay_jobs(root, jobs)
                if expire_walkins:
                    from scripts.expire_walkins import cleanup
                    print(cleanup(root))
                for name, content in changes.items():
                    target = root / name
                    if content is None:
                        git("update-index", "--force-remove", "--", name, cwd=root)
                    else:
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_bytes(content)
                paths = [path for path in (*SHARD_PATHS, "scraped_image_walkin_jobs.json", *changes)
                         if (root / path).exists()]
                if paths:
                    git("add", "-A", "--", *dict.fromkeys(paths), cwd=root)
                if git("diff", "--cached", "--name-only", cwd=root):
                    git("commit", "-m", message, cwd=root)
                try:
                    git("push", "origin", f"HEAD:refs/heads/{branch}", cwd=root)
                except subprocess.CalledProcessError:
                    remote = git("ls-remote", "origin", f"refs/heads/{branch}").split()
                    if not remote or remote[0] == latest:
                        raise
                else:
                    print(f"Checkpoint is saved at {git('rev-parse', '--short', 'HEAD', cwd=root).strip()}.")
                    return
            finally:
                git("worktree", "remove", "--force", str(root))
        print(f"Remote advanced during checkpoint push (attempt {attempt + 1}). Replaying on the new tip.")
    raise RuntimeError("Checkpoint push failed. The job journal and local progress are preserved.")


def merge_checkpoint(message=None, checkpoint_paths=(), expire_walkins=False):
    import storage

    jobs = storage.read_saved_jobs(TEMP_FILE) if TEMP_FILE.is_file() else []
    if not jobs and not message:
        print("No pending jobs to merge.")
        return

    branch = git("branch", "--show-current").strip()
    if not branch:
        raise RuntimeError("A scraper must run on a checked-out branch to save progress")
    if message:
        publish_checkpoint(branch, message, checkpoint_paths, jobs, expire_walkins)
        TEMP_FILE.unlink(missing_ok=True)
        return
    if jobs:
        # Rebuild the generated files from the journal after bringing in other
        # scrapers' commits. Checkpoint and debug files stay in the worktree.
        paths = [path for path in JOB_PATHS if git("ls-files", "--", path)]
        if paths:
            git("restore", "--source=HEAD", "--staged", "--worktree", "--", *paths)
        untracked = git("ls-files", "--others", "--exclude-standard", "-z", "--", *SHARD_PATHS)
        for path in untracked.rstrip("\0").split("\0") if untracked else []:
            Path(path).unlink()

    git("pull", "--rebase", "--autostash", "origin", branch)
    if git("diff", "--name-only", "--diff-filter=U"):
        raise RuntimeError("Scraper files conflicted with another commit")

    if jobs:
        replay_jobs(Path.cwd(), jobs)

    if expire_walkins:
        # Replay cleanup AFTER restoring/rebasing the generated shards. Running
        # it before journal replay would silently bring ended interviews back.
        from scripts.expire_walkins import cleanup
        print(cleanup(Path.cwd()))

    TEMP_FILE.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit-message")
    parser.add_argument('--expire-walkins',action='store_true')
    parser.add_argument("checkpoint_paths", nargs="*")
    args = parser.parse_args()
    merge_checkpoint(args.commit_message, args.checkpoint_paths,args.expire_walkins)
