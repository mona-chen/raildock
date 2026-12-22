// RailDock: Railway UX + Dokku Engine
// Types organized around "Projects" and "Services" (Railway pattern)
// Services = Dokku apps + Datastores (unified concept)

// ───────────────────────────────────────────────
// Project (top-level container like Railway)
// ───────────────────────────────────────────────

export interface Project {
  id: string
  name: string
  description: string
  /** Display label for the project's primary (default) environment. */
  environment: string
  deletionStatus?: 'queued' | 'running' | 'failed' | null
  deletionErrorCode?: string | null
  deletionError?: string | null
  /** Server-side verdict; false once a stalled deletion stops blocking the project. */
  deletionPending?: boolean | null
  serviceIds: string[]       // references to services in this project
  serviceCounts: { total: number; app: number; database: number; cache: number }
  sharedVars: SharedVar[]    // project-level env vars (Railway shared variables)
  serverId?: string
  hasDeployments?: boolean
  environments?: Environment[]
  createdAt: string
}

// ───────────────────────────────────────────────
// Agent access (API tokens)
// ───────────────────────────────────────────────

export type ApiTokenScope = 'read' | 'deploy' | 'config:write' | 'destructive'

export interface ApiToken {
  id: string
  name: string
  /** Public identifier after the `rd_` prefix; the secret itself is never returned again. */
  prefix: string
  scopes: ApiTokenScope[]
  projectId?: string | null
  environmentId?: string | null
  expiresAt?: string | null
  lastUsedAt?: string | null
  revokedAt?: string | null
  createdAt: string
}

export interface CreatedApiToken {
  token: ApiToken
  secret: string
}

// ───────────────────────────────────────────────
// Environment (a switchable grouping of a project's services)
// Every project starts with a default `production` environment.
// ───────────────────────────────────────────────

export interface Environment {
  id: string
  name: string
  slug: string
  description?: string | null
  isDefault: boolean
  serviceCount?: number
  serviceIds?: string[]
}

// What a duplication actually staged. Counts rather than ids, because the UI
// shows a summary ("5 services, 12 variables, 1 new volume") and the warnings
// need to be readable on their own.
export interface EnvironmentDuplicateSummary {
  services: number
  variables: number
  volumes: number
  bindMounts: number
  schedules: number
  links: number
  processTypes: number
  temporaryDomains: number
  domainsSkipped: number
  warnings: string[]
}

// One service in a sync review. `changes` holds human-readable field labels —
// never values, because environment variable values are secrets.
export interface EnvironmentSyncChange {
  name: string
  serviceId: string
  changes: string[]
}

export interface EnvironmentSyncPlan {
  sourceEnvironmentId: string
  sourceEnvironmentName: string
  targetEnvironmentId: string
  targetEnvironmentName: string
  added: EnvironmentSyncChange[]
  edited: EnvironmentSyncChange[]
  removed: EnvironmentSyncChange[]
  summary: {
    added: number
    edited: number
    removed: number
    inSync: boolean
  }
}

export interface EnvironmentSyncResult {
  plan: EnvironmentSyncPlan
  applied: {
    added: { id: string; name: string }[]
    updated: { id: string; name: string }[]
    removed: { id: string; name: string }[]
  }
  message: string
}

export interface SharedVar {
  key: string
  value: string
}

// ───────────────────────────────────────────────
// Service (unified: app or datastore)
// Every service appears as a card on the canvas
// ───────────────────────────────────────────────

export type ServiceType = 'app' | 'database' | 'cache' | 'queue' | 'search' | 'service'

