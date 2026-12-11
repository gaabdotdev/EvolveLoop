# BUG-001

BUG ID: BUG-001
Component: SandboxManager / DockerSandboxBackend
Observed failure: With the Docker daemon up, `SandboxManager` selected Docker ahead of bubblewrap. `tests/unit/v35-sandbox.test.ts` ("executes echo inside workspace bind") returned exit 1. stderr was `cat: can't open '/tmp/.../marker.txt': No such file or directory`. Integration cases then failed with exit 127 (`/usr/bin/cat` missing in Alpine), a 10s timeout, and an invalid-bind assertion.
Root cause: `buildHardenedDockerArgs` mounted only `request.cwd`, and it mounted that directory at `/workspace`. Callers pass the profile workspace and host absolute paths. A same-path bind does not appear inside `alpine:3.20`, and `--tmpfs /tmp` hides a workspace under `/tmp`. Alpine also does not contain host binaries such as `/usr/bin/cat`. The default user `65534:65534` cannot traverse a mode 0700 workspace owned by the host user.
Evidence: Live probe on 2026-12-10. `docker run -v $ws:/workspace` lists the file. `docker run -v $ws:$ws` and `docker run --tmpfs /tmp -v $ws:$ws` do not. `docker run --user 65534` against a 0700 directory cannot read it. `docker run --user $(id -u) -v $ws:/workspace ... /bin/cat /workspace/marker.txt` prints `ok`.
Fix: Resolve the workspace from cwd or `profile.filesystem.workspace_rw`, mount it at `/workspace`, and rewrite argv paths that point inside it. When Docker runs, use the non-root host uid unless `opts.user` is set. Select bubblewrap before Docker when both are available, because bubblewrap runs the host toolchain. Docker remains the fallback and still refuses host secrets, `docker.sock`, privileged mode, and host networking.
Regression test: `orchestrator/tests/unit/v62-docker-workspace-mount.test.ts`. Re-ran `v35-sandbox`, `v35-e2e-runtime`, `v35-op-e2e-engineering`, and the three previously failing adversarial cases. All passed after the change.
Performance before: Not a wall-clock benchmark. The failing cat case exited in the Docker path without reading the file.
Performance after: The same cat case passed in 4100ms while Docker was still preferred, and in well under a second once bubblewrap was selected again.
Commit: recorded in the test-branch commit that introduces this file.
Status: fixed on `test/v6.2-full-pipeline-benchmarks`. Not applied to the release-candidate branch.
