/**
 * RailDock API Client
 *
 * Typed REST API client for the Rails backend.
 * All endpoints return Promises and are fully typed.
 */

import type {
  PitrRestore,
  Project,
  Environment,
  EnvironmentDuplicateSummary,
  EnvironmentSyncPlan,
  EnvironmentSyncResult,
  Service,
  Server,
  ServerPreflightCheck,
  GitSource,
  GitRepo,
  GitHubAppConfig,
  SystemSetting,
  Module,
  ActivityEvent,
  Template,
  Organization,
  OrganizationMembership,
  OrganizationInvitation,
  InvitationDetails,
  Domain,
  AppUpdateInfo,
  Deployment as ApiDeployment,
  DeploymentDetail as ApiDeploymentDetail,
  RecoveryOverview,
  BackupDestination,
  BackupSchedule,
  PostgresPitrConfig,
  RestoreDrill,
  Backup,
  RepositoryImportPreview,
  ManifestRemoval,
  ManifestRemovalPreview,
  DataSafetyReport,
  DockerContainer,
  UnmanagedDatastoreScan,
  StorageMountKind,
  StorageMountEntry,
  AppFileList,
  AppFileContent,
  DataTablesResponse,
  DataRowsResponse,
  ApiToken,
  ApiTokenScope,
  CreatedApiToken,
  TraefikOverview,
} from '@/types'

import { useAuthStore } from '@/stores/useAuthStore'
import {
  camelizeKeys,
  wrapBody,
  normalizeService,
  normalizeProject,
  normalizeEnvironment,
  normalizeApiToken,
  normalizeServer,
  normalizeActivityEvent,
  normalizeGitSource,
  normalizeBackupDestination,
  normalizeRecoveryOverview,
  normalizePitrRestore,
  normalizeBackup,
  normalizeBackupSchedule,
  normalizeOrganizationMembership,
  normalizeOrganizationInvitation,
  normalizeInvitationDetails,
} from './apiTransforms'
import {
  normalizeEnvironmentSyncPlan,
  normalizeEnvironmentSyncResult,
} from './environmentTransforms'

// ── Config ───────────────────────────────────

const API_BASE = import.meta.env.VITE_API_BASE_URL || ''

// Request timeout in milliseconds
const REQUEST_TIMEOUT = 30000

// ── Abort Controller Helper ──────────────────────────────────────────────

function createAbortableFetch(url: string, options?: RequestInit): { controller: AbortController; fetchPromise: Promise<Response> } {
  const controller = new AbortController()
  const signal = controller.signal
  const fetchPromise = fetch(url, { ...options, signal })
  return { controller, fetchPromise }
}

// ── Fetch Wrapper ────────────────────────────

function getAuthHeaders(): Record<string, string> {
  const state = useAuthStore.getState()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (state.token) {
    headers['Authorization'] = `Bearer ${state.token}`
  }
  if (state.currentOrganizationId) {
    headers['X-Organization-ID'] = state.currentOrganizationId
  }
  return headers
}

/** Backup schedule payload in the snake_case the Rails controller permits. */
function scheduleBody(data: {
  frequency?: string
  retentionCount?: number
  enabled?: boolean
  destinationIds?: string[]
  storageMountId?: string
  backupKind?: 'database' | 'volume'
}) {
  const body: Record<string, unknown> = {}
  if (data.frequency !== undefined) body.frequency = data.frequency
  if (data.retentionCount !== undefined) body.retention_count = data.retentionCount
  if (data.enabled !== undefined) body.enabled = data.enabled
  if (data.destinationIds !== undefined) body.destination_ids = data.destinationIds
  if (data.storageMountId !== undefined) body.storage_mount_id = data.storageMountId
  if (data.backupKind !== undefined) body.backup_kind = data.backupKind
  return body
}

export async function fetchJson<T>(path: string, options?: RequestInit): Promise<T> {
  const { controller, fetchPromise } = createAbortableFetch(`${API_BASE}${path}`, {
    headers: getAuthHeaders(),
    ...options,
  })


  // Apply request timeout
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)

  try {
    const res = await fetchPromise
    clearTimeout(timeoutId)

    if (!res.ok) {
      if (res.status === 401) {
        useAuthStore.getState().logout()
      }
      const err = await res.json().catch(() => ({}))
      const error = new Error((err?.error as string) || `HTTP ${res.status}`) as Error & { code?: string; actionable?: boolean }
      if (err?.code) error.code = err.code
      if (err?.actionable != null) error.actionable = err.actionable
      throw error
    }
    // 204 No Content — nothing to parse
    if (res.status === 204) {
      return undefined as T
    }
    const data = await res.json()
    return camelizeKeys(data) as T
  } catch (error) {
    clearTimeout(timeoutId)
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('Request timed out')
    }
    throw error
  }
}

// ── Projects API ─────────────────────────────

export const projectsApi = {
  list: async (): Promise<Project[]> => {
    const data = await fetchJson<unknown[]>('/api/projects')
    return data.map(normalizeProject)
  },

  get: async (id: string): Promise<Project> => {
    const data = await fetchJson<unknown>(`/api/projects/${id}`)
    return normalizeProject(data)
  },

  create: async (data: { name: string; description: string; environment?: string; serverId?: string }): Promise<Project> => {
    const res = await fetchJson<unknown>('/api/projects', { method: 'POST', body: wrapBody('project', data) })
    return normalizeProject(res)
  },

  update: async (id: string, data: Partial<Project>): Promise<Project> => {
    const res = await fetchJson<unknown>(`/api/projects/${id}`, { method: 'PATCH', body: wrapBody('project', data) })
    return normalizeProject(res)
  },

  // Deleting a project destroys every app, database, and volume it owns.
  // The backend requires the project name and a verified pre-delete snapshot.
  destroy: async (id: string, confirmation: string, options: { forceDestroyData?: boolean } = {}): Promise<void> => {
    const params = new URLSearchParams({ confirmation })
    if (options.forceDestroyData) params.set('force_destroy_data', 'true')
    await fetchJson(`/api/projects/${id}?${params.toString()}`, { method: 'DELETE' })
  },

  updateSharedVars: async (id: string, vars: { key: string; value: string }[]): Promise<void> => {
    await fetchJson(`/api/projects/${id}/shared_vars`, { method: 'PATCH', body: wrapBody('project', { vars }) })
  },

  deployAll: async (id: string, environmentId?: string): Promise<{ queued: number; services: string[] }> => {
    return fetchJson(`/api/projects/${id}/deploy_all`, { method: 'POST', body: JSON.stringify({ environment_id: environmentId }) })
  },

  cancelDeployments: async (id: string, environmentId?: string): Promise<{ cancelled: number }> => {
    return fetchJson(`/api/projects/${id}/cancel_deployments`, { method: 'POST', body: JSON.stringify({ environment_id: environmentId }) })
  },

  restartAll: async (id: string, environmentId?: string): Promise<{ queued: number; services: string[] }> => {
    return fetchJson(`/api/projects/${id}/restart_all`, { method: 'POST', body: JSON.stringify({ environment_id: environmentId }) })
  },

  stopAll: async (id: string, environmentId?: string): Promise<{ success: string[]; failed: { name: string; error: string }[] }> => {
    return fetchJson(`/api/projects/${id}/stop_all`, { method: 'POST', body: JSON.stringify({ environment_id: environmentId }) })
  },
}

// ── API tokens ────────────────────────────────
// A token is a delegated user for one organization. The secret is returned
// once, at creation; the list only ever carries the public prefix.

export interface CreateApiTokenInput {
  name: string
  scopes: ApiTokenScope[]
  projectId?: string | null
  environmentId?: string | null
  expiresAt?: string | null
}

