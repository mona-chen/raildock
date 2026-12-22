# Agent Guide for RailDock

This file contains conventions and operational details for agents working on RailDock.

## Project layout

- `app/` — React 19 + Vite frontend (TypeScript, Tailwind, shadcn/ui)
- `backend/` — Rails 8 API (Ruby 3.4+)
- `docker/` — nginx, supervisor, and entrypoint for the single production image
- `scripts/` — Operational helpers (`backup.sh`, `restore.sh`, `setup-dev.sh`, etc.)
- `dokku/` — Dokku source as a gitignored reference checkout (not actively modified)

## Build & run

### Local development

```bash
make setup-dev   # First time: .env, local base image, dev image, credentials
make start       # Dev stack with live reload (Vite on :5173, Rails on :3001)
make test        # Frontend tests (in the frontend container)
make test-backend  # Backend RSpec (in the backend container)
make start-sim     # Dev stack + the Dokku simulator (macOS preview)
make seed-demo     # Demo organization, projects, services and history
make start-real-dokku  # Lima Ubuntu VM running real Dokku 0.38.34
make connect-real-dokku # Register that VM as a development server
```

Dev runs from `docker-compose.dev.yml` (standalone, not layered on
`docker-compose.yml`): the `backend` service builds `Dockerfile.dev` on top of a
locally-built production image and mounts `./backend` at `/rails`; the
`frontend` service runs Vite with HMR and mounts `./app` at `/app`.
`scripts/dev-entrypoint.sh` seeds the bundle volume, installs dev/test gems,
runs `db:prepare`, then starts Puma with the Solid Queue supervisor in-process
(`SOLID_QUEUE_IN_PUMA`).

### Previewing without a Linux host

Dokku is Linux-only, so a Mac cannot host a real one. `make start-sim` layers
`docker-compose.dev.dokku.yml` on top of the dev stack and runs the in-repo
simulator (`test/dokku-sim`) as an SSH-reachable server: the `dokku` shim answers
app, datastore, config, domain, proxy, checks and `ps` commands, and raw `docker`
commands are forwarded to the host daemon (the socket is mounted), so container
inventory and host metrics see real containers. The simulator authorizes its key
for both `dokku` and `root`, matching what `install.sh` does on a real host.
The `dokku` user is restricted with a forced command
(`command="/usr/local/bin/dokku"`), so bare subcommands such as `domains:add`
reach the shim instead of failing in a plain login shell the way they would
without it — keep that entry when editing `entrypoint.sh`.
`make seed-demo` then creates an admin (`admin@raildock.local` /
`changeme123`), an organization, a server pointed at the simulator, two projects
with apps, a database, a cache, domains, a volume, and deployment/activity/metric
history. `git:sync` prints a build log but builds nothing, so a "deployed"
service is state in the database rather than a running container — use a Linux
host or VM when a real URL is needed.

### Production install

```bash
curl -sSL https://raw.githubusercontent.com/mona-chen/raildock/main/install.sh | bash
```

The installer:
1. Checks for Docker on the host; installs it automatically if missing.
2. Checks for Dokku on the host; installs it automatically if missing.
3. Generates an SSH key in `data/dokku-ssh/` and registers it with Dokku.
4. Clones the repo into the install directory.
5. Generates `.env` and `backend/config/master.key`.
6. Creates a fresh `backend/config/credentials.yml.enc` using the pulled Docker image.
7. Pulls `ghcr.io/mona-chen/raildock/raildock:${RAILDOCK_VERSION:-latest}` and starts the stack.
8. Binds the web UI to port `8888` by default so port `80` stays free for Dokku's Traefik.
9. Creates the "Local Dokku" server record automatically via `DOKKU_HOST`.

The installer also provisions Nixpacks and Railpack. Railpack uses a managed,
restartable BuildKit container and configures Dokku's `BUILDKIT_HOST`; deployment
preflight reports a clear error when a selected external builder is unavailable.

Team invitations require outgoing SMTP. Set `SMTP_ADDRESS`, `SMTP_PORT`,
`SMTP_USERNAME`, `SMTP_PASSWORD`, and `MAIL_FROM` in `.env` (or configure SMTP
in `SystemSetting` after install). Until SMTP is configured, invitations are
still created but the UI warns that the invite link must be shared manually.

Use `BUILD_FROM_SOURCE=1` to build the image locally. Use `INSTALL_DOKKU=0` to
skip Dokku installation when managing only remote hosts. Use `SKIP_DOKKU_CHECK=1`
to bypass the Dokku presence check entirely.

To use an existing Traefik instance on the Dokku host instead of Dokku's
managed proxy, install with `PROXY_MODE=external` and set
`EXTERNAL_PROXY_NETWORK` to the existing Traefik Docker network. Optional
entrypoint, certificate resolver, and redirect middleware names can be set via
`EXTERNAL_PROXY_HTTP_ENTRYPOINT`, `EXTERNAL_PROXY_HTTPS_ENTRYPOINT`,
`EXTERNAL_PROXY_CERT_RESOLVER`, and `EXTERNAL_PROXY_REDIRECT_MIDDLEWARE`.
External mode stops Dokku's managed Traefik and sets the global proxy to
`none` so it does not conflict with the external Traefik. RailDock applies
process-scoped Docker labels directly through Dokku's `docker-options` plugin.
A service is reached by either a `loadbalancer.server.port` or a
`loadbalancer.server.url` label, never both — Traefik rejects a service that
defines both and silently drops every router for the app. RailDock strips any
stale backend label before applying the resolved one, so a port label written
before the container was running cannot linger and shadow the url label.
Wildcard domains get their own routers at priority 1, below every exact
hostname, and use the server's wildcard certificate resolver (Proxy settings,
`external_proxy_wildcard_cert_resolver`). That resolver must use the DNS-01
challenge; when blank, the default resolver is used.
Normal deployment routing never starts, stops, or reconfigures the external Traefik itself. The separately reviewed HTTP analytics setup may configure only its access logging and recreate that proxy, with backup and rollback; see `docs/http-analytics.md`.

When piping the installer through `curl | bash`, either `export` the variables
before the command or pass them as CLI flags. The installer also auto-detects
an existing Coolify or Traefik proxy container and switches to external mode
automatically:

```bash
export PROXY_MODE=external
export EXTERNAL_PROXY_NETWORK=proxy
curl -sSL .../install.sh | bash -s -- /opt/raildock
```

or

```bash
curl -sSL .../install.sh | bash -s -- \
  --proxy-mode external \
  --external-proxy-network proxy \
  --external-proxy-http-entrypoint web \
  --external-proxy-https-entrypoint websecure \
  --external-proxy-cert-resolver letsencrypt \
  /opt/raildock
```

## Remote server setup