export interface Service {
  id: string
  name: string
  type: ServiceType
  subtype: string           // 'web' | 'worker' | 'postgres' | 'redis' | 'mysql' | 'mongo'
  projectId: string
  /** The environment this service belongs to (every service has exactly one). */
  environmentId?: string
  status: 'running' | 'stopped' | 'deploying' | 'error' | 'building'
  // For apps
  builder?: 'herokuish' | 'pack' | 'dockerfile' | 'nixpacks' | 'railpack' | 'lambda' | 'null'
  framework?: string
  processTypes?: ProcessType[]
  gitRepo?: string
  dockerImage?: string
  branch?: string
  lastDeployed?: string
  // For datastores
  version?: string
  exposed?: boolean
  port?: number
  // Common
  linkedServiceIds: string[] // which services this one is linked to (for canvas connections)
  envVars: EnvVar[]
  domains: Domain[]
  detectedPort?: number
  internalHostname?: string
  storageMounts: StorageMount[]
  logs: LogEntry[]
  backups: Backup[]
  // Plugin configs (baked-in, not exposed as "plugins")
  proxy: ProxySettings
  dockerOptions: DockerOption[]
  resourceLimits: ResourceSetting[]
  resourceReservations: ResourceSetting[]
  checks: ChecksSettings
  letsencrypt: LetsEncryptSettings
  git: GitSettings
  traefik: TraefikSettings
  restartPolicy: 'never' | 'on-failure' | 'always' | 'unless-stopped'
  restartMaxRetries: number
  locked: boolean
  autoDeploy: boolean
  webhookUrl?: string
  webhookToken?: string
  rootDirectory?: string
  startCommand?: string
  staticSite?: StaticSiteSettings
  maintenanceMode: boolean
  dataView?: boolean
  managedBy?: 'ui' | 'manifest' | 'hybrid'
  configOverrides?: Record<string, any>
  config?: Record<string, any>
  canvas_x?: number | null
  canvas_y?: number | null
  externalNetworks: string[]
}

// Static/SPA frontends that build to a folder of files. A non-blank
// publishDirectory marks the service as a static build; RailDock then builds
// with a static-capable builder and serves the bundle instead of running the
// app's start script. plainStatic marks a site with no build step at all
// (bare index.html), served by the builder's Staticfile provider.
export interface StaticSiteSettings {
  publishDirectory?: string
  spaFallback?: boolean
  nodeVersion?: string
  plainStatic?: boolean
}

export interface ProcessType {
  name: string
  quantity: number
  running: number
  command: string
}

export interface EnvVar {
  key: string
  value: string
  isDokkuInternal?: boolean
  source?: string   // which service this var references (for Railway-style ${{Service.VAR}})
}

export interface Domain {
  id?: string
  hostname: string
  port: number
  targetPort?: number
  // The port the domain actually routes to: `targetPort` when set explicitly,
  // otherwise the service's effective (detected) port. Resolved by the API so
  // the UI never has to guess.
  resolvedTargetPort?: number
  ssl: boolean
  letsencrypt: boolean
  temporary?: boolean
  wildcard?: boolean
  sslStatus: 'none' | 'pending' | 'active' | 'failed'
  sslStatusMessage?: string
  sslExpiresAt?: string
  challengeType: 'http' | 'dns'
}

export type StorageMountKind = 'volume' | 'bind' | 'tmpfs'

export interface StorageMount {
  id: string
  hostPath: string
  containerPath: string
  kind: StorageMountKind
}

export interface StorageMountEntry {
  type: 'file' | 'directory' | 'other'
  name: string
  size: number
}

export interface AppFileEntry {
  type: 'file' | 'directory' | 'other'
  name: string
  size: number
}

export interface AppFileList {
  path: string
  entries: AppFileEntry[]
  truncated: boolean
  processType: string
  processTypes: string[]
}

export interface AppFileContent {
  path: string
  name: string
  size: number
  binary: boolean
  tooLarge: boolean
  content: string | null
}

export interface LogEntry {
  timestamp: string
  processType: string
  message: string
}

export interface Backup {
  id: string
  createdAt: string
  size: number
  status: 'completed' | 'failed' | 'pending' | 'running'
  filePath?: string
  metadata?: Record<string, string>
  backupKind?: 'database' | 'volume' | 'pitr_base' | 'wal'
  encrypted?: boolean
  backupDestinationId?: string
}