export const apiTokensApi = {
  list: async (): Promise<ApiToken[]> => {
    const data = await fetchJson<{ tokens: unknown[] }>('/api/api-tokens')
    return (data.tokens ?? []).map(normalizeApiToken)
  },

  create: async (input: CreateApiTokenInput): Promise<CreatedApiToken> => {
    const data = await fetchJson<{ token: unknown; secret: string }>('/api/api-tokens', {
      method: 'POST',
      body: wrapBody('token', {
        name: input.name,
        scopes: input.scopes,
        project_id: input.projectId ?? null,
        environment_id: input.environmentId ?? null,
        expires_at: input.expiresAt ?? null,
      }),
    })
    return { token: normalizeApiToken(data.token), secret: data.secret }
  },

  revoke: async (id: string): Promise<ApiToken> => {
    const data = await fetchJson<{ token: unknown }>(`/api/api-tokens/${id}`, { method: 'DELETE' })
    return normalizeApiToken(data.token)
  },
}

// ── Environments API ──────────────────────────
// A project always has a default (`production`) environment that cannot be
// deleted; extra environments are created, renamed and deleted explicitly.

export const environmentsApi = {
  list: async (projectId: string): Promise<Environment[]> => {
    const data = await fetchJson<unknown[]>(`/api/projects/${projectId}/environments`)
    return data.map(normalizeEnvironment)
  },

  create: async (projectId: string, data: { name: string; description?: string }): Promise<Environment> => {
    const res = await fetchJson<unknown>(`/api/projects/${projectId}/environments`, {
      method: 'POST',
      body: wrapBody('environment', data),
    })
    return normalizeEnvironment(res)
  },

  update: async (
    projectId: string,
    id: string,
    data: { name?: string; description?: string | null },
  ): Promise<Environment> => {
    const res = await fetchJson<unknown>(`/api/projects/${projectId}/environments/${id}`, {
      method: 'PATCH',
      body: wrapBody('environment', data),
    })
    return normalizeEnvironment(res)
  },

  destroy: async (projectId: string, id: string): Promise<void> => {
    await fetchJson(`/api/projects/${projectId}/environments/${id}`, { method: 'DELETE' })
  },

  // Copies every service and its configuration into a new environment. The
  // copies are staged (stopped, not deployed) so a duplicate is always
  // reviewable before it can reach anyone.
  duplicate: async (
    projectId: string,
    id: string,
    data: { name: string; description?: string },
  ): Promise<{ environment: Environment; summary: EnvironmentDuplicateSummary }> => {
    const res = (await fetchJson<unknown>(`/api/projects/${projectId}/environments/${id}/duplicate`, {
      method: 'POST',
      body: wrapBody('environment', data),
    })) as { environment: unknown; summary: EnvironmentDuplicateSummary }
    return { environment: normalizeEnvironment(res.environment), summary: res.summary }
  },

  // Read-only review of what syncing `sourceId` into `id` would change.
  syncPlan: async (projectId: string, id: string, sourceId: string): Promise<EnvironmentSyncPlan> => {
    const res = await fetchJson<unknown>(
      `/api/projects/${projectId}/environments/${id}/sync_plan?source_environment_id=${encodeURIComponent(sourceId)}`,
    )
    return normalizeEnvironmentSyncPlan(res)
  },

  sync: async (projectId: string, id: string, sourceId: string): Promise<EnvironmentSyncResult> => {
    const res = await fetchJson<unknown>(`/api/projects/${projectId}/environments/${id}/sync`, {
      method: 'POST',
      body: JSON.stringify({ source_environment_id: sourceId }),
    })
    return normalizeEnvironmentSyncResult(res)
  },
}

// ── Services API ─────────────────────────────