Remote hosts are bootstrapped via the script returned by
`GET /api/organizations/:id/server_bootstrap`. Run it as root (the automated
path uses `sudo -n` when the admin user is not root); it installs
Docker, Python 3, Dokku, the datastore plugins, and the Nixpacks/Railpack builders,
authorizes the organization's public key for both `root` and `dokku`, and
raises `sshd` connection limits (validated with `sshd -t`, reloading either the
`ssh` or `sshd` unit). For fully automated provisioning, add the
organization public key to an admin user's `~/.ssh/authorized_keys` first so
`ProvisionServerJob` can connect and run the bootstrap for you.

- **External proxy safety.** With `PROXY_MODE=external`, the bootstrap preseeds
  Dokku's nginx options to false, disables the core `nginx-vhosts` plugin, and
  masks system nginx. Without that, datastore plugin install hooks try to start
  nginx on ports owned by an existing Traefik proxy.
- **SSH port.** `servers.ssh_port` (default 22) is applied by `SshConnectionBuilder`,
  the only place SSH options are built. `DokkuEngine`, `HostEngine`, the
  console (`DokkuTerminalSession`), `LogsChannel`, `ServerTestService`,
  `ProvisionServerJob` and `ServerHealthCheckJob` all go through it, so a new SSH
  client must too: building `Net::SSH.start` options by hand loses the port
  *and* the pinned host-key check.
- **Preflight before bootstrap.** `ProvisionServerJob` runs `ServerPreflight`
  over the admin session before `bootstrap.sh`. The checks are read-only: OS
  (Ubuntu/Debian), arch (amd64/arm64), passwordless sudo for a non-root
  admin, free disk on `/`, RAM, ports 80/443, and whether the host can `curl`
  `<app_url>/bootstrap.sh`. A local or private `app_url` is a warning. Results go to
  the wizard as one `{type: "preflight", checks: [...]}` message on the
  `server_setup:<id>` stream and are kept in `SetupProgress#preflight` for
  the polling fallback. Any `fail` stops the job before the host is modified;
  `warn` is reported and the bootstrap runs. Busy 80/443 is only a warning:
  it is expected behind an external proxy or on a host that already runs Dokku.
  The bootstrap URL is the only interpolated value and is shell-escaped.
- **Server picker.** `POST /api/projects` uses the `server_id` the user chose and
  replies `422 invalid_server` for a server outside the organization rather than
  quietly using another. Without one, `Server.preferred_for_new_project` picks a
  connected server, then the oldest, from the organization's own servers (also
  for instance admins). `preferredServerId` in `app/src/lib/projects.ts`
  mirrors it for the dialog's default.
- **Health job.** `ServerHealthCheckJob` (every 5 minutes on `maintenance`, one
  sweep at a time) refreshes `status`, `status_checked_at` and `status_error`. It
  runs a 10-second `version` probe with one retry, holds no transaction or row
  lock during SSH, and writes back only those columns with `update_all`. It never
  writes `host_key`. The `maintenance` worker has two threads so a sweep cannot
  delay provisioning or a project deletion.

- The setup id is issued by the server (`POST /servers/provision` returns it) and
  bound to the requesting user/organization; the wizard subscribes to the
  returned id, and `provision_status`/`ServerSetupChannel` refuse anyone else.
- `ProvisionServerJob` runs on `maintenance`, refuses a host that is already
  registered before it touches SSH, and builds the remote command with
  `ProvisionServerJob.bootstrap_command`, which shell-escapes every value and
  whitelists `PROXY_MODES`. Never interpolate request values into that command.
- A pinned host key is set on create only; `update` cannot overwrite it.
- A server that still hosts projects cannot be deleted (`422 server_has_projects`,
  `has_many :projects, dependent: :restrict_with_error`).

## Credentials & secrets

- `backend/config/credentials.yml.enc` is **not committed**. It is generated per install.
- `backend/config/master.key` is **not committed**.
- All production secrets live in `.env`.
- The Docker entrypoint creates a fresh `credentials.yml.enc` if it is missing.

When changing code that touches Rails credentials, ensure fresh installs still work without a pre-existing `credentials.yml.enc`.

## Backups

- Service backup artifacts are stored under `${BACKUPS_DIR:-./data/backups}` and mounted at `/rails/storage/backups` in production.
- `RunDueBackupsJob` scans due schedules every minute through Solid Queue recurring tasks. A
  schedule can be paused (`enabled = false`) without losing its next-run bookkeeping; the job uses
  the `BackupSchedule.due` scope so paused schedules are skipped. Retention defaults follow the
  cadence (daily 7, weekly 4, monthly 6) and the cap is 90.
- Backup and deployment work run on **separate Solid Queue workers** (`config/queue.yml`):
  deployments on `deployments`, lightweight housekeeping on `default`, every data-safety job
  (backups, PITR, restore drills, destination verification) on `backups`, and destructive project
  teardown on `maintenance`. A backup upload wedged on
  a dead destination can then stall nothing but its own queue — a shared single worker with three
  threads let a pile of stalled backup jobs starve deployments entirely. `maintenance` is separate
  from `backups` so a long deletion cannot delay PITR WAL archiving.
- Recurring jobs coalesce instead of piling up (`BackupQueueAware`): `RunDueBackupsJob` and
  `RunPostgresPitrJob` stop adding work while the `backups` queue is deeper than `BACKLOG_LIMIT`, and
  the PITR job never enqueues a second archive/base job for a config whose previous child is still
  waiting or running. `PostgresPitrConfig#due_for_retry?` backs a failed config off for
  `RETRY_BACKOFF` (15 min) rather than retrying it on every scheduler tick.
- `PATCH /api/services/:id/backup_schedules/:schedule_id` edits frequency, retention, `enabled` and
  destinations. Destination ids are only rewritten when the request includes the key, so toggling a
  schedule can never silently drop its destinations. A frequency change recomputes `next_run_at`,
  and resuming a paused schedule whose slot passed schedules the next run a full interval out.
- The schedule endpoints permit snake_case keys and also accept the camelCase aliases; the dashboard
  sends snake_case (`scheduleBody` in `lib/api.ts`). Camel keys used to be dropped silently, which made
  every schedule created from the UI fail. `backup_schedule_params` returns a plain hash: assigning a
  Hash into permitted `Parameters` makes it unpermitted again. Destination ids are checked against
  `BackupDestination.reachable_from` at the API boundary, not in the model, so copies and internal
  bookkeeping never fail on a destination deleted later.
- Logical dumps are gated on the subtype's `backup`/`restore` capabilities (`Service#logical_backup_supported?`),
  not on `service_type_database?` — Redis is a `cache` and backs up like a database. A `database` schedule
  on a service without those capabilities is invalid. Retention is 1–90 for every schedule.