export interface BackupDestination {
  id: string
  name: string
  provider: 's3' | 'r2' | 'b2' | 'wasabi' | 'spaces' | 'hetzner' | 'minio' | 'gcs'
  endpoint?: string
  region: string
  bucket: string
  pathPrefix?: string
  status: 'pending' | 'verified' | 'failed'
  configured: boolean
  lastVerifiedAt?: string
  lastError?: string
  recoveryKey?: string
}

export interface BackupSchedule {
  id: string
  frequency: 'daily' | 'weekly' | 'monthly'
  retentionCount: number
  backupKind: 'database' | 'volume'
  enabled: boolean
  storageMountId?: string
  storageMount?: StorageMount
  /** Off-site destinations this schedule writes to; empty means host only. */
  destinationIds: string[]
  lastRunAt?: string
  nextRunAt?: string
}

export interface PostgresPitrConfig {
  id: string
  enabled: boolean
  status: 'pending' | 'active' | 'error' | 'paused'
  retentionDays: number
  backupDestinationId: string
  lastBaseBackupAt?: string
  lastWalArchivedAt?: string
  lastError?: string
}

export interface RestoreDrill {
  targetTime?: string
  id: string
  backupId: string
  status: 'pending' | 'running' | 'succeeded' | 'failed'
  checksumVerified: boolean
  log?: string
  completedAt?: string
}

/** A point-in-time recovery into a new service; the source is never written. */
export interface PitrRestore {
  id: string
  sourceServiceId: string | null
  restoredServiceId: string | null
  restoredServiceName?: string | null
  serviceName: string
  targetTime: string
  status: 'pending' | 'running' | 'succeeded' | 'failed'
  log?: string | null
  tableCount?: number | null
  createdAt?: string
  completedAt?: string | null
}

export interface RecoveryOverview {
  destinations: BackupDestination[]
  pitr?: PostgresPitrConfig | null
  drills: RestoreDrill[]
  pitrRestores: PitrRestore[]
  /**
   * Which destinations a new backup starts from. `serviceDestinationIds` is
   * `null` until the service picks its own list, in which case the organization
   * default applies; `[]` is a deliberate "local only" choice.
   */
  backupPreferences: {
    organizationDestinationIds: string[]
    serviceDestinationIds: string[] | null
    defaultDestinationIds: string[]
  }
}

// ───────────────────────────────────────────────
// Baked-in Plugin Settings (always available)
// ───────────────────────────────────────────────

export interface TraefikSettings {
  labels: Record<string, string>
  properties: Record<string, string>
}

export interface ProxySettings {
  enabled: boolean
  proxyType: 'nginx' | 'caddy' | 'haproxy' | 'traefik' | 'openresty'
  portMappings: PortMapping[]
}

export interface PortMapping {
  scheme: 'http' | 'https' | 'grpc'
  hostPort: number
  containerPort: number
}

export interface DockerOption {
  phase: 'build' | 'deploy' | 'run'
  option: string
}

export interface ResourceSetting {
  processType: string
  cpu?: string
  memory?: string
  memorySwap?: string
  nvidiaGpu?: number
}

export interface ChecksSettings {
  enabled: boolean
  mode?: 'enabled' | 'skipped' | 'disabled'
  wait: number
  timeout: number
  attempts?: number
  waitToRetire?: number
  skipList: string[]
}

export interface LetsEncryptSettings {
  enabled: boolean
  email: string
  staging: boolean
  autoRenew: boolean
  lastIssued?: string
  expiryDate?: string
}

export interface GitSettings {
  deployBranch: string
  keepGitDir: boolean
  revEnvVar: boolean
}

// ───────────────────────────────────────────────
// Templates (Stack Marketplace)
// ───────────────────────────────────────────────

export interface Template {
  id: string
  name: string
  category: string
  description: string
  services: TemplateService[]
  raw?: string
  logo?: string
}

export interface TemplateService {
  name: string
  subtype: string
  type: ServiceType
  category: string
}

// ───────────────────────────────────────────────
// Modules (Heroku add-ons style)
// ───────────────────────────────────────────────