export const servicesApi = {
  list: async (projectId: string): Promise<Service[]> => {
    const data = await fetchJson<unknown[]>(`/api/projects/${projectId}/services`)
    return data.map(normalizeService)
  },

  get: async (id: string): Promise<Service> => {
    const data = await fetchJson<unknown>(`/api/services/${id}`)
    return normalizeService(data)
  },

  create: async (projectId: string, data: { name: string; subtype: string; category: string; builder?: string; git_repo?: string; branch?: string; docker_image?: string; version?: string; root_directory?: string; environment_id?: string }): Promise<Service> => {
    const body = { ...data, serviceType: data.category }
    const res = await fetchJson<unknown>(`/api/projects/${projectId}/services`, { method: 'POST', body: wrapBody('service', body) })
    return normalizeService(res)
  },

  // The backend requires a typed service name and a verified snapshot before a
  // datastore (or anything with mounted volumes) can be destroyed.
  destroy: async (id: string, confirm: string, options: { forceDestroyData?: boolean } = {}): Promise<void> => {
    const params = new URLSearchParams({ confirm })
    if (options.forceDestroyData) params.set('force_destroy_data', 'true')
    await fetchJson(`/api/services/${id}?${params.toString()}`, { method: 'DELETE' })
  },

  update: async (id: string, data: Partial<Service>): Promise<Service> => {
    const res = await fetchJson<unknown>(`/api/services/${id}`, { method: 'PATCH', body: wrapBody('service', data) })
    return normalizeService(res)
  },

  deploy: async (id: string): Promise<void> => {
    await fetchJson(`/api/services/${id}/deploy`, { method: 'POST' })
  },

  start: async (id: string): Promise<void> => {
    await fetchJson(`/api/services/${id}/start`, { method: 'POST' })
  },

  stop: async (id: string): Promise<void> => {
    await fetchJson(`/api/services/${id}/stop`, { method: 'POST' })
  },

  restart: async (id: string): Promise<void> => {
    await fetchJson(`/api/services/${id}/restart`, { method: 'POST' })
  },

  rebuild: async (id: string): Promise<void> => {
    await fetchJson(`/api/services/${id}/rebuild`, { method: 'POST' })
  },

  scale: async (id: string, processName: string, quantity: number): Promise<void> => {
    await fetchJson(`/api/services/${id}/scale`, { method: 'POST', body: JSON.stringify({ processName, quantity }) })
  },

  setEnvVar: async (
    id: string,
    key: string,
    value: string,
    source?: string
  ): Promise<{ restart_deployment_id?: string }> => {
    return fetchJson(`/api/services/${id}/env-vars`, { method: 'POST', body: JSON.stringify({ key, value, source }) })
  },

  unsetEnvVar: async (
    id: string,
    key: string
  ): Promise<{ restart_deployment_id?: string }> => {
    return fetchJson(`/api/services/${id}/env-vars/${encodeURIComponent(key)}`, { method: 'DELETE' })
  },

  setEnvVars: async (
    id: string,
    vars: { key: string; value: string }[]
  ): Promise<{ updated: number; restart_deployment_id?: string }> => {
    return fetchJson(`/api/services/${id}/env-vars`, { method: 'PUT', body: JSON.stringify({ vars }) })
  },

  // targetPort undefined = follow the app's port (the server leaves it blank).
  addDomain: async (
    id: string,
    data: { hostname: string; port: number; targetPort?: number },
  ): Promise<Domain> => {
    const body: Record<string, unknown> = { hostname: data.hostname, port: data.port }
    if (data.targetPort !== undefined) body.target_port = data.targetPort
    return fetchJson(`/api/services/${id}/domains`, { method: 'POST', body: JSON.stringify(body) })
  },

  // Edits an existing domain. `targetPort: null` clears the override so the
  // domain follows the app again; omitting a field leaves it unchanged.
  updateDomain: async (
    domainId: string,
    data: { hostname?: string; port?: number; targetPort?: number | null; ssl?: boolean },
  ): Promise<Domain> => {
    const body: Record<string, unknown> = {}
    if (data.hostname !== undefined) body.hostname = data.hostname
    if (data.port !== undefined) body.port = data.port
    if (data.ssl !== undefined) body.ssl = data.ssl
    if (data.targetPort !== undefined) body.target_port = data.targetPort
    return fetchJson(`/api/domains/${domainId}`, { method: 'PATCH', body: JSON.stringify(body) })
  },

  removeDomain: async (id: string, hostname: string): Promise<void> => {
    await fetchJson(`/api/services/${id}/domains/${encodeURIComponent(hostname)}`, { method: 'DELETE' })
  },

  generateDomain: async (id: string): Promise<Domain> => {
    return fetchJson(`/api/services/${id}/generate_domain`, { method: 'POST' })
  },

  addStorageMount: async (id: string, data: { hostPath?: string; containerPath: string; kind: StorageMountKind }): Promise<void> => {
    await fetchJson(`/api/services/${id}/storage`, {
      method: 'POST',
      body: JSON.stringify({ host_path: data.hostPath, container_path: data.containerPath, kind: data.kind }),
    })
  },

  removeStorageMount: async (id: string, hostPath: string): Promise<void> => {
    await fetchJson(`/api/services/${id}/storage/${encodeURIComponent(hostPath)}`, { method: 'DELETE' })
  },

  browseStorageMount: async (id: string, storageMountId: string, path?: string): Promise<{ entries: StorageMountEntry[]; path: string; mount: string }> => {
    return fetchJson(`/api/services/${id}/storage/${storageMountId}/browse?path=${encodeURIComponent(path || '/')}`)
  },

  listFiles: async (id: string, path?: string, process?: string): Promise<AppFileList> => {
    const query = new URLSearchParams()
    if (path) query.set('path', path)
    if (process) query.set('process', process)
    const suffix = query.toString() ? `?${query}` : ''
    return fetchJson(`/api/services/${id}/files${suffix}`)
  },

  readFile: async (id: string, path: string, process?: string): Promise<AppFileContent> => {
    const query = new URLSearchParams({ path })
    if (process) query.set('process', process)
    return fetchJson(`/api/services/${id}/files/content?${query}`)
  },

  downloadFile: async (id: string, path: string, process?: string): Promise<Blob> => {
    const query = new URLSearchParams({ path })
    if (process) query.set('process', process)
    const res = await fetch(`${API_BASE}/api/services/${id}/files/download?${query}`, { headers: getAuthHeaders() })
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}))
      throw new Error(payload.error || 'File download failed')
    }
    return res.blob()
  },

  uploadFile: async (id: string, path: string, file: File, process?: string, overwrite = false): Promise<{ path: string; name: string; size: number }> => {
    const headers = getAuthHeaders()
    delete headers['Content-Type']
    const body = new FormData()
    body.append('file', file)
    body.append('path', path)
    body.append('overwrite', String(overwrite))
    if (process) body.append('process', process)
    const res = await fetch(`${API_BASE}/api/services/${id}/files`, { method: 'POST', headers, body })
    if (!res.ok) {
      const payload = await res.json().catch(() => ({}))
      throw new Error(payload.error || 'File upload failed')
    }
    return res.json()
  },

  logs: async (id: string): Promise<{ timestamp: string; processType: string; message: string }[]> => {
    return fetchJson(`/api/services/${id}/logs`)
  },

  databaseInfo: async (id: string): Promise<{
    success: boolean
    error?: string
    type?: string
    dsn?: string
    url?: string
    host?: string
    port?: number
    username?: string
    password?: string
    database?: string
    status?: string
    version?: string
    internal_ip?: string
  }> => {
    return fetchJson(`/api/services/${id}/database_info`)
  },

  dataTables: async (id: string): Promise<DataTablesResponse> => {
    return fetchJson(`/api/services/${id}/data`)
  },

  dataTableRows: async (id: string, table: string, limit = 50, offset = 0): Promise<DataRowsResponse> => {
    return fetchJson(`/api/services/${id}/data/${encodeURIComponent(table)}?limit=${limit}&offset=${offset}`)
  },

  metrics: async (id: string): Promise<{ collectionEnabled?: boolean; cpu: number | null; cpuCores: number | null; memory: number | null; memoryUsed?: number | null; memoryLimit?: number | null; networkIn: number; networkOut: number; blockRead: number; blockWrite: number }> => {
    return fetchJson(`/api/services/${id}/metrics`)
  },

  metricsHistory: async (id: string, hours = 24): Promise<{
    service: string
    windowHours: number
    collectionEnabled?: boolean
    retentionDays?: number
    samples: Array<{ at: string; cpu: number | null; cpuCores: number | null; memory: number | null; memoryUsed: number | null; memoryLimit: number | null; networkIn: number | null; networkOut: number | null; blockRead: number | null; blockWrite: number | null }>
  }> => {
    return fetchJson(`/api/services/${id}/metrics_history?hours=${hours}`)
  },

  deployments: async (id: string): Promise<ApiDeployment[]> => {
    return fetchJson(`/api/services/${id}/deployments`)
  },

  backups: async (id: string): Promise<Backup[]> => {
    return (await fetchJson<unknown[]>(`/api/services/${id}/backups`)).map(normalizeBackup)
  },

  snapshots: async (id: string): Promise<Backup[]> => {
    return (await fetchJson<unknown[]>(`/api/services/${id}/snapshots`)).map(normalizeBackup)
  },

  backupSchedules: async (id: string): Promise<BackupSchedule[]> => {
    return (await fetchJson<unknown[]>(`/api/services/${id}/backup_schedules`)).map(normalizeBackupSchedule)
  },

  // Rails permits snake_case keys. These used to be sent camelCase, which the
  // controller silently dropped, so every schedule created from the UI failed
  // validation and an edited retention window never saved.
  createBackupSchedule: async (id: string, data: { frequency: string; retentionCount: number; destinationIds?: string[] }): Promise<void> => {
    await fetchJson(`/api/services/${id}/create_backup_schedule`, {
      method: 'POST',
      body: JSON.stringify({ backup_schedule: scheduleBody({ ...data, backupKind: 'database' }) }),
    })
  },

  createSnapshotSchedule: async (id: string, data: { frequency: string; retentionCount: number; storageMountId: string; destinationIds?: string[] }): Promise<void> => {
    await fetchJson(`/api/services/${id}/create_backup_schedule`, {
      method: 'POST',
      body: JSON.stringify({ backup_schedule: scheduleBody({ ...data, backupKind: 'volume' }) }),
    })
  },

  updateBackupSchedule: async (
    id: string,
    scheduleId: string,
    data: { frequency?: string; retentionCount?: number; enabled?: boolean; destinationIds?: string[] },
  ): Promise<BackupSchedule> => {
    return normalizeBackupSchedule(await fetchJson(`/api/services/${id}/backup_schedules/${scheduleId}`, {
      method: 'PATCH',
      body: JSON.stringify({ backup_schedule: scheduleBody(data) }),
    }))
  },

  destroyBackupSchedule: async (id: string, scheduleId: string): Promise<void> => {
    await fetchJson(`/api/services/${id}/backup_schedules/${scheduleId}`, { method: 'DELETE' })
  },

  deployment: async (deploymentId: string): Promise<ApiDeploymentDetail> => {
    return fetchJson(`/api/deployments/${deploymentId}`)
  },

  cancelDeployment: async (deploymentId: string): Promise<{ success: boolean; deploymentId: string; status: string }> => {
    return fetchJson(`/api/deployments/${deploymentId}/cancel`, { method: 'POST' })
  },

  link: async (id: string, targetId: string): Promise<{ success: boolean; linked_service_ids: string[] }> => {
    return fetchJson(`/api/services/${id}/link`, { method: 'POST', body: JSON.stringify({ target_id: targetId }) })
  },

  unlink: async (id: string, targetId: string): Promise<{ success: boolean; linked_service_ids: string[] }> => {
    return fetchJson(`/api/services/${id}/unlink`, { method: 'POST', body: JSON.stringify({ target_id: targetId }) })
  },

  linkedBy: async (id: string): Promise<Service[]> => {
    const data = await fetchJson<unknown[]>(`/api/services/${id}/linked_by`)
    return data.map(normalizeService)
  },

  backup: async (id: string, backupDestinationIds?: string[]): Promise<{ success: boolean }> => {
    return fetchJson(`/api/services/${id}/backup`, { method: 'POST', body: JSON.stringify({ backup_destination_ids: backupDestinationIds }) })
  },

  recovery: async (id: string): Promise<RecoveryOverview> =>
    normalizeRecoveryOverview(await fetchJson(`/api/services/${id}/recovery`)),

  // Remembers the destinations picked in the backup card so the next visit and
  // every new schedule start from them. `null` drops the service's own choice
  // and inherits the organization default again; `[]` means "local only".
  updateBackupPreferences: async (
    id: string,
    backupDestinationIds: string[] | null,
  ): Promise<RecoveryOverview['backupPreferences']> => {
    const data = await fetchJson<{ backupPreferences: RecoveryOverview['backupPreferences'] }>(
      `/api/services/${id}/recovery/preferences`,
      { method: 'PATCH', body: JSON.stringify({ backup_destination_ids: backupDestinationIds }) },
    )
    return data.backupPreferences
  },

  createBackupDestination: async (id: string, data: Record<string, string>): Promise<BackupDestination> =>
    normalizeBackupDestination(await fetchJson(`/api/services/${id}/recovery/destinations`, { method: 'POST', body: JSON.stringify(data) })),

  verifyBackupDestination: async (id: string, destinationId: string): Promise<BackupDestination> =>
    normalizeBackupDestination(await fetchJson(`/api/services/${id}/recovery/destinations/${destinationId}/verify`, { method: 'POST' })),

  deleteBackupDestination: async (id: string, destinationId: string): Promise<void> =>
    fetchJson(`/api/services/${id}/recovery/destinations/${destinationId}`, { method: 'DELETE' }),

  // Omitting `backupDestinationIds` lets the server apply the service's backup
  // default, the same one the database backup card uses.
  snapshotVolume: async (id: string, storageMountId: string, backupDestinationIds?: string[]): Promise<void> =>
    fetchJson(`/api/services/${id}/recovery/volumes/${storageMountId}/snapshot`, {
      method: 'POST',
      body: JSON.stringify(backupDestinationIds === undefined ? {} : { backup_destination_ids: backupDestinationIds }),
    }),

  configurePitr: async (id: string, backupDestinationId: string, retentionDays: number): Promise<PostgresPitrConfig> =>
    fetchJson(`/api/services/${id}/recovery/pitr`, { method: 'PUT', body: JSON.stringify({ backup_destination_id: backupDestinationId, retention_days: retentionDays }) }),

  disablePitr: async (id: string): Promise<PostgresPitrConfig> =>
    fetchJson(`/api/services/${id}/recovery/pitr`, { method: 'DELETE' }),

  // Recovers the database to `targetTime` into a NEW service in the same
  // project/environment. The live database is never written.
  restorePitrToNewService: async (id: string, targetTime: string, name: string): Promise<{ pitrRestore: PitrRestore; service: Service }> => {
    const data = await fetchJson<{ pitrRestore: unknown; service: unknown }>(`/api/services/${id}/recovery/pitr/restore`, {
      method: 'POST',
      body: JSON.stringify({ target_time: targetTime, name }),
    })
    return { pitrRestore: normalizePitrRestore(data.pitrRestore), service: normalizeService(data.service) }
  },

  runRestoreDrill: async (id: string, backupId: string, targetTime?: string): Promise<RestoreDrill> =>
    fetchJson(`/api/services/${id}/recovery/backups/${backupId}/drills`, { method: 'POST', body: JSON.stringify({ target_time: targetTime }) }),

  downloadBackup: async (id: string, backupId: string): Promise<Blob> => {
    const res = await fetch(`${API_BASE}/api/services/${id}/backups/${backupId}/download`, { headers: getAuthHeaders() })
    if (!res.ok) throw new Error('Backup artifact is unavailable')
    return res.blob()
  },

  // Restoring overwrites live data, so the backend requires the service name to
  // be typed back and takes a safety snapshot of the current state first.
  restoreBackup: async (
    id: string,
    backupId: string,
    options: { confirm: string; forceDestroyData?: boolean },
  ): Promise<{ success: boolean }> => {
    return fetchJson(`/api/services/${id}/backups/${backupId}/restore`, {
      method: 'POST',
      body: JSON.stringify({ confirm: options.confirm, force_destroy_data: options.forceDestroyData ?? false }),
    })
  },

  // Deleting the only backup of a service is refused unless force is set.
  deleteBackup: async (id: string, backupId: string, options: { force?: boolean } = {}): Promise<void> => {
    const query = options.force ? '?force=true' : ''
    await fetchJson(`/api/services/${id}/backups/${backupId}${query}`, { method: 'DELETE' })
  },

  // An uploaded dump replaces the live database, so the backend requires the
  // service name to be typed back (as a query parameter — the body is the dump)
  // and takes a safety snapshot of the current state first.
  restore: async (
    id: string,
    options: { confirm: string; forceDestroyData?: boolean },
    file?: File,
  ): Promise<{ success: boolean }> => {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)

    try {
      const authHeaders = getAuthHeaders()
      // Send binary dumps as octet-stream so Rack does not try to parse
      // the PGDMP bytes as JSON or x-www-form-urlencoded.
      authHeaders['Content-Type'] = 'application/octet-stream'

      const query = new URLSearchParams({ confirm: options.confirm })
      if (options.forceDestroyData) query.set('force_destroy_data', 'true')

      const res = await fetch(`${API_BASE}/api/services/${id}/restore?${query.toString()}`, {
        method: 'POST',
        headers: authHeaders,
        body: file || undefined,
        signal: controller.signal,
      })
      clearTimeout(timeoutId)

      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        const error = new Error(err.error || `HTTP ${res.status}`) as Error & { code?: string }
        if (err.code) error.code = err.code
        throw error
      }
      return res.json()
    } catch (error) {
      clearTimeout(timeoutId)
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error('Request timed out')
      }
      throw error
    }
  },

  rollback: async (id: string, deploymentId: string, mode?: 'rebuild'): Promise<void> => {
    return fetchJson(`/api/services/${id}/rollback`, { method: 'POST', body: JSON.stringify({ deployment_id: deploymentId, ...(mode ? {mode} : {}) }) })
  },

  containerStatus: async (id: string): Promise<{ status: string; output?: string }> => {
    return fetchJson(`/api/services/${id}/container_status`)
  },

  // One-off tasks
  runOneOff: async (id: string, command: string): Promise<{ success: boolean; output: string }> => {
    return fetchJson(`/api/services/${id}/run`, { method: 'POST', body: JSON.stringify({ command }) })
  },

  // Enter container
  enter: async (id: string, command: string): Promise<{ success: boolean; output: string }> => {
    return fetchJson(`/api/services/${id}/enter`, { method: 'POST', body: JSON.stringify({ command }) })
  },

  // App lock/unlock
  app_lock: async (id: string): Promise<{ success: boolean; output: string }> => {
    return fetchJson(`/api/services/${id}/app_lock`, { method: 'POST' })
  },

  app_unlock: async (id: string): Promise<{ success: boolean; output: string }> => {
    return fetchJson(`/api/services/${id}/app_unlock`, { method: 'POST' })
  },

  appLocked: async (id: string): Promise<{ locked: boolean }> => {
    return fetchJson(`/api/services/${id}/app_locked`)
  },

  // Config show
  configShow: async (projectId: string, serviceId: string): Promise<{ success: boolean; output: string }> => {
    return fetchJson(`/api/projects/${projectId}/services/${serviceId}/config_show`)
  },

  // Traefik config
  traefikConfig: async (projectId: string, serviceId: string): Promise<{ success: boolean; output: string }> => {
    return fetchJson(`/api/projects/${projectId}/services/${serviceId}/traefik_config`)
  },

  // Storage list
  storageList: async (projectId: string, serviceId: string): Promise<{ success: boolean; output: string }> => {
    return fetchJson(`/api/projects/${projectId}/services/${serviceId}/storage_list`)
  },
}