- Restore drills probe readiness per engine (`RestoreDrillJob#readiness_command`); never assume Postgres.
- Point-in-time recovery only accepts a `verified` destination (`422 destination_unverified`); WAL ships
  every minute unattended. PITR never recovers into the *live* database: drills recover into an
  isolated instance, and `POST /api/services/:id/recovery/pitr/restore` (`target_time`, `name`;
  `update` permission) recovers into a **new** Postgres service in the same project/environment,
  mirroring Railway's staged restore. The target must fall after the oldest completed `pitr_base`
  and no later than the last archived WAL (`422 outside_window`); a taken name or a running restore
  replies `409` (`name_taken`, `restore_in_progress`). `PitrRestoreJob` (queue `backups`, tracked by
  `PitrRestore`) reuses `PostgresPhysicalRecovery`: while the verified isolated instance is up it
  `pg_dump -Fc`s the source database (Dokku names it after the app, `.`/`-` → `_`), creates the new
  datastore and loads it with `postgres:import`, then requires the new service to report the same
  user-table count before it is marked `running`. On failure it removes only what it created (the
  isolated instance, the new datastore and the never-live service record). Only the service's own
  database is copied; extra databases in the source cluster are not.
- A backup is only marked completed after its artifact is persisted and SHA-256 verified.
- A backup is only marked completed once at least one copy exists. Remote copies are verified with `head_object` (size match) right after upload; request a destination that cannot be written and the run fails loudly instead of reporting success.
- `BackupDestination.reachable_from(server)` resolves both the server's own destinations and its organization's, so a destination selectable in the UI is always writable by scheduled backups.
- Where a backup goes by default is a service choice that falls back to an organization default: `services.default_backup_destination_ids` → `organizations.default_backup_destination_ids` → local only. The service column must stay **nullable** — `nil` means "inherit" and `[]` means a deliberate local-only choice, so a `[]` default would make inheritance unrepresentable. `PATCH /api/services/:id/recovery/preferences` is where the destination picker persists itself, `GET /api/services/:id/recovery` returns the resolved list so the picker never renders "Local only" first, and `BackupDestination#forget_from_backup_defaults` prunes a deleted destination out of both defaults.
- `VerifyBackupDestinationsJob` re-proves every destination older than `MAX_AGE` (7 days) every 6 hours via `config/recurring.yml`. Verification writes, `head_object`-checks, then deletes a probe object, so a rotated key or tightened bucket policy is caught on a schedule instead of at restore time. `DataSafetyReport` reads the same `status`/`last_verified_at`/`last_error` fields.
- `Backup` rows outlive their `Service` (`dependent: :nullify`, nullable `service_id`) and carry `service_name`/`project_name` in `metadata`, so a destroyed service can still be restored from its last artifact.
- Destination providers: `s3`, `r2`, and S3-compatible presets `b2`, `wasabi`, `spaces`, `hetzner`, `minio`,
  `gcs` (HMAC interop). `BackupCopy#kind` stays `local`/`s3`/`r2`; write `destination.copy_kind`, never
  `destination.provider`. Creating or editing a destination probes it first and persists nothing on failure;
  interactive verification uses short timeouts and never retries permanent errors (bad credentials, missing
  bucket, wrong region). `scripts/decrypt-backup.rb` decrypts an artifact offline with its recovery key.
- S3-compatible and Cloudflare R2 destinations encrypt artifacts with AES-256-GCM before multipart upload; save the one-time recovery key off-host. `BackupDestinationClient` retries transient S3 errors with backoff, supports custom endpoints with path-style addressing (MinIO/R2), and does not retry bad credentials.
- `aws-sdk-s3` (1.206+) removed `FileUploader`'s `thread_count` and injection of the multipart executor became the caller's job. `BackupDestinationClient#upload` passes an `executor:` built for one upload and shuts it down afterwards — without it the multipart path raises on the first part, and passing `thread_count` leaks into `put_object` ("unexpected value at params[:thread_count]") for anything below the multipart threshold. Do not swap it for a process-wide memoized pool: Puma can be started with `WEB_CONCURRENCY`, and a thread pool does not survive a fork.
- Keep the backup directory on durable storage and include it in host-level disaster recovery.
- Docker named volumes and host-path mounts support snapshots, destructive verified restores, and isolated restore drills.
- PostgreSQL PITR uses daily physical base backups plus continuous WAL archiving. `RunPostgresPitrJob` uploads WAL every minute and applies the configured retention window. `PostgresBaseBackupJob` runs `pg_basebackup -D - -Ft -z -X fetch`: tar output on stdout cannot stream WAL, and `-X stream` is the default, so it has to be turned off explicitly.
- `RunRecoveryDrillsJob` restores the latest artifacts into disposable databases/volumes each week and always removes the isolated resource afterward.
- Surfaces: Settings → Backups (organization destinations) and `GET /api/admin/data-safety` (`DataSafetyReport`) list datastores without a verified destination, volumes without snapshots, destinations that stopped verifying, backups that only exist on this host, and PITR configs whose WAL archiving stalled or errored.

## Environments

Each project owns environments; `production` is created with the project, is marked `is_default`,
and cannot be deleted. This mirrors Railway, Coolify and Dokploy — see
`docs/reviews/2026-09-18-003-environments-and-backup-schedules.md` for the comparison.

- `Service belongs_to :environment` and is assigned to the project's default environment on create.
  The canvas filters the already-loaded service list by the active environment (`?env=<id>`), and
  `AddServiceModal` passes the active `environment_id` so a service is never created in the wrong
  environment by accident.
- Creating a service while viewing `staging` creates it in `staging`. Never drop `environment_id`
  from `ServicesController#service_params`.