export interface Module {
  id: string
  slug: string
  name: string
  description: string
  icon: string
  category: 'database' | 'cache' | 'queue' | 'search' | 'service' | 'tool'
  status: 'built_in' | 'enabled' | 'disabled'
  version?: string
  sourceType?: string
  sourceUrl?: string
  sourceRef?: string
  configSchema?: Record<string, ConfigSchemaField>
  serviceSubtypes: ServiceSubtype[]
  builders: Builder[]
  pluginSettings?: PluginSetting[]
}

export interface ConfigSchemaField {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'select'
  label: string
  description?: string
  required?: boolean
  options?: (string | number)[]
  min?: number
  max?: number
  default?: string | number | boolean
}

export interface PluginSetting {
  id: string
  key: string
  value: string
}

export interface ServiceSubtype {
  id: string
  subtype: string
  name: string
  description: string
  serviceType: ServiceType
  defaultVersion: string
  icon: string
  color: string
  capabilities: string[]
  envVarPrefix?: string
  urlVar?: string
  sslmode?: string
  configSchema?: Record<string, unknown>
}

export interface Builder {
  id: string
  slug: string
  name: string
  description: string
  dokkuBuilder: string
  sourceTypes: string[]
  priority: number
  languageTags: string[]
  icon: string
  color: string
  configSchema?: Record<string, unknown>
  status: 'built_in' | 'enabled' | 'disabled'
}

// ───────────────────────────────────────────────
// Server / Host
// ───────────────────────────────────────────────

export interface Server {
  packageUpdates?: import('@/lib/serverPackages').PackageUpdates
  resourceSummary?: { cpuCores?: number; memoryUsed?: number; memoryTotal?: number; memoryAvailable?: number; diskUsed?: number; diskTotal?: number; diskAvailable?: number; uptimeSeconds?: number; available: boolean; cpu?: number | null; memory?: number | null; disk?: number | null; sampledAt?: string; collectionEnabled?: boolean }
  id: string
  name: string
  host: string
  sshUser?: string          // SSH user (defaults to 'dokku')
  sshPort?: number          // SSH port (defaults to 22)
  status: 'connected' | 'disconnected' | 'error'
  statusCheckedAt?: string | null  // last ServerHealthCheckJob probe
  statusError?: string | null
  dokkuVersion: string
  dockerVersion: string
  os: string
  uptime: string
  diskUsage: { used: number; total: number }
  memoryUsage: { used: number; total: number }
  projectIds: string[]
  defaultProxy: string
  proxyMode: 'managed' | 'external'
  externalProxyNetwork?: string
  externalProxyHttpEntrypoint: string
  externalProxyHttpsEntrypoint: string
  externalProxyCertResolver?: string
  externalProxyWildcardCertResolver?: string
  externalProxyRedirectMiddleware?: string
  externalProxyDefaultLabels: Record<string, string>
  baseDomain?: string
  autoDomains?: boolean
  publicIp?: string
}

/** One read-only check ProvisionServerJob runs before bootstrap.sh. */
export interface ServerPreflightCheck {
  key: string
  label: string
  status: 'pass' | 'warn' | 'fail'
  detail: string
}

export interface TraefikContainer {
  id: string
  name?: string | null
  image: string
  status: string
  state: string
  running: boolean
  ports: string
  networks: string
}

export interface TraefikRoute {
  id: string
  serviceId: string
  serviceName: string
  projectId: string
  projectName?: string | null
  hostname: string
  rule: string
  targetPort: number
  backend?: string | null
  container: string
  running?: boolean | null
  proxyEnabled: boolean
  temporary: boolean
  wildcard: boolean
  ssl?: boolean | null
  sslStatus: string
  sslExpiresAt?: string | null
  sslStatusMessage?: string | null
  state: 'active' | 'proxy_disabled' | 'container_stopped' | 'certificate_pending' | 'certificate_failed' | 'unknown'
}

export interface TraefikCertificate {
  id: number
  hostname: string
  serviceId: string
  serviceName: string
  projectName?: string | null
  status: string
  expiresAt?: string | null
  statusMessage?: string | null
  challengeType: string
  wildcard: boolean
  temporary: boolean
}