// ── Servers API ──────────────────────────────

export interface ServerTestResult {
  success: boolean
  error?: string
  host?: string
  sshUser?: string
  hostKey?: string
  hostKeyFingerprint?: string
  dokkuVersion?: string
  dockerVersion?: string
  os?: string
  uptime?: string
  publicIp?: string
  logs?: string[]
}

export interface HostMetricSample {
  cpuCores?: number; memoryTotal?: number; memoryUsed?: number; memoryAvailable?: number; diskTotal?: number; diskUsed?: number; diskAvailable?: number
  at?: string
  sampledAt?: string
  available: boolean
  collectionEnabled?: boolean
  reason?: string
  cpu?: number | null
  memory?: number | null
  disk?: number | null
  load?: number | null
  uptimeSeconds?: number
  networkRx?: number
  networkTx?: number
}

export const serversApi = {
  metrics: (id: string): Promise<HostMetricSample> => fetchJson(`/api/servers/${id}/metrics`),
  metricsHistory: (id: string, hours: number): Promise<{ collectionEnabled: boolean; retentionDays: number; samples: HostMetricSample[] }> => fetchJson(`/api/servers/${id}/metrics_history?hours=${hours}`),
  list: async (): Promise<Server[]> => {
    const data = await fetchJson<unknown[]>('/api/servers')
    return data.map(normalizeServer)
  },

  create: async (data: { name: string; host: string; sshKey?: string; sshUser?: string; baseDomain?: string; autoDomains?: boolean; hostKey?: string; hostKeyFingerprint?: string; proxyMode?: 'managed' | 'external' }): Promise<Server> => {
    const res = await fetchJson<unknown>('/api/servers', { method: 'POST', body: wrapBody('server', data) })
    return normalizeServer(res)
  },

  test: async (data: { host: string; sshUser?: string; sshPort?: number }): Promise<ServerTestResult> => {
    return fetchJson('/api/servers/test', { method: 'POST', body: wrapBody('server', data) })
  },

  provision: async (data: {
    host: string
    sshPort?: number
    adminUser?: string
    setupId: string
    proxyMode?: 'managed' | 'external'
    name?: string
    baseDomain?: string
    autoDomains?: boolean
    externalProxyNetwork?: string
    externalProxyHttpEntrypoint?: string
    externalProxyHttpsEntrypoint?: string
    externalProxyCertResolver?: string
    externalProxyRedirectMiddleware?: string
  }): Promise<{ setupId: string }> => {
    return fetchJson('/api/servers/provision', { method: 'POST', body: wrapBody('server', data) })
  },

  provisionStatus: async (setupId: string): Promise<{
    setupId: string
    state: 'connecting' | 'live' | 'completed' | 'failed'
    logs: Array<{ line: string; stream?: string; timestamp: string }>
    error?: string
    serverId?: string
    preflight?: ServerPreflightCheck[] | null
  }> => {
    return fetchJson(`/api/servers/provision_status?setup_id=${encodeURIComponent(setupId)}`)
  },

  update: async (id: string, data: Partial<Server>): Promise<Server> => {
    const res = await fetchJson<unknown>(`/api/servers/${id}`, { method: 'PATCH', body: wrapBody('server', data) })
    return normalizeServer(res)
  },

  validate: async (id: string): Promise<{ success: boolean; error?: string }> => {
    return fetchJson(`/api/servers/${id}/validate`, { method: 'POST' })
  },

  traefik: async (id: string): Promise<TraefikOverview> => {
    return fetchJson(`/api/servers/${id}/traefik`)
  },

  traefikLogs: async (id: string, lines = 200, container?: string): Promise<{ success: boolean; output: string; container?: string | null; lines: number; error?: string }> => {
    const query = new URLSearchParams({ lines: String(lines) })
    if (container) query.set('container', container)
    return fetchJson(`/api/servers/${id}/traefik/logs?${query}`)
  },

  traefikAction: async (id: string, operation: 'start' | 'stop' | 'restart' | 'check', confirmation?: string): Promise<{ success?: boolean; accepted?: boolean; operation: string; output?: string; error?: string; partial?: boolean }> => {
    return fetchJson(`/api/servers/${id}/traefik`, {
      method: 'POST',
      body: JSON.stringify({ operation, confirmation }),
    })
  },

  destroy: async (id: string): Promise<void> => {
    await fetchJson(`/api/servers/${id}`, { method: 'DELETE' })
  },

  dockerImports: {
    list: async (serverId: string): Promise<DockerContainer[]> => {
      return fetchJson(`/api/servers/${serverId}/docker_imports`)
    },
    import: async (serverId: string, data: { containers: DockerContainer[]; projectId?: string }): Promise<{
      success: boolean
      projectId: string
      projectName: string
      results: Array<{ success: boolean; serviceId?: string; name?: string; error?: string }>
    }> => {
      return fetchJson(`/api/servers/${serverId}/docker_imports`, {
        method: 'POST',
        body: JSON.stringify({ containers: data.containers, project_id: data.projectId }),
      })
    },
  },

  unmanagedDatastores: {
    list: async (serverId: string): Promise<UnmanagedDatastoreScan> => {
      return fetchJson(`/api/servers/${serverId}/unmanaged_datastores`)
    },
    // Adoption records a datastore that already exists on the host. The server
    // side re-reads the resource itself; only the name and target project travel.
    adopt: async (
      serverId: string,
      data: { resourceName: string; projectId: string; name?: string }
    ): Promise<Service> => {
      return fetchJson(`/api/servers/${serverId}/unmanaged_datastores/adopt`, {
        method: 'POST',
        body: JSON.stringify({ resource_name: data.resourceName, project_id: data.projectId, name: data.name }),
      })
    },
  },
}

