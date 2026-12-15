# Known Issues & Environment Constraints — ScholaOS

| ID | Area | Description | Mitigation / Status |
| --- | --- | --- | --- |
| KI-001 | Infrastructure / VM | Docker daemon is unavailable inside the Android Linux VM. | Native PostgreSQL 17 and Redis 8 run locally for real-DB testing; `infra/docker-compose.yml` is provided for Docker hosts and CI. |
| KI-002 | Mobile / ADB | Linux VM has no direct `adb` bridge to the Android host. | Flutter verified via `flutter analyze`, `flutter test`, and Gradle debug APK build inside the VM. |
| KI-003 | Storage I/O & Symlinks | Workspace resides on `virtiofs` (`/storage/emulated/10`), which has slow metadata I/O and returns `ENOSYS` on POSIX `symlink()`. | All `venv`, `pycache`, `npm`, and Gradle caches are redirected to VM `ext4` (`$HOME/.cache/projects/ERP-<sha1>/`); `web/` installs with `npm install --no-bin-links` and invokes `node ./node_modules/...` in `package.json` scripts. |