export interface TraefikWarning {
  id: number
  projectName?: string | null
  serviceName?: string | null
  message: string
  createdAt?: string | null
}

export interface TraefikOverview {
  mode: 'managed' | 'external'
  managed: boolean
  network?: string | null
  entrypoints: { http?: string | null; https?: string | null }
  certResolver?: string | null
  wildcardCertResolver?: string | null
  redirectMiddleware?: string | null
  defaultLabels: Record<string, string>
  containers: TraefikContainer[]
  settings: Record<string, string | boolean | null | undefined>
  routes: TraefikRoute[]
  certificates: TraefikCertificate[]
  proxyTypes?: Record<string, number>
  warnings: TraefikWarning[]
  summary: {
    routes: number
    activeRoutes: number
    routesNeedingAttention: number
    certificates: number
    activeCertificates: number
    certificatesNeedingAttention: number
    proxyContainers: number
    runningProxyContainers: number
  }
  inventoryError?: string | null
  checkedAt: string
}

export interface DockerContainer {
  id: string
  name: string
  image: string
  status: string
  running: boolean
  created: string
  command?: string
  ports: Array<{ containerPort: string; hostPort?: string; hostIp?: string }>
  env: Record<string, string>
  mounts: Array<{ source: string; destination: string; type: string; mode?: string }>
  labels: Record<string, string>
  serviceType: 'app' | 'database'
  subtype?: string
}

// A datastore that exists on a host but has no Service record in RailDock:
// invisible to the dashboard, and therefore to scheduled backups.
export interface UnmanagedDatastore {
  name: string
  subtype: string
  serviceType: string
  status: string
  linkedApps: string[]
}

export interface UnmanagedDatastoreScan {
  resources: UnmanagedDatastore[]
  errors: string[]
}

// ───────────────────────────────────────────────
// Git Sources
// ───────────────────────────────────────────────

export interface GitSource {
  id: string
  provider: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
  connected: boolean
  username?: string
  repos: GitRepo[]
  authMethod?: 'oauth_app' | 'oauth2' | 'ssh_deploy_key' | 'token'
  accountType?: 'personal' | 'organization'
  installationId?: string
  organizationId?: string
}

export interface GitRepo {
  id: string
  fullName: string
  defaultBranch: string
  private: boolean
  cloneUrl?: string
  sshUrl?: string
  htmlUrl?: string
  serviceName?: string  // which service this deploys to
}

export interface ManifestRemoval {
  serviceName: string
  serviceType: string
  subtype: string
  managedBy?: string
  /** True when the service is a datastore (postgres, redis, ...). */
  datastore: boolean
  /** True when destroying it destroys data (datastore or mounted volumes). */
  dataBearing: boolean
  storageMounts: string[]
  domains: string[]
  completedBackups: number
}

export interface ManifestRemovalPreview {
  removals: ManifestRemoval[]
  removalToken?: string
  requiresRemovalConfirmation: boolean
}

export interface DataSafetyFinding {
  severity: 'critical' | 'warning' | 'info'
  code: string
  message: string
  subject: Record<string, unknown>
  remediation: string
}

export interface DataSafetyReport {
  generatedAt: string
  scope: string
  summary: { critical: number; warning: number; info: number }
  findings: DataSafetyFinding[]
}

export interface RepositoryImportService {
  name: string
  category: string
  subtype: string
  builder?: string
  rootDirectory?: string
  /** Publish directory when the discovery decided this is a static site. */
  publishDirectory?: string
  /** No-build static site (bare index.html), served by the Staticfile provider. */
  plainStatic?: boolean
  /** Variable names documented in the repo's example .env files. */
  envKeys?: string[]
  scripts?: { build?: string; predeploy?: string; postdeploy?: string }
  checks?: { enabled?: boolean; path?: string }
}

export interface RepositoryImportPreview {
  repository: string
  branch: string
  commitSha: string
  services: RepositoryImportService[]
  links: { from: string; to: string }[]
  warnings: string[]
  conflicts: string[]
  evidence: { path: string; format: string; decision: string; confidence: string }[]
  snapshotToken: string
  /** Existing services this repository's manifest does not declare. */
  removals?: ManifestRemoval[]
  removalsRequireConfirmation?: boolean
  removalToken?: string
}