// ── Git Sources API ──────────────────────────

export const gitSourcesApi = {
  list: async (organizationId?: string): Promise<GitSource[]> => {
    const path = organizationId ? `/api/organizations/${organizationId}/git-sources` : '/api/git-sources'
    const data = await fetchJson<unknown[]>(path)
    return data.map(normalizeGitSource)
  },

  connect: async (provider: string, token: string, organizationId?: string): Promise<GitSource> => {
    const body: Record<string, unknown> = { provider, access_token: token }
    if (organizationId) body.organization_id = organizationId
    const res = await fetchJson<unknown>('/api/git-sources', { method: 'POST', body: JSON.stringify(body) })
    return normalizeGitSource(res)
  },

  disconnect: async (id: string): Promise<void> => {
    await fetchJson(`/api/git-sources/${id}`, { method: 'DELETE' })
  },

  repos: async (id: string): Promise<{ repos: GitRepo[]; syncing: boolean; error?: string }> => {
    return fetchJson(`/api/git-sources/${id}/repos`)
  },

  branches: async (id: string, repository: string): Promise<{ branches: string[] }> => {
    return fetchJson(`/api/git-sources/${id}/branches?repository=${encodeURIComponent(repository)}`)
  },

  directories: async (id: string, repository: string, branch?: string): Promise<{ directories: string[] }> => {
    const qs = new URLSearchParams({ repository })
    if (branch) qs.set('branch', branch)
    return fetchJson(`/api/git-sources/${id}/directories?${qs.toString()}`)
  },

  config: async (): Promise<{ githubApp: GitHubAppConfig }> => {
    return fetchJson('/api/config')
  },

  installUrl: (appSlug: string, state: Record<string, unknown>): string => {
    const encodedState = btoa(JSON.stringify(state)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    return `https://github.com/apps/${appSlug}/installations/new?state=${encodedState}`
  },
}

// ── Admin Settings API ───────────────────────

export const adminSettingsApi = {
  list: async (): Promise<SystemSetting[]> => {
    return fetchJson('/api/admin/settings')
  },

  update: async (settings: Record<string, string | undefined>): Promise<{ success: boolean }> => {
    return fetchJson('/api/admin/settings', { method: 'PATCH', body: JSON.stringify(settings) })
  },

  testGitHubApp: async (): Promise<{ valid: boolean; name?: string; description?: string; htmlUrl?: string; error?: string }> => {
    return fetchJson('/api/admin/settings/test-github-app', { method: 'POST' })
  },

  createGitHubAppManifest: async (): Promise<{ manifest: Record<string, unknown>; formUrl: string }> => {
    return fetchJson('/api/admin/github-app-manifest')
  },

  deleteGitHubApp: async (): Promise<{ success: boolean; message: string }> => {
    return fetchJson('/api/admin/github-app', { method: 'DELETE' })
  },

  finishGitHubAppSetup: async (
    installationId: string,
    organizationId?: string,
  ): Promise<{ authorizationUrl: string }> => {
    return fetchJson('/api/github-apps/finish-setup', {
      method: 'POST',
      body: JSON.stringify({
        installation_id: installationId,
        organization_id: organizationId,
      }),
    })
  },

  deleteGitHubAppInstallation: async (installationId: string): Promise<{ success: boolean; message: string }> => {
    return fetchJson(`/api/github-apps/installations/${installationId}`, { method: 'DELETE' })
  },

  testSmtp: async (email?: string): Promise<{ success: boolean; email: string }> => {
    return fetchJson('/api/admin/settings/test-smtp', { method: 'POST', body: JSON.stringify({ email }) })
  },
}

// ── Organizations API ──────────────────────────

export const organizationsApi = {
  list: async (): Promise<Organization[]> => {
    return fetchJson<Organization[]>('/api/organizations')
  },

  get: async (id: string): Promise<Organization> => {
    return fetchJson<Organization>(`/api/organizations/${id}`)
  },

  create: async (data: { name: string; slug: string; avatarUrl?: string }): Promise<Organization> => {
    return fetchJson<Organization>('/api/organizations', { method: 'POST', body: wrapBody('organization', data) })
  },

  update: async (id: string, data: { name?: string; slug?: string; avatarUrl?: string }): Promise<Organization> => {
    return fetchJson<Organization>(`/api/organizations/${id}`, {
      method: 'PATCH',
      body: wrapBody('organization', data),
    })
  },

  destroy: async (id: string): Promise<void> => {
    await fetchJson(`/api/organizations/${id}`, { method: 'DELETE' })
  },

  serverBootstrap: async (id: string): Promise<{ publicKey: string; command: string }> => {
    return fetchJson(`/api/organizations/${id}/server_bootstrap`)
  },

  members: {
    list: async (organizationId: string): Promise<OrganizationMembership[]> => {
      const data = await fetchJson<unknown[]>(`/api/organizations/${organizationId}/members`)
      return data.map(normalizeOrganizationMembership)
    },

    // Add an existing user by email OR, when the user does not yet exist,
    // create a pending invitation and return its details.
    create: async (organizationId: string, data: {
      email: string
      role?: 'admin' | 'member'
      all_projects?: boolean
      project_ids?: string[]
    }): Promise<{
      membership?: OrganizationMembership
      invitation?: OrganizationInvitation
      acceptUrl?: string
      existingUser: boolean
      emailEnqueued?: boolean
    }> => {
      const result = await fetchJson<Record<string, unknown>>(`/api/organizations/${organizationId}/members`, {
        method: 'POST',
        body: JSON.stringify(data),
      })
      if (result.membership) {
        result.membership = normalizeOrganizationMembership(result.membership)
      } else if (result.user && result.role) {
        // Adding someone who already has an account returns the membership
        // itself rather than an `{ membership }` envelope.
        result.membership = normalizeOrganizationMembership(result)
        result.existingUser = true
      }
      if (result.invitation) {
        result.invitation = normalizeOrganizationInvitation(result.invitation)
      }
      return result as unknown as {
        membership?: OrganizationMembership
        invitation?: OrganizationInvitation
        acceptUrl?: string
        existingUser: boolean
        emailEnqueued?: boolean
      }
    },

    updateRole: async (organizationId: string, userId: string, role: 'owner' | 'admin' | 'member'): Promise<OrganizationMembership> => {
      return fetchJson<OrganizationMembership>(`/api/organizations/${organizationId}/members/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      })
    },

    // Project access is edited independently of the role: promoting to admin
    // forces full access, but a member can move between all and selected.
    updateAccess: async (
      organizationId: string,
      userId: string,
      access: { all_projects: boolean; project_ids?: string[] },
    ): Promise<OrganizationMembership> => {
      return normalizeOrganizationMembership(
        await fetchJson(`/api/organizations/${organizationId}/members/${userId}`, {
          method: 'PATCH',
          body: JSON.stringify(access),
        }),
      )
    },

    remove: async (organizationId: string, userId: string): Promise<void> => {
      await fetchJson(`/api/organizations/${organizationId}/members/${userId}`, { method: 'DELETE' })
    },
  },

  invitations: {
    list: async (organizationId: string): Promise<OrganizationInvitation[]> => {
      const data = await fetchJson<unknown[]>(`/api/organizations/${organizationId}/invitations`)
      return data.map(normalizeOrganizationInvitation)
    },

    create: async (organizationId: string, data: {
      email: string
      role?: 'admin' | 'member'
      all_projects?: boolean
      project_ids?: string[]
    }): Promise<{
      invitation: OrganizationInvitation
      acceptUrl: string
      existingUser: boolean
    }> => {
      const result = await fetchJson<Record<string, unknown>>(`/api/organizations/${organizationId}/invitations`, {
        method: 'POST',
        body: JSON.stringify(data),
      })
      if (result.invitation) {
        result.invitation = normalizeOrganizationInvitation(result.invitation)
      }
      return result as unknown as {
        invitation: OrganizationInvitation
        acceptUrl: string
        existingUser: boolean
      }
    },

    revoke: async (organizationId: string, invitationId: string): Promise<void> => {
      await fetchJson(`/api/organizations/${organizationId}/invitations/${invitationId}`, { method: 'DELETE' })
    },
  },

  backupDestinations: {
    list: async (organizationId: string): Promise<BackupDestination[]> => {
      const data = await fetchJson<unknown[]>(`/api/organizations/${organizationId}/backup-destinations`)
      return data.map(normalizeBackupDestination)
    },

    create: async (organizationId: string, data: Record<string, string>): Promise<BackupDestination & { recoveryKey?: string }> => {
      return normalizeBackupDestination(
        await fetchJson(`/api/organizations/${organizationId}/backup-destinations`, {
          method: 'POST',
          body: JSON.stringify(data),
        }),
      ) as BackupDestination & { recoveryKey?: string }
    },

    update: async (organizationId: string, destinationId: string, data: Record<string, string>): Promise<BackupDestination> => {
      return normalizeBackupDestination(
        await fetchJson(`/api/organizations/${organizationId}/backup-destinations/${destinationId}`, {
          method: 'PATCH',
          body: JSON.stringify(data),
        }),
      )
    },

    destroy: async (organizationId: string, destinationId: string): Promise<void> => {
      await fetchJson(`/api/organizations/${organizationId}/backup-destinations/${destinationId}`, { method: 'DELETE' })
    },

    verify: async (organizationId: string, destinationId: string): Promise<BackupDestination> => {
      return normalizeBackupDestination(
        await fetchJson(`/api/organizations/${organizationId}/backup-destinations/${destinationId}/verify`, { method: 'POST' }),
      )
    },

    defaults: async (organizationId: string): Promise<string[]> => {
      const data = await fetchJson<{ defaultDestinationIds: string[] }>(
        `/api/organizations/${organizationId}/backup-destinations/defaults`,
      )
      return (data.defaultDestinationIds ?? []).map(String)
    },

    updateDefaults: async (organizationId: string, destinationIds: string[]): Promise<string[]> => {
      const data = await fetchJson<{ defaultDestinationIds: string[] }>(
        `/api/organizations/${organizationId}/backup-destinations/defaults`,
        { method: 'PATCH', body: JSON.stringify({ destination_ids: destinationIds }) },
      )
      return (data.defaultDestinationIds ?? []).map(String)
    },
  },

  dataSafety: async (organizationId: string): Promise<DataSafetyReport> => {
    return fetchJson<DataSafetyReport>(`/api/organizations/${organizationId}/data_safety`)
  },
}

// ── Invitations (token-based, no JWT) ──────────────

export const invitationsApi = {
  show: async (token: string): Promise<{ invitation: InvitationDetails }> => {
    const result = await fetchJson<{ invitation: unknown }>(`/api/invitations/${token}`)
    return { invitation: normalizeInvitationDetails(result.invitation) }
  },

  accept: async (token: string, data: { name?: string; password: string }): Promise<{
    token: string
    user: { id: number; email: string; name: string; admin: boolean }
    organization: { id: string; name: string; slug: string; role: string; allProjects?: boolean }
    newAccount: boolean
  }> => {
    const res = await fetch(`${API_BASE}/api/invitations/${token}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.error || 'Failed to accept invitation')
    }
    return camelizeKeys(await res.json()) as {
      token: string
      user: { id: number; email: string; name: string; admin: boolean }
      organization: { id: string; name: string; slug: string; role: string; allProjects?: boolean }
      newAccount: boolean
    }
  },
}

// ── Activity API ─────────────────────────────

export const activityApi = {
  list: async (projectId?: string): Promise<ActivityEvent[]> => {
    const path = projectId ? `/api/projects/${projectId}/activity` : '/api/activity'
    const data = await fetchJson<unknown[]>(path)
    return data.map(normalizeActivityEvent)
  },
}

// ── Templates API ────────────────────────────

export const templatesApi = {
  list: async (): Promise<Template[]> => {
    return fetchJson('/api/templates')
  },

  deploy: async (templateId: string, projectId: string): Promise<{ created: { id: string; name: string; type: string; subtype: string }[] }> => {
    return fetchJson(`/api/templates/${templateId}/deploy`, { method: 'POST', body: JSON.stringify({ project_id: projectId }) })
  },
}

// ── Manifest API ─────────────────────────────

export interface ManifestChange {
  serviceName: string
  field: string
  changeType: 'added' | 'removed' | 'modified'
  oldValue: unknown
  newValue: unknown
  severity: 'reload' | 'restart' | 'redeploy'
}

export interface ManifestPreview {
  changes: ManifestChange[]
  severity: 'reload' | 'restart' | 'redeploy'
  totalChanges: number
  bySeverity: Record<string, number>
  warnings: string[]
  removals?: ManifestRemoval[]
  removalToken?: string
  requiresRemovalConfirmation?: boolean
}

export interface ManifestDriftChange {
  field: string
  changeType: 'added' | 'removed' | 'modified' | 'added_to_manifest'
  severity: 'reload' | 'restart' | 'redeploy'
  // What the manifest declares today; null when the manifest omits the field.
  manifestValue: unknown
  // What the running service actually has.
  liveValue: unknown
}

export interface ManifestDriftService {
  name: string
  managedBy?: string | null
  status: 'drifted' | 'missing_from_manifest' | 'missing_from_host'
  mergeable: boolean
  reason?: string | null
  changes: ManifestDriftChange[]
}

export interface ManifestDriftReport {
  supported: boolean
  format: string
  driftDetected: boolean
  summary: {
    driftDetected: boolean
    driftedFields: number
    missingFromManifest: number
    missingFromHost: number
    mergeableServices: number
  }
  services: ManifestDriftService[]
}

export interface ManifestMergeResult {
  content: string
  format: string
  adopted: string[]
  skipped: string[]
}


export const manifestApi = {
  get: async (projectId: string): Promise<{
    content: string
    format: string
    driftDetected: boolean
    lastSyncedAt: string | null
    lastAppliedAt: string | null
    synced: boolean
  }> => {
    return fetchJson(`/api/projects/${projectId}/manifest`)
  },

  update: async (projectId: string, content: string, format?: string): Promise<{
    content: string
    format: string
    preview: ManifestChange[]
    severity: string
    warnings: string[]
    synced: boolean
  }> => {
    return fetchJson(`/api/projects/${projectId}/manifest`, {
      method: 'PATCH',
      body: wrapBody('manifest', { content, format }),
    })
  },

  preview: async (projectId: string): Promise<ManifestPreview> => {
    return fetchJson(`/api/projects/${projectId}/manifest/preview`, { method: 'POST' })
  },

  // Destructive preview: exactly which services this manifest would destroy,
  // plus the token the apply call must echo back to authorise it.
  removalPreview: async (projectId: string): Promise<ManifestRemovalPreview> => {
    return fetchJson(`/api/projects/${projectId}/manifest/preview`, { method: 'POST' })
  },

  apply: async (
    projectId: string,
    options: { confirmRemovals?: boolean; removalConfirmationToken?: string; forceDestroyData?: boolean } = {},
  ): Promise<{ jobId: string; status: string; message: string; removals?: ManifestRemoval[] }> => {
    return fetchJson(`/api/projects/${projectId}/manifest/apply`, {
      method: 'POST',
      body: JSON.stringify({
        confirm_removals: options.confirmRemovals ?? false,
        removal_confirmation_token: options.removalConfirmationToken,
        force_destroy_data: options.forceDestroyData ?? false,
      }),
    })
  },

  status: async (projectId: string): Promise<{
    synced: boolean
    driftDetected: boolean
    lastSyncedAt: string | null
    lastAppliedAt: string | null
    format: string | null
    hasManifest: boolean
    operation?: { id: number; status: 'waiting' | 'finalizing' | 'succeeded' | 'failed'; error?: string | null; completedAt?: string | null } | null
  }> => {
    return fetchJson(`/api/projects/${projectId}/manifest/status`)
  },

  // Read-only drift report: how the stored manifest differs from live services.
  drift: async (projectId: string): Promise<ManifestDriftReport> => {
    return fetchJson(`/api/projects/${projectId}/manifest/drift`)
  },

  // Review-first merge: returns proposed content but never saves it. The caller
  // loads it into the editor and saves through `update`.
  merge: async (
    projectId: string,
    options: { services?: string[]; acceptAll?: boolean } = {},
  ): Promise<ManifestMergeResult> => {
    return fetchJson(`/api/projects/${projectId}/manifest/merge`, {
      method: 'POST',
      body: JSON.stringify({
        services: options.services ?? [],
        accept_all: options.acceptAll ?? false,
      }),
    })
  },
}

export const repositoryImportsApi = {
  preview: async (projectId: string, data: { gitSourceId: string; repository: string; branch: string }): Promise<RepositoryImportPreview> =>
    fetchJson(`/api/projects/${projectId}/repository-import/preview`, { method: 'POST', body: JSON.stringify({ git_source_id: data.gitSourceId, repository: data.repository, branch: data.branch }) }),
  apply: async (
    projectId: string,
    snapshotToken: string,
    builderOverrides: Record<string, string> = {},
    options: {
      confirmRemovals?: boolean
      removalConfirmationToken?: string
      forceDestroyData?: boolean
      /** Detected services to deploy. Omit to deploy every service in the manifest. */
      services?: string[]
    } = {},
  ): Promise<{
    status: string
    serviceCount: number
    commitSha: string
    /** Services this apply will reconcile, including auto-added dependencies. */
    services?: string[] | null
    expandedServices?: string[]
    removals: ManifestRemoval[]
    removalsConfirmed: boolean
    /**
     * False when the project's stored manifest was left alone because adopting
     * the imported one would have dropped services that were not confirmed for
     * removal. The editor then reports drift.
     */
    manifestAdopted: boolean
  }> =>
    fetchJson(`/api/projects/${projectId}/repository-import/apply`, {
      method: 'POST',
      body: JSON.stringify({
        snapshot_token: snapshotToken,
        builder_overrides: builderOverrides,
        services: options.services,
        confirm_removals: options.confirmRemovals ?? false,
        removal_confirmation_token: options.removalConfirmationToken,
        force_destroy_data: options.forceDestroyData ?? false,
      }),
    }),
}

// ── Modules API ──────────────────────────────

export const modulesApi = {
  list: async (): Promise<Module[]> => {
    return fetchJson('/api/modules')
  },

  install: async (data: { sourceUrl: string; sourceType?: string; sourceRef?: string }): Promise<{ success: boolean; message: string }> => {
    return fetchJson('/api/modules/install', {
      method: 'POST',
      body: JSON.stringify({ source_url: data.sourceUrl, source_type: data.sourceType, source_ref: data.sourceRef }),
    })
  },

  enable: async (slug: string): Promise<{ success: boolean }> => {
    return fetchJson(`/api/modules/${encodeURIComponent(slug)}/enable`, { method: 'POST' })
  },

  disable: async (slug: string): Promise<{ success: boolean }> => {
    return fetchJson(`/api/modules/${encodeURIComponent(slug)}/disable`, { method: 'POST' })
  },

  uninstall: async (slug: string): Promise<{ success: boolean; message: string }> => {
    return fetchJson(`/api/modules/${encodeURIComponent(slug)}/uninstall`, { method: 'DELETE' })
  },

  settings: async (slug: string): Promise<{ slug: string; settings: Record<string, string> }> => {
    return fetchJson(`/api/modules/${encodeURIComponent(slug)}/settings`)
  },

  updateSettings: async (slug: string, settings: Record<string, string | number | boolean>): Promise<{ success: boolean; settings: Record<string, string> }> => {
    return fetchJson(`/api/modules/${encodeURIComponent(slug)}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ settings }),
    })
  },
}

// ── Networks API ─────────────────────────────

export const networksApi = {
  list: async (serverId: string): Promise<{
    name: string
    driver: string
    scope: string
    internal: boolean
    containers: string[]
    traefikContainers: string[]
    recommended: boolean
    selectable: boolean
    connectable: boolean
  }[]> => {
    return fetchJson(`/api/servers/${serverId}/networks`)
  },

  validate: async (serverId: string, network: string): Promise<{
    success: boolean
    network: string
    traefikContainers: string[]
  }> => {
    return fetchJson(`/api/servers/${serverId}/networks/validate`, {
      method: 'POST',
      body: JSON.stringify({ network }),
    })
  },
}

// ── Auth API ─────────────────────────────────

export interface AuthSession {
  token: string
  user: {
    id: number
    email: string
    name: string
    admin: boolean
    organizations: {
      id: string
      name: string
      slug: string
      role: 'owner' | 'admin' | 'member'
      memberCount: number
    }[]
  }
  organization?: {
    id: string
    name: string
    slug: string
    role: string
    memberCount: number
  }
}

export const authApi = {
  login: async (email: string, password: string): Promise<AuthSession> => {
    const res = await fetch(`${API_BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.error || 'Login failed')
    }
    return camelizeKeys(await res.json()) as AuthSession
  },

  me: async (): Promise<AuthSession['user'] | null> => {
    try {
      return await fetchJson<AuthSession['user']>('/api/me')
    } catch {
      return null
    }
  },

  register: async (data: { name: string; email: string; password: string }): Promise<AuthSession> => {
    const res = await fetch(`${API_BASE}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: wrapBody('user', data),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.error || 'Registration failed')
    }
    return camelizeKeys(await res.json()) as AuthSession
  },

  updateProfile: async (data: {
    name: string
    email: string
    currentPassword?: string
    password?: string
    passwordConfirmation?: string
  }): Promise<AuthSession['user']> => {
    return fetchJson<AuthSession['user']>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        user: {
          name: data.name,
          email: data.email,
          ...(data.password ? { password: data.password } : {}),
        },
        current_password: data.currentPassword || undefined,
        password_confirmation: data.passwordConfirmation || undefined,
      }),
    })
  },
}

// ── Unified API Export ───────────────────────

// ── Deploy Keys API ──────────────────────────

export const deployKeysApi = {
  list: async (): Promise<{ id: string; name: string; publicKey: string; fingerprint: string; createdAt: string }[]> => {
    return fetchJson('/api/deploy-keys')
  },

  create: async (data: { name: string }): Promise<{ id: string; name: string; publicKey: string; fingerprint: string }> => {
    return fetchJson('/api/deploy-keys', { method: 'POST', body: JSON.stringify(data) })
  },

  destroy: async (id: string): Promise<void> => {
    await fetchJson(`/api/deploy-keys/${id}`, { method: 'DELETE' })
  },
}

// ── Update API ───────────────────────────────

export const updateApi = {
  getInfo: async (): Promise<AppUpdateInfo> => {
    return fetchJson('/api/admin/update')
  },

  check: async (): Promise<AppUpdateInfo> => {
    return fetchJson('/api/admin/update/check', { method: 'POST' })
  },

  apply: async (): Promise<{ success: boolean; message?: string; error?: string }> => {
    return fetchJson('/api/admin/update/apply', { method: 'POST' })
  },

  setAutoUpdate: async (enabled: boolean): Promise<{ autoUpdateEnabled: boolean }> => {
    return fetchJson('/api/admin/update/auto-update', { method: 'PATCH', body: JSON.stringify({ enabled }) })
  },
}

// ── Unified API Export ───────────────────────

export const api = {
  auth: authApi,
  projects: projectsApi,
  environments: environmentsApi,
  services: servicesApi,
  servers: serversApi,
  gitSources: gitSourcesApi,
  adminSettings: adminSettingsApi,
  activity: activityApi,
  modules: modulesApi,
  templates: templatesApi,
  networks: networksApi,
  organizations: organizationsApi,
  deployKeys: deployKeysApi,
  manifest: manifestApi,
  repositoryImports: repositoryImportsApi,
  updates: updateApi,
  apiTokens: apiTokensApi,
}

export interface NotificationPolicy {
  enabled: boolean; email: boolean; emailDestinations: string[]; cpu: number; memory: number; disk: number
  httpErrorPercent: number; requestsPerMinute: number; suspiciousPerMinute: number
  windowMinutes: number; retentionDays: number
}
export interface MonitoringIncident {
  id: number; signal: string; state: string; message: string; serverName: string
  startedAt: string; lastSeenAt: string; resolvedAt: string | null; deliveryStatus: string
}
export interface TrafficSettings { enabled: boolean; path?: string; format: string; retentionDays: number; capturePaths?: boolean; managedLogging?: boolean; setupState?: string; setupError?: string }
export interface TrafficTotals { requests?: number; bandwidth?: number; suspicious?: number; statuses?: Record<string, number>; histogram?: number[]; paths?: Array<{path:string;count:number}> }
export interface TrafficResponse {
  applications?: Array<{id:string;name:string}>; byApplication?: Array<{id:string;name:string;requests:number}>; bucketSeconds?: number
  settings: TrafficSettings
  collection: { checkedAt?: string; error?: string; backlogBytes?: number; invalidLines?: number; rotations?: number; mappedDomains?: number }
  summary: TrafficTotals
  samples: Array<TrafficTotals & { at: string }>
  coverage: string
}
export interface TrafficSource { container: string; image: string; path?: string; canManage: boolean; reason?: string; reviewToken?: string }
export const observabilityApi = {
  discoverTraffic: (serverId: string, capturePaths = false): Promise<{candidates: TrafficSource[]}> => fetchJson(`/api/servers/${serverId}/traffic/setup${capturePaths ? '?capture_paths=true' : ''}`),
  setupTraffic: (serverId: string, reviewToken: string): Promise<{accepted: boolean}> => fetchJson(`/api/servers/${serverId}/traffic/setup`, {method: 'POST', body: JSON.stringify({review_token: reviewToken})}),
  notifications: (): Promise<{settings: NotificationPolicy; smtpConfigured: boolean; incidents: MonitoringIncident[]}> => fetchJson('/api/notifications'),
  saveNotifications: (settings: NotificationPolicy): Promise<{settings: NotificationPolicy; smtpConfigured: boolean; incidents: MonitoringIncident[]}> => fetchJson('/api/notifications', {method:'PATCH', body: wrapBody('settings', settings)}),
  traffic: (serverId: string, hours: number, live = true, serviceId = ''): Promise<TrafficResponse> => fetchJson(`/api/servers/${serverId}/traffic?hours=${hours}&refresh=${live}${serviceId?`&service_id=${encodeURIComponent(serviceId)}`:''}`),
  saveTraffic: (serverId: string, settings: TrafficSettings): Promise<TrafficResponse> => fetchJson(`/api/servers/${serverId}/traffic`, {method:'PATCH', body:wrapBody('settings', settings)}),
}