- `Environment#before_destroy` refuses the default environment and refuses any environment that
  still owns services (matching Dokploy's `deleteEnvironment`). Do not weaken either guard: a
  switcher must never be able to orphan a running app.
- Deleting an environment is refused with `422 environment_guarded`, not a silent success.
- `projects.environment` is a **display label** kept in sync with the default environment's name so
  the projects list keeps working. Rename the environment through `Api::EnvironmentsController`,
  which syncs the label — do not treat the column as the source of truth.
- `Project#as_json` serializes `environments` (id, name, slug, is_default, service_count). Without
  it the environment switcher renders empty even though the settings pane is populated.
- **Duplication is staged, never live.** `EnvironmentDuplicator` copies every service and its
  configuration into a new environment, but every copy starts `stopped` with no deployment and
  nothing is created on the Dokku host. Railway stages a duplicate for review before it can reach
  anyone; keep it that way. `EnvironmentSync` adds and updates, never deletes — services that exist
  only in the target are reported (`plan.removed`) so they can be removed through the guarded
  destroy endpoint instead of a sync silently deleting a database. Do not add a delete path to
  `EnvironmentSync`.
- **A copy must never inherit an instance identity.** `ServiceCopier` (used by both the duplicator
  and the sync) builds from `ServiceBlueprint`, which deliberately excludes `dokku_app_name`,
  `webhook_token`, `status`, `last_deployed`, canvas coordinates, backups, deployments, PITR and
  process types. `Service#generate_dokku_app_name` only fills a *nil* attribute, so a `dup` would
  carry the original app name and collide on the host. A copied Docker volume likewise gets a fresh
  name (`StorageMount.volume_name_for`) — sharing one would let two services write the same data.
- **`ServiceBlueprint#differences_from` is directional on purpose.** It reports what the target is
  missing or has drifted on, so a staging-only variable or an extra build setting is not "drift".
  Sync merges `config`/`config_overrides`/`external_networks` instead of replacing them, and never
  removes a variable, mount, schedule or link. Diff labels name fields, never values, because
  environment variable values are secrets and those labels are rendered in the UI.
- Duplication does not copy domains: two Dokku apps cannot serve one hostname. A copy of a publicly
  reachable service gets its own temporary domain, and skipped custom domains are reported back in
  `summary[:warnings]`.
- Not implemented yet: PR environments and environment-scoped variables (`shared_vars` remain
  project-level).

## Destructive operations

Anything that deletes production data has to be explicit and recoverable. Keep these invariants when adding or changing endpoints:

- **Manifest applies never delete by default.** Services missing from a manifest are kept and reported (`skipped_removals`); destroying them requires `allow_removals: true` plus a `RemovalConfirmation` token bound to the project, manifest revision, and the exact service list.
- **Removals run only after every earlier phase succeeded.** A failed create/link/deploy must never cascade into a deletion (`blocked_removals`).
- **Repository imports keep unrelated services.** `RepositoryImportsController#apply` passes `allow_removals: false` unless the user confirmed the exact removal list for the reviewed commit.
- **A repository import never replaces the project's manifest with one that drops services.** `adopt_manifest!` stores the imported manifest only when it still describes every service the project owns, or when the user confirmed the removals. Otherwise the existing `manifest_content` is kept, `manifest_drift_detected` is set, and an `ActivityEvent` names the services that were kept — the response reports `manifest_adopted: false`. `ManifestApplyJob` likewise clears the drift flag only when the applied content matches the stored manifest and no removals were withheld.
- **Data-bearing services are snapshotted before destruction.** `DestructionSnapshot` exports every datastore and persistent volume to a *verified* destination first and refuses the destroy when that is impossible; `force_destroy_data: true` is the only way past it and is logged as an `ActivityEvent` warning.
- **Destructive endpoints require a typed name.** `DELETE /api/services/:id` needs `confirm=<service name>`; `DELETE /api/projects/:id` needs `confirmation=<project name>`; deleting the last backup needs `force=true`. All reply `428 precondition_required` with a `code` (`confirmation_required`, `snapshot_required`, `last_backup`, `removals_required`) and an impact summary instead of acting.
- **Project deletion is queued, never done inside the request.** `DELETE /api/projects/:id` sets `deletion_status` and replies `202`; `ProjectDeletionJob` (queue `maintenance`) takes the destruction snapshot, records `snapshot_required`/`resources_not_removed` on failure, and removes the resources. A repeated request attaches to the operation already queued or running. `ServiceOperationLock.with_project` refuses other work on a project whose deletion is pending, and a deletion older than `Project::DELETION_STALE_AFTER` (2 hours) is treated as stalled so the row cannot wedge the project forever — retrying `DELETE` re-queues it. Never clear `deletion_requested_at` without also clearing the status.
- **`Project` destruction is opt-in.** `destroy_services_dokku` runs `prepend: true` before the association cascade and raises unless `allow_resource_destruction` is set, so a bare `project.destroy!` cannot wipe apps and datastores. Use `Project#destroy_with_resources!(confirmed: true)`, and if Dokku refuses, nothing is deleted so the operation can be retried.
- **Restores are destructive too.** `POST /api/services/:id/backups/:backup_id/restore` requires `confirm=<service name>` and takes a `DestructionSnapshot` with `trigger: "pre_restore"` of the *current* data before importing, so the restore itself is reversible. It replies `428 snapshot_required` when no safety snapshot can be taken; `force_destroy_data: true` is the only way past that.
- **Backup destinations are never removed as a side effect.** `Server`/`Organization` declare `has_many :backup_destinations, dependent: :restrict_with_error`, and `BackupDestination` restricts its `backups`/`backup_copies`/`postgres_pitr_configs`. A destination owns off-host artifacts that outlive both the server and RailDock, so delete the destination deliberately (it must be empty) before deleting its owner.
- **Retention can never empty a service.** `BackupRetention` keeps the newest artifact of every `backup_kind`, never expires `pre_destroy`/`pre_restore` safety nets, clamps `keep` to a minimum of 1, and logs rather than raising when `Backup#remove_file!` refuses the last copy. `BackupSchedule#enforce_retention!` scopes expiration to its own `backup_kind` **and** its own `metadata["schedule_id"]` — a short volume window must never delete database artifacts.
- **PITR retention keeps the newest base backup and WAL segment** even when the whole window has aged past `retention_days`, so a stalled archive cannot leave the datastore with zero recovery points.
- **`uninstall.sh` dumps the RailDock database before removing volumes.** The Postgres volume holds the per-destination recovery keys, which are the only way to decrypt artifacts already in object storage; `preserve_state()` writes a `pg_dump` next to the install directory and refuses to delete the volumes when that fails unless the operator explicitly confirms (`--force` does, by design, skip that prompt).

## CI / release

- `develop` is the integration branch: feature branches merge into it, and CI
  runs on `develop` and `main`. `main` is the release branch; `release-main.yml`
  still publishes `edge` only from `main`, so work can land on `develop` without
  publishing an image.
- `.github/workflows/ci.yml` — lint, test, security audits (Brakeman, bundler-audit, npm audit).
- `.github/workflows/release-main.yml` — builds and pushes `edge` image on every push to `main`.
- `.github/workflows/build.yml` — builds and pushes image on git tags.
- `.github/workflows/release.yml` — creates GitHub release on git tags.
- `.github/workflows/deploy.yml` — manual deploy to a server via SSH with rollback.

## Working with Dokku

Dokku is the deployment engine; RailDock is a multi-host control plane that
drives it over SSH. **Prefer Dokku's own declarative mechanisms over
reimplementing them in Rails.** The exceptions below are deliberate and were
verified against Dokku v0.38.34 — `dokku/` is a gitignored reference checkout
(`git clone https://github.com/dokku/dokku.git dokku`); read it and check the
version the target servers run before assuming a behavior.

- **Managed proxy mode: let Dokku own routing.** Use its native commands
  (`proxy:set`, `ports:set`, `domains:add`, `traefik:labels:*`) instead of
  writing labels by hand.
- **External proxy mode: RailDock owns the routing labels.**
  `ExternalProxyConfigurator` writes process-scoped `docker-options` labels
  because Dokku's `traefik-vhosts` plugin only ever runs *its own* Traefik
  container (`network_mode: bridge`, hardcoded `80:80`/`443:443`) and has no
  supported way to front an external Traefik. Its label hook also fails closed:
  disabling the per-app proxy means the custom labels file is never read, while
  enabling it injects Dokku's own routers (with a `leresolver` that does not
  exist on the external proxy). Do not try to reconfigure the plugin to reach
  someone else's Traefik.