export interface GitHubAppConfig {
  enabled: boolean
  appSlug?: string
  clientId?: string
}

export interface SystemSetting {
  key: string
  value?: string
}

export interface AppUpdateInfo {
  checkError?: string | null
  operationStatus?: string | null
  operationVersion?: string | null
  currentVersion: string
  checkedAt: string | null
  updateAvailable: boolean
  latestVersion: string | null
  releaseUrl: string | null
  publishedAt: string | null
  prerelease: boolean
  canApply: boolean
  applyStrategy: 'install_sh' | 'docker_compose' | 'ssh_to_local' | 'manual'
  autoUpdateEnabled: boolean
}

// ───────────────────────────────────────────────
// Deployment — covers deploys, restarts, and env syncs
// ───────────────────────────────────────────────

export interface Deployment {
  artifactImageRef?: string | null
  artifactImageId?: string | null
  configRevision?: string | null
  nativeBuildId?: string | null
  id: string
  status: 'pending' | 'building' | 'deploying' | 'succeeded' | 'failed' | 'cancelled'
  kind?: 'deploy' | 'restart' | 'rebuild' | 'env_sync'
  branch?: string | null
  commitSha?: string | null
  commitMessage?: string | null
  triggeredBy?: 'manual' | 'webhook' | string
  startedAt?: string | null
  completedAt?: string | null
  createdAt: string
  deployLog?: string | null
  buildLog?: string | null
  eventSequence?: number
}

export interface DeploymentDetail extends Deployment {
  deployLog: string
  buildLog: string
}

// ───────────────────────────────────────────────
// Organization
// ───────────────────────────────────────────────

export interface Organization {
  id: string
  name: string
  slug: string
  avatarUrl?: string
  ownerId: string
  memberCount?: number
  createdAt?: string
  role?: 'owner' | 'admin' | 'member'
}

export interface OrganizationMembership {
  id: string
  userId: string
  role: 'owner' | 'admin' | 'member'
  user: { id: number; name: string; email: string }
  createdAt: string
  isYou: boolean
  allProjects?: boolean
  projectAccess?: 'all' | 'selected'
  projectIds?: string[]
}

export interface OrganizationInvitation {
  id: string
  email: string
  role: 'owner' | 'admin' | 'member'
  token: string
  expiresAt: string
  acceptedAt: string | null
  createdAt: string
  invitedBy?: { id: number; name: string; email: string }
  allProjects?: boolean
  projectAccess?: 'all' | 'selected'
  projectIds?: string[]
}

export interface InvitationDetails {
  email: string
  role: 'admin' | 'member'
  organization: { id: string; name: string; slug: string }
  invitedBy: { name: string; email: string }
  expiresAt: string
  existingUser: boolean
  allProjects?: boolean
  projectIds?: string[]
  projects?: { id: string; name: string }[]
}

// ───────────────────────────────────────────────
// Activity / Events
// ───────────────────────────────────────────────
export interface ActivityEvent {
  id: string
  projectId: string
  serviceName: string
  action: 'deployed' | 'stopped' | 'started' | 'restarted' | 'scaled' | 'linked' | 'unlinked' | 'created' | 'destroyed' | 'rebuilt' | 'updated' | 'warning'
  message: string
  timestamp: string
}

// ───────────────────────────────────────────────
// Database viewer (Railway-style Data tab)
// ───────────────────────────────────────────────

export interface DataColumn {
  name: string
  type: string
}

export interface DataTableInfo {
  name: string
  schema: string
}

export interface DataTablesResponse {
  success: boolean
  type?: string
  tables?: DataTableInfo[]
  error?: string
}

export interface DataRowsResponse {
  success: boolean
  table?: string
  columns?: DataColumn[]
  rows?: Record<string, unknown>[]
  limit?: number
  offset?: number
  has_more?: boolean
  error?: string
}