- **Deploy scripts live in Dokku's `app.json` for git deploys.** Dokku runs
  `scripts.dokku.predeploy` during the release phase (before traffic) and
  `scripts.dokku.postdeploy` after deploy; both fire under `git:sync` +
  `ps:rebuild`, which is the path RailDock uses. Persisted scripts therefore
  carry their provenance (`source` = `repository`/`manifest`, plus `format`),
  and `DeploymentJob#run_deploy_scripts` skips any phase Dokku will run itself
  so a repository `app.json` is never executed twice. RailDock runs a script
  itself only for manifests that are not in the deployed repo: UI/DB/template
  manifests, `git:from-image` deploys, and subdirectory deploys. Keep it that
  way.
- **Static sites are built by a static-capable builder and served by Caddy.**
  A service with `config["staticSite"]["publishDirectory"]` (manifest
  `publish_directory`) is a static bundle. `StaticSiteConfigurator` forces
  railpack (else nixpacks), merges `RAILPACK_SPA_OUTPUT_DIR` /
  `RAILPACK_NODE_VERSION` or `NIXPACKS_SPA_OUT_DIR` / `NIXPACKS_NODE_VERSION`
  into the build env, and writes the Caddy command to
  `ps:set <app> dockerfile-start-cmd`. The command has to be supplied because
  Dokku's railpack and nixpacks build stages set `ENTRYPOINT`, which clears the
  image `CMD` railpack put the serve command in, and nixpacks otherwise defaults
  to the removed Node 18. An explicit `start_command` or a `dockerfile` builder
  passes through untouched. `StaticSiteDetector` records this automatically when
  importing a recognized Vite/CRA/Angular/Astro/Gatsby/Next-export repo.
  A **plain static site** (no build step) is a bare `index.html` at the service
  root and is marked `config["staticSite"]["plainStatic"]` / manifest
  `plain_static`, never a `publish_directory` — the files already live at the
  root, and the SPA output-dir vars must not be set for it. `RepositoryDiscovery`
  only treats a root-level `index.html` as plain static (a nested one is usually
  an app's assets), `StaticSiteProbe` detects it at deploy time, the nixpacks
  Staticfile provider is served with NGINX (`NIXPACKS_PLAIN_SERVE_COMMAND`) while
  railpack's Staticfile provider is served from the Caddyfile it writes next to
  the app files (`caddy run --config /app/Caddyfile ...`) — distinct from its
  SPA providers' `/Caddyfile` — and `ServiceBlueprint`/`ServiceCopier` copy the
  flag through `config` like any other static setting.
- **Reconcile, do not track.** Apply the desired state and diff it against what
  is actually on the host (`docker-options:report`, `ports:report`), removing
  anything stale. Never rely only on the labels RailDock *thinks* it wrote —
  `_externalProxyLabels` missed a stale `loadbalancer.server.port` and left
  Traefik rejecting every router for the app. Check `docker_option_add`/`remove`
  results instead of ignoring them. A Traefik service takes a
  `loadbalancer.server.port` or a `loadbalancer.server.url`, never both.
  `ProxyDriftCheckJob` re-checks running containers every 6 hours and raises a
  warning `ActivityEvent` when routing is actually broken (a service defining
  both backend labels, routers with no backend, or a missing host rule) — not
  for a benign pending change such as a container still on the `port` label
  that the next deploy turns into `url`.
- **A domain's port is a reference, not a snapshot.** A blank
  `Domain#target_port` means "follow the app" and resolves through
  `Service#effective_port` (`detected_port` → `port` → 5000) in
  `Domain#resolved_target_port`; only store a `target_port` when the user asks
  for a per-domain override. Every routing consumer (Traefik labels, Dokku
  `ports:set`, port detection) must use `resolved_target_port` rather than a
  hand-rolled `port || detected_port` chain — disagreeing chains are what made a
  freshly added domain route to a different port than the UI promised.
  `DomainSync` performs each add/update/remove over a single SSH session and
  returns a result instead of raising, so `Api::DomainsController` can roll the
  record back when the host refuses the change. `POST .../domains` is idempotent
  (an identical resubmission returns `200` with the existing domain) and replies
  `409 domain_exists` for a conflicting hostname; `DELETE` succeeds quietly when
  the domain is already gone; `PATCH /api/domains/:id` edits hostname, SSL and
  the port override.
- **Drift merge is review-first and never destructive.** `ManifestDrift`
  (surfaced at `GET /api/projects/:id/manifest/drift` and
  `POST /api/projects/:id/manifest/merge`) reports how the stored manifest
  differs from live services and proposes a manifest that folds accepted live
  values back in. It never persists anything: the proposed content goes back
  into the editor and is saved through the normal `PATCH /manifest` path, so
  validation and the removal-confirmation flow still run. A service the
  manifest declares but that no longer exists is never merged away, and
  services the manifest does not own (`managed_by: ui`) are never adopted.
  Only native `raildock.toml`/`raildock.json` can be regenerated; compatibility
  formats (railway.toml, railway.json, app.json) report `supported: false`.
- **A static frontend is a builder decision, not a Procfile.** Dokku's railpack
  and nixpacks builder stages set `ENTRYPOINT []`, which clears the image `CMD`
  that carries the builder's start command, so a static site has no process for
  the docker-local scheduler to run and the deploy dies with
  `Error response from daemon: no command specified`. `StaticSiteConfigurator`
  owns that decision: an explicit `config["staticSite"]` wins, `StaticSiteProbe`
  fills in the publish directory from the repo at the deployed revision when the
  service declares none, and a deploy that still reaches an image with no
  command reads the Caddy serve command back out of the built image, saves the
  publish directory, and retries once (the rebuild is cached). A repo
  `Dockerfile` or `Procfile` always passes through untouched — it declares its
  own process — and a herokuish app with no `start` script (`Missing script:
  "start"`) is sent to the same static-site settings.
- **`restart_policy` is stored hyphenated.** Rails' enum reader returns the
  label (`on_failure`) while the database, manifests and the JSON API use the
  stored value (`on-failure`). Use `Service#restart_policy_value` (as `as_json`
  and `ManifestReconciler#build_actual_state` do) rather than the bare reader
  whenever a value is compared against or written to a manifest.

## Making changes

- Keep changes minimal and focused.
- Follow existing Rails/React style.
- Frontend ids are strings. Rails serializes integer ids, so any resource the UI compares ids for needs a normalizer in `app/src/lib/apiTransforms.ts`. A raw numeric id never equals a stored or typed string id — that silently broke `environmentId` on the canvas and `BackupDestination#id` in the default-destination picker (the star and the checkboxes read as "off" no matter what was saved).
- Run tests before committing.
- Update this file if you change install, release, backup, or credentials flow.
- Do not commit `.env`, `master.key`, or `credentials.yml.enc`.

- **Empty managed storage adapts to non-root images.** If a Docker-local deploy
  fails with a permission error, `ManagedStoragePermissions` resolves the built
  image's numeric UID/GID with an isolated `id` invocation, checks registered
  service-owned named storage or dedicated legacy binds under Dokku’s managed storage
  root, and initializes only empty root-owned directories before
  one cached rebuild. It never recursively changes data, handles arbitrary host
  mounts, or takes over custom/shared volumes. Keep the filesystem guards and
  one-retry boundary; ownership of populated storage requires deliberate migration.

- **Git object-store permission recovery is scoped and single-retry.** On the exact
  `insufficient permission for adding an object to repository database` sync error,
  `GitRepositoryPermissions` verifies the app's canonical bare repository under the
  system dokku account's home, takes Dokku's standard deploy advisory lock, and fixes
  only root-owned/unwritable object-directory metadata. It refuses symlinks, alternates,
  mounted object directories, unexpected owners, and nonstandard/unverifiable paths.
  Object files remain immutable: never chown/chmod Git object files, refs, hooks,
  application data, or entire host trees. Failed/refused repairs are logged without
  retry; a verified repair permits exactly one sync retry and emits an activity event.

## Operation boundaries

- Organization context is resolved through the authenticated user's memberships;
  an unknown/foreign `X-Organization-ID` is forbidden, never a personal fallback.
  Authorization helpers raise `ApplicationController::AuthorizationDenied` so an
  action cannot persist changes after rendering a denial. Broad operational
  rescues must re-raise this exception and `ServiceOperationLock::Busy`.
- Project manifests, generation, and drift comparison operate on the default
  environment. Never reconcile copied services by name across environments.
- Bulk deploy/restart/stop/cancel defaults to the project's default environment;
  `environment_id` selects another environment. Never interpret omission as all.
- `ManifestOperation` durably binds pending removals to deployment ids, service
  identities, and the reviewed manifest digest. The finalizer runs only after
  successful deployments; changed manifests or failed/missing/cancelled
  deployments block removals. A recurring finalizer handles interrupted workers.
- `ServiceOperationLock` serializes direct service mutations, deploys, and
  restarts with a PostgreSQL advisory lock. Busy API operations return 409;
  workers retry without cancelling dependent deployments.
- PITR retention preserves complete WAL chains from the base anchoring the
  retention window, and keeps timeline history. Physical drills must boot an
  isolated PostgreSQL instance and verify recovery with SQL; listing a tar file
  is not a successful restore. Drills never publish ports or modify live data.
- The production entrypoint generates missing installation credentials and fails
  startup on migration errors. Never mark unexecuted migrations as applied.
- CI uses Node 24, includes opt-in real PostgreSQL recovery on a disposable Docker
  host, and gates image publication. Main publishes only the exact commit whose
  CI succeeded; tagged releases run the reusable CI workflow before publication.
  `scripts/test-image.sh` checks fresh startup before publishing main images.

## Project-scoped member access

- A `member` can be limited to selected projects; owners and admins always see the
  whole organization. `organization_memberships.all_projects` (default true) plus
  `project_access_grants` holds the selection. Grants never outlive their
  membership or project (`dependent: :destroy` on both sides).
- The API accepts snake_case (`all_projects`, `project_ids`) and the camelCase
  aliases. A request that sends only `project_ids` means "selected", never a silent
  widening to all projects; `ProjectAccessParams` rejects an empty selected set
  (`422` `projects_required`) and project ids outside the organization.
- All enforcement goes through `OrganizationMembership#can_access_project?`,
  `Authorizable` (`scoped_projects`, `authorize_project!`, `authorize_service!`)
  and `AgentScope` for `/api/v1` and `/mcp`. Add new authorization paths there
  instead of hand-rolling `project.organization_id ==` checks, and never return a
  project or service a scoped member was not granted.
- Invitations carry `all_projects` + `project_ids` until acceptance materializes
  the grants in a transaction. An invitation for an admin/owner role is forced to
  full access; promoting a member to admin clears the effective restriction.
- Frontend ids are strings: normalize `allProjects`/`projectIds` through
  `apiTransforms.ts` so the access picker compares against the string project list.

## Agent access

- `ApiToken` is a **delegated user**, not a new principal. A `Bearer rd_…` token
  resolves to its owner and organization; the member's role still decides what
  is allowed, and the token narrows it with `scopes` (`read`, `deploy`,
  `config:write`, `destructive`) plus an optional project/environment binding.
  Effective permission is the intersection, never the token alone.
- Only the SHA-256 digest is stored. The secret is returned once at creation;
  `prefix` identifies it in logs and settings. Revoke, never delete, so audit
  rows keep resolving. A revoked/expired token or a removed membership returns a
  specific `code` (`token_revoked`, `token_expired`, `membership_revoked`) so an
  agent can stop retrying.
- `/api/v1` is **additive** and presenter-based. Never reuse the dashboard
  serializers (`Service#as_json`, `Project#as_json`) for it: they are shaped for
  the UI and must not define the agent contract. Environment variable values,
  config values, SSH keys and the webhook token are never serialized; callers get
  names and `webhook_configured` instead.
- Agents use the same destructive protocol as humans: typed confirmation, the
  `428 precondition_required` codes, pre-destruction snapshots and
  `ServiceOperationLock`. There is no agent-only bypass, and `destructive` scope
  is required in addition to the confirmation.
- Diagnosis composes stored deployments, metrics and activity and performs no
  SSH. Missing samples are `available: false`, never zero usage.
- Writes are reviewed, async and retry-safe. `AgentPlan` signs the reviewed
  content, base digest and removal list for 15 minutes; `POST /plans/apply`
  refuses a stale base (`409 plan_drifted`) and unconfirmed removals
  (`428 removals_required`). `POST /services/:id/deploy|restart` requires an
  `Idempotency-Key`; a repeat returns the original `Operation`. Operations
  point at the authoritative record and derive status from it — do not copy a
  deployment's status into the operation row. Agent-caused writes set
  `ActivityEvent#api_token_id` through the job that performs them; the job
  resolves the token from the `Operation` that points at its deployment. Do not
  add audit keyword arguments to `DeploymentJob`/`RestartJob` enqueues: Solid
  Queue evaluates `limits_concurrency` keys with the job arguments, so an extra
  argument breaks enqueueing before the job can run.
- Frontend ids are strings; the v1 presenters do the same. Any new v1 resource
  needs a string id and must stay out of the dashboard serializers.
- Account credentials are person-owned, not machine-owned. `PATCH /api/profile`
  updates name/email/password and requires the current password for email or
  password changes; API tokens are refused with `token_not_allowed`. Do not
  expose this through `/api/v1` or MCP. Organization profiles use
  `PATCH /api/organizations/:id` and require an owner/admin membership.
- `/mcp` is transport only. `Mcp::Toolset` composes the same `AgentScope`,
  presenters, `AgentWrites`, `AgentPlan` and `AgentPlanApply` as the REST
  controllers, so a tool can never bypass a scope, binding or authorization
  check. Keep the tool list and `docs/agents-api.md` in sync when an endpoint is
  added, and add the path to `AgentApiDocument` — a spec asserts every
  `/api/v1` route is described. Per-token rate limits live in `AgentRateLimit`
  and apply to both surfaces; do not move the counter into PostgreSQL.

## Interface conventions

- Use Lucide for interface controls; keep framework/database brand marks in `ServiceIcons`.
- Service panel: Networking holds domains only. Volumes live with their snapshots in the Storage tab
  (named Backups for datastores, which also get Database backups and, for Postgres, Point-in-time).
  `?tab=storage` is a legacy alias for that tab and `?section=` selects the sub-section. Backup UI
  building blocks (schedule form/list, artifact list, destination checklist) live in
  `features/service-panel/tabs/recovery/` — reuse them instead of forking per tab.
- Use `IconButton` for icon-only actions: 16px glyph, 2px stroke, minimum 32px target,
  accessible name and tooltip. Navigation icons may be 18px; service logos may be 20px.
- Icons identify actions or service types. Avoid decorative rockets, sparkles, uppercase
  eyebrow headings, promotional status cards, and repeated status copy.
- Retain user drafts when a request fails. Reset forms only after confirmed success.
- The clipboard fallback must insert its scratch textarea inside the open Radix
  dialog. Appending it to `document.body` lets the dialog focus trap steal focus,
  so `execCommand('copy')` reports success while copying nothing — which is what
  happens on HTTP-served instances where the async Clipboard API is unavailable.
- Monitoring must distinguish loading, missing samples, failed requests and stale data.
  Primary-container metrics must not be described as aggregated service usage.

## Release versions

`VERSION` is the next development base (currently 0.1.0). Main images embed
`<base>-dev.<sha>` and update one rolling `edge` GitHub prerelease/tag after CI
and image publication. Never create a GitHub tag/release per main commit.
`./scripts/release.sh 0.1.0` creates an intentional versioned release; its
release page waits for image publication, and image tags omit the `v` prefix.
Release notes are written by hand in `docs/release-notes/<tag>.md` (for example
`docs/release-notes/v0.1.0.md`); the release workflow supplies the heading,
image line, install snippets (`docs/release-notes/_install.md`) and Full
Changelog link. When that file is missing the workflow falls back to GitHub's
generated notes, which only list merged pull requests — and this repo pushes
straight to `main`, so the fallback normally produces an empty "What's new"
section. Write the notes file before tagging.
Versioned installations check stable releases; development installations track
edge. Historical generated releases are cleaned only through an explicit,
reviewed cleanup plan; preserve real versions, assets, and container images.

## Dashboard self-updates

The API schedules a host-owned transient systemd service; it never replaces its
own container synchronously. Docker's restart policy manages the app container;
systemd manages only the one-shot updater. SSH updates require a matching local
host and the current container id on that host, never the first managed server.
The host job locks updates, pulls the exact image version, takes a checksummed
custom-format control-database backup and verifies its catalog, recreates only
RailDock, checks health, and falls back to the previous immutable image on
failure. It does not automatically reverse database migrations. Logs, backups,
and status are root-private under `data/updates/<operation>` on the host.
The API returns 202 for accepted scheduling; UI/automatic updates share this
runner and report host progress or rollback. Missing systemd or unverifiable
host identity fails before the current app is stopped. `BUILD_VERSION` records
the image's immutable version so an `edge`/`latest` Compose alias cannot hide it.

## Observability collection

- Resource history runs every minute. `MetricsSamplerJob` batches Docker stats per host; never return to one Docker stats invocation per service. Host CPU uses a one-second `/proc/stat` delta, memory uses `MemAvailable`, and failures remain unavailable rather than zero.
- Host live views coalesce collection across workers with a PostgreSQL advisory lock and a ten-second freshness window. Keep SSH outside a database transaction and do not lock the Server row while collecting.
- Settings → Observability independently disables host/application metrics and sets retention (1–90 days). Disabling collection preserves history until expiry; cleanup must run even when both collectors are off. Live endpoints must honor collection settings too.
- Container metrics cover the primary web/datastore container. Host metrics include the whole server. Neither constitutes HTTP analytics, application traces or intrusion detection; do not present network bytes as request counts or attack evidence.

- HTTP analytics reads opt-in Traefik/Caddy JSON access logs. Explicitly reviewed setup can manage logging on an external or Dokku-managed Compose Traefik; never change routing or certificates as a side effect. Discovery is read-only and returns no Compose content/secrets to the browser. A 15-minute signed review binds server, container identity, source digest and the path-retention choice; verify again before writing. Setup runs in a host-owned systemd unit with a private original-config backup, rollback on failed startup, and durable result recovery after API/worker interruption. Dokku templates use the native `traefik-template-source` hook; refuse existing third-party hooks. Other managers may overwrite logging later. Automatic logging excludes paths, IPs and headers unless the review opts into paths, which then adds `RequestPath` to the proxy log — the only field that can carry user data to disk — and is reported in the review. Automatic logging buffers writes, and rotates at 25 MiB with two backups checked hourly; files may exceed that size between checks. Disabling collection stops ingestion, not shared proxy logging. `HttpTrafficCollector` uses a host advisory lock, ten-second coalescing, a 2 MiB read budget, sanitized aggregate-only output, bounded path cardinality and atomic cursor/bucket commits. Initial enable starts at EOF. Report backlog, malformed lines and rotation gaps instead of claiming complete coverage. Path persistence is off by default; never persist query strings, raw client IPs, headers or bodies.
- Traffic has minute and hourly rollups. Minute detail expires after at most two days; hourly retention is configurable from 1–30 days. Longer dashboard windows read hourly aggregates. Merge latency histogram counts before calculating percentile bounds; never average p95 values.
- `observability` has its own two-thread queue worker for collection and email. Keep it separate from deployments and backups. Monitoring policies and additional email destinations belong to an organization and require owner/admin access. Thresholds are sustained and deduplicated, SMTP failure is visible, and jobs re-check policy before delivery. Do not describe SMTP acceptance as inbox receipt or guarantee exactly-once email across a crash.
- Host detail lives at `/dashboard/servers/:serverId` with `?tab=resources|http`. It is a full page, not a modal. The overview reads cached metric rows without SSH. Keep logical core count and used/total/available memory/storage visible; older samples without capacity fields must remain explicitly unavailable.

## Service connection telemetry

- `NetworkFlowCollector` is enabled by default per server with live-only retention, and explicit opt-outs are preserved. It uses read-only Linux TCP_INFO socket counters through `nsenter`/`ss`. Never animate a configured link or a socket's lifetime totals as if new traffic was measured. First observation is a baseline; missing/stale counters are unavailable. Sampling can miss short connections and does not cover UDP, Unix sockets or indirect/NAT paths. Do not label idle links unused or broken.
- Collection is separate from the per-browser canvas animation preference. Reduced motion and hidden tabs suppress movement. Disabling server collection stops SSH sampling; retained minute history is pruned independently. Live-only retention creates no history rows. Keep server collection bounded/coalesced, environments isolated at the API, and raw socket endpoints/payloads on the host. See `docs/network-flow-observability.md`.

- Host UI/automatic updates back up the actual application DATABASE_URL using the bundled database container’s matching PostgreSQL client when available (URL via stdin, never logged). External-only installations fall back to the app client. Backup or catalog verification failure must stop before replacement and report backup_failed; never skip the backup to bypass a client/server mismatch.

## Host package maintenance

- `servers.package_updates` is a cached, bounded report and active-operation identity. The servers list never runs SSH. `CheckServerPackagesJob` inspects configured Debian/Ubuntu APT caches every six hours (hourly sweep); only an explicit check refreshes repository indexes.
- `POST /servers/:server_id/packages` authorizes server update permission. Installing requires a typed server name, disruption acknowledgement and a completed reviewed operation no older than one hour. The host independently rechecks the package-plan digest, pins reviewed candidate versions, and uses `--only-upgrade --no-remove`. Never run an arbitrary package command from request text, automatically retry an install, remove packages, or reboot.
- Maintenance runs under a unique transient systemd unit on the root SSH host, independently of Rails. The host serializes operations with flock and retains bounded JSON progress under `/var/lib/raildock/maintenance/<operation_id>/`. A control-plane/SSH outage does not mean apt stopped; leave unknown operations blocked and reconcile rather than launching another install. Package services may restart, so show disruption and host-snapshot guidance before confirmation. No package rollback is promised.
- OS release upgrades use a guided provider-console flow with snapshot, off-host-backup and recovery-console acknowledgements. Ubuntu's supported upgrader detects the eligible next release. Never silently rewrite distribution repositories, force a development release, or run an unattended OS release upgrade. A container rollback cannot undo an OS upgrade.
- Project teardown preflights native datastore links before mutating anything. `ProjectResourceTeardown` refuses links to apps outside the project, unlinks only owned apps, removes apps before datastores, and accepts exact missing-resource errors on retry. Snapshot requirements and typed confirmation still apply. A partial host teardown retains RailDock records for retry; do not claim that retained records mean host resources were untouched.

## Native Dokku controls and rollback images

- `ManagedAppJson` is the only bridge from RailDock config to Dokku's app.json-supported lifecycle settings (cron, startup healthchecks, predeploy/postdeploy). It installs a versioned Dokku plugin that merges an app-specific overlay immediately before Dokku reads its own extracted app.json; Rails never executes those scripts. An explicit empty cron list, blank script phase or disabled check clears the value instead of leaving a stale one. The overlay is only written when RailDock owns that setting, so repository-defined scripts and process checks are preserved when untouched. The bridge requires a tested Dokku 0.38.x host.
- `DokkuCapabilities` discovers enabled namespaces from `dokku help` rather than assuming optional plugins. Native UI operations are a closed, named allowlist (`cron_*`, `registry_*`, `logs_rotation`); never accept a shell command from request text. Registry passwords go through stdin, and raw registry failures are not echoed because they may contain credentials.
- A rollback uses a retained image by default and verifies its exact image ID first; `mode=rebuild` explicitly rebuilds the recorded commit and may produce a different image. Database data, environment values and release scripts are not restored by an image rollback. Images are retained 1–10 per service (`config.rollbackRetention`, default 3), and rollback is unavailable when the image cannot be verified.
- **Never retain a rollback image with a plain `docker image tag`.** Dokku's pre-deploy cleanup runs `docker image prune --all` filtered by `com.dokku.app-name`, so the inherited label makes the history tag disappear on the next deploy. `DeploymentArtifact#capture` commits a metadata-only copy under the `raildock-history` app label, which survives cleanup while preserving the original layers and runtime configuration. The next deploy's image still receives the real app label.
- `scripts/start-real-dokku.sh` starts a dedicated Lima Ubuntu VM and installs real Dokku; `scripts/connect-real-dokku.sh` registers it for the local organization without moving simulator apps. Use `backend/db/seeds/real_dokku_smoke.rb` for an end-to-end deploy through `DeploymentJob`; it is development-only and refuses a host that is not the local VM.

## Service file browser

- `AppFileBrowser` reads and writes inside the running `<app>.<process>.1` container through fixed `docker exec` commands over `HostEngine`'s root SSH session. Paths are passed as positional arguments, never interpolated into a shell script. Do not replace this with a request-provided command or a host-path browser.
- Listing and downloads require service read permission; uploads require update permission and `ServiceOperationLock`. Reads cap directory entries, previews and downloads; uploads cap at 10 MiB and require explicit overwrite. The API rejects non-app services and unknown process types.
- The Files tab writes to the container's writable layer. That layer is replaced on the next deploy, so persistent files belong in a Storage mount. The UI must keep saying so. Deletes, renames and directory creation are intentionally not exposed yet.
- The viewer highlights common source/config formats client-side with line numbers, search, wrap and copy controls. It never executes file content; keep highlighting a presentation concern and do not turn it into a preview server or evaluator.

## Traefik workspace

- The server **Proxy** tab is read-only by default: it combines Docker container inventory with RailDock's intended routes, certificate records and recent `Proxy routing problem detected` activity. Managed mode shows safe start/stop/restart controls; external mode never starts, stops or reconfigures someone else's Traefik.
- `TraefikOverview` must only expose allowlisted `traefik:report` fields. The JSON report includes DNS-provider credentials; never pass the raw report or password fields to the browser. `TraefikLogs` redacts output and bounds both line count and payload size.
- Managed route and certificate inventory is limited to services whose effective proxy type is `traefik`; a service configured for nginx/caddy must not appear as a Traefik route. External mode owns Traefik labels for every app it routes.
- Stop and restart are destructive to every app behind the proxy and require the exact server name. `start` is non-destructive. A failed restart reports `partial: true` rather than claiming recovery.
- `CheckSslStatusJob` refreshes pending certificates every two minutes and active certificates every six hours via `recurring.yml`. Keep that schedule: domain expiry/status is also the certificate inventory shown in the Proxy tab.
