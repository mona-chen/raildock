import { useState } from 'react'
import { Users, UserPlus, Trash2, Copy, Check, X, Crown, Shield, User as UserIcon, Mail, Clock, FolderLock } from 'lucide-react'
import { useAuthStore } from '@/stores/useAuthStore'
import { useProjects } from '@/hooks/useProjects'
import {
  useOrganizationMembers,
  useAddOrganizationMember,
  useUpdateMemberRole,
  useUpdateMemberAccess,
  useRemoveOrganizationMember,
  useOrganizationInvitations,
  useRevokeInvitation,
} from '@/hooks/useOrganizations'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useCopy } from '@/hooks/useCopy'
import ConfirmDialog from '@/features/shared/ConfirmDialog'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

type Role = 'owner' | 'admin' | 'member'

function daysUntilString(dateStr: string): string {
  const ms = new Date(dateStr).getTime() - Date.now()
  const days = Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)))
  return days === 0 ? 'Expires today' : `${days}d left`
}

const ROLE_INFO: Record<Role, { label: string; icon: typeof Crown; color: string }> = {
  owner: { label: 'Owner', icon: Crown, color: 'text-amber-400' },
  admin: { label: 'Admin', icon: Shield, color: 'text-rail-purple' },
  member: { label: 'Member', icon: UserIcon, color: 'text-[#A0A0B0]' },
}

interface ProjectOption {
  id: string
  name: string
}

function projectAccessLabel(allProjects: boolean | undefined, projectIds: string[] | undefined): string {
  if (allProjects !== false) return 'All projects'
  const count = projectIds?.length ?? 0
  return count === 1 ? '1 project' : `${count} projects`
}

function ProjectAccessPicker({
  projects,
  allProjects,
  selectedIds,
  loading = false,
  onModeChange,
  onToggleProject,
}: {
  projects: ProjectOption[]
  allProjects: boolean
  selectedIds: string[]
  loading?: boolean
  onModeChange: (all: boolean) => void
  onToggleProject: (projectId: string) => void
}) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Project access">
        {[true, false].map((all) => {
          const selected = allProjects === all
          return (
            <button
              key={String(all)}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onModeChange(all)}
              className={`flex items-start gap-2 p-2.5 rounded-lg border text-left transition-colors ${
                selected
                  ? 'bg-[rgba(139,92,246,0.08)] border-[rgba(139,92,246,0.4)]'
                  : 'bg-[rgba(255,255,255,0.02)] border-[rgba(255,255,255,0.06)] hover:border-[rgba(255,255,255,0.12)]'
              }`}
            >
              <FolderLock size={14} className={`mt-0.5 ${selected ? 'text-rail-purple' : 'text-[#6b6b7b]'}`} />
              <div>
                <div className="text-xs text-white font-medium">{all ? 'All projects' : 'Selected projects'}</div>
                <div className="text-[10px] text-[#6b6b7b] mt-0.5">
                  {all ? 'Full access to everything in this organization' : 'Only the projects you choose below'}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      {!allProjects && (
        <div className="max-h-44 overflow-y-auto rounded-lg border border-[rgba(255,255,255,0.06)] divide-y divide-[rgba(255,255,255,0.05)]">
          {loading ? (
            <div className="p-3 text-[11px] text-[#6b6b7b]">Loading projects...</div>
          ) : projects.length === 0 ? (
            <div className="p-3 text-[11px] text-[#6b6b7b]">No projects in this organization yet.</div>
          ) : (
            projects.map((project) => {
              const checked = selectedIds.includes(project.id)
              return (
                <button
                  key={project.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() => onToggleProject(project.id)}
                  className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-[rgba(255,255,255,0.03)]"
                >
                  <span
                    className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
                      checked
                        ? 'bg-rail-purple border-rail-purple'
                        : 'border-[rgba(255,255,255,0.2)]'
                    }`}
                  >
                    {checked && <Check size={10} className="text-white" />}
                  </span>
                  <span className="text-xs text-white truncate">{project.name}</span>
                </button>
              )
            })
          )}
        </div>
      )}

      {!allProjects && !loading && projects.length > 0 && (
        selectedIds.length === 0 ? (
          <p className="text-[10px] text-amber-300/80">Select at least one project.</p>
        ) : (
          <p className="text-[10px] text-[#6b6b7b]">{selectedIds.length} of {projects.length} selected</p>
        )
      )}
    </div>
  )
}

export default function MembersTab() {
  const orgId = useAuthStore((s) => s.currentOrganizationId)
  const currentOrg = useAuthStore((s) => s.currentOrganization())
  const currentUserRole = currentOrg?.role as Role | undefined
  const canManage = currentUserRole === 'owner' || currentUserRole === 'admin'
  const isOwner = currentUserRole === 'owner'

  const { data: members = [], isLoading: membersLoading } = useOrganizationMembers(orgId)
  const { data: invitations = [], isLoading: invitationsLoading } = useOrganizationInvitations(orgId, { enabled: canManage })
  const { data: projects = [], isLoading: projectsLoading } = useProjects()
  const addMember = useAddOrganizationMember(orgId)
  const updateRole = useUpdateMemberRole(orgId)
  const updateAccess = useUpdateMemberAccess(orgId)
  const removeMember = useRemoveOrganizationMember(orgId)
  const revokeInvitation = useRevokeInvitation(orgId)
  const { copiedKey, copy } = useCopy(2000)

  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<'admin' | 'member'>('member')
  const [inviteAllProjects, setInviteAllProjects] = useState(true)
  const [inviteProjectIds, setInviteProjectIds] = useState<string[]>([])
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null)
  const [lastInviteEmailEnqueued, setLastInviteEmailEnqueued] = useState<boolean>(false)
  const [removeTarget, setRemoveTarget] = useState<{ userId: string; name: string; isYou: boolean } | null>(null)
  const [accessTarget, setAccessTarget] = useState<{ userId: string; name: string } | null>(null)
  const [accessAllProjects, setAccessAllProjects] = useState(true)
  const [accessProjectIds, setAccessProjectIds] = useState<string[]>([])

  if (!orgId) {
    return (
      <div className="max-w-3xl">
        <div className="bg-[rgba(255,255,255,0.02)] border border-[rgba(255,255,255,0.05)] rounded-xl p-8 text-center">
          <Users size={24} className="text-[#6b6b7b] mx-auto mb-2" />
          <p className="text-sm text-[#A0A0B0]">No organization selected</p>
          <p className="text-[11px] text-[#6b6b7b] mt-1">
            Switch to an organization from the Organizations tab to manage its members.
          </p>
        </div>
      </div>
    )
  }

  // Admins run the organization (servers, members, every project), so they can
  // never be scoped to selected projects. The choice only applies to members.
  const inviteScopeAll = inviteRole === 'admin' ? true : inviteAllProjects
  const inviteScopeValid = inviteScopeAll || inviteProjectIds.length > 0

  const handleInvite = () => {
    if (!inviteEmail.trim() || !inviteScopeValid) return
    addMember.mutate(
      {
        email: inviteEmail.trim(),
        role: inviteRole,
        all_projects: inviteScopeAll,
        project_ids: inviteScopeAll ? [] : inviteProjectIds,
      },
      {
        onSuccess: (result) => {
          setInviteEmail('')
          if (result.acceptUrl && !result.existingUser) {
            setLastInviteUrl(result.acceptUrl)
            setLastInviteEmailEnqueued(result.emailEnqueued ?? false)
          } else {
            setInviteOpen(false)
          }
        },
      }
    )
  }

  const closeInviteDialog = () => {
    setInviteOpen(false)
    setLastInviteUrl(null)
    setLastInviteEmailEnqueued(false)
    setInviteEmail('')
    setInviteAllProjects(true)
    setInviteProjectIds([])
  }

  const toggleInviteProject = (projectId: string) => {
    setInviteProjectIds((ids) =>
      ids.includes(projectId) ? ids.filter((id) => id !== projectId) : [...ids, projectId]
    )
  }

  const openAccessDialog = (member: (typeof members)[number]) => {
    setAccessTarget({ userId: member.userId, name: member.user.name })
    setAccessAllProjects(member.allProjects !== false)
    setAccessProjectIds(member.projectIds ?? [])
  }

  const closeAccessDialog = () => {
    setAccessTarget(null)
    setAccessAllProjects(true)
    setAccessProjectIds([])
  }

  const toggleAccessProject = (projectId: string) => {
    setAccessProjectIds((ids) =>
      ids.includes(projectId) ? ids.filter((id) => id !== projectId) : [...ids, projectId]
    )
  }

  const handleSaveAccess = () => {
    if (!accessTarget) return
    if (!accessAllProjects && accessProjectIds.length === 0) {
      toast.error('Select at least one project, or allow all projects')
      return
    }
    updateAccess.mutate(
      {
        userId: accessTarget.userId,
        all_projects: accessAllProjects,
        project_ids: accessAllProjects ? [] : accessProjectIds,
      },
      { onSuccess: closeAccessDialog }
    )
  }

  const handleRoleChange = (userId: string, role: Role) => {
    if (role === 'owner' && !isOwner) {
      toast.error('Only owners can promote members to owner')
      return
    }
    updateRole.mutate({ userId, role })
  }

  const handleRemove = (userId: string, name: string, isYou: boolean) => {
    setRemoveTarget({ userId, name, isYou })
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-medium text-white">Members</h2>
          <p className="text-[11px] text-[#6b6b7b] mt-0.5">
            {canManage ? (
              <>Invite teammates to collaborate on <span className="text-[#A0A0B0]">{currentOrg?.name}</span></>
            ) : (
              <>People with access to <span className="text-[#A0A0B0]">{currentOrg?.name}</span></>
            )}
          </p>
        </div>
        {canManage && (
          <Dialog open={inviteOpen} onOpenChange={(open) => (open ? setInviteOpen(true) : closeInviteDialog())}>
            <DialogTrigger asChild>
              <Button size="sm" className="bg-rail-purple hover:bg-rail-purple/90 text-white text-xs h-8">
                <UserPlus size={14} className="mr-1" />
                Invite Member
              </Button>
            </DialogTrigger>
            <DialogContent className="bg-[#161618] border-[rgba(255,255,255,0.06)] text-[#F0F1F3]">
              <DialogHeader>
                <DialogTitle className="text-sm">
                  {lastInviteUrl ? 'Invitation created' : `Invite to ${currentOrg?.name}`}
                </DialogTitle>
                <DialogDescription className="text-[11px] text-[#6b6b7b]">
                  {lastInviteUrl
                    ? 'Share this link with your teammate. It expires in 7 days.'
                    : 'Enter an email address. If they already have a RailDock account they\'ll be added immediately; otherwise we\'ll create an invitation.'}
                </DialogDescription>
              </DialogHeader>

              {lastInviteUrl ? (
                <div className="py-2 space-y-3">
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-[11px] font-mono text-[#A0A0B0] bg-[rgba(255,255,255,0.03)] rounded px-2 py-2 truncate">
                      {lastInviteUrl}
                    </code>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => copy(lastInviteUrl, 'invite')}
                      className="text-[11px] text-[#A0A0B0] hover:text-white h-8 shrink-0"
                    >
                      {copiedKey === 'invite' ? <><Check size={12} className="mr-1 text-rail-green" /> Copied</> : <><Copy size={12} className="mr-1" /> Copy</>}
                    </Button>
                  </div>
                  {lastInviteEmailEnqueued ? (
                    <p className="text-[10px] text-[#6b6b7b]">
                      We also sent an email with this link.
                    </p>
                  ) : (
                    <p className="text-[10px] text-rail-red">
                      Email delivery is not configured, so the invite was not emailed. Copy and share this link directly.
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-3 py-2">
                  <div>
                    <label className="text-[11px] text-[#A0A0B0] mb-1 block">Email</label>
                    <Input
                      type="email"
                      autoFocus
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="teammate@company.com"
                      className="bg-[rgba(255,255,255,0.04)] border-[rgba(255,255,255,0.08)] text-sm h-9"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[#A0A0B0] mb-1 block">Role</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['member', 'admin'] as const).map((r) => {
                        const info = ROLE_INFO[r]
                        const Icon = info.icon
                        const selected = inviteRole === r
                        return (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setInviteRole(r)}
                            className={`flex items-start gap-2 p-2.5 rounded-lg border text-left transition-colors ${
                              selected
                                ? 'bg-[rgba(139,92,246,0.08)] border-[rgba(139,92,246,0.4)]'
                                : 'bg-[rgba(255,255,255,0.02)] border-[rgba(255,255,255,0.06)] hover:border-[rgba(255,255,255,0.12)]'
                            }`}
                          >
                            <Icon size={14} className={`mt-0.5 ${info.color}`} />
                            <div>
                              <div className="text-xs text-white font-medium">{info.label}</div>
                              <div className="text-[10px] text-[#6b6b7b] mt-0.5">
                                {r === 'admin' ? 'Can manage members and projects' : 'Can deploy and view projects'}
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#A0A0B0] mb-1 block">Project access</span>
                    {inviteRole === 'admin' ? (
                      <p className="text-[10px] text-[#6b6b7b] rounded-lg border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] px-3 py-2">
                        Admins always have access to every project in the organization.
                      </p>
                    ) : (
                      <ProjectAccessPicker
                        projects={projects}
                        allProjects={inviteAllProjects}
                        selectedIds={inviteProjectIds}
                        loading={projectsLoading}
                        onModeChange={setInviteAllProjects}
                        onToggleProject={toggleInviteProject}
                      />
                    )}
                  </div>
                </div>
              )}

              <DialogFooter>
                {lastInviteUrl ? (
                  <Button
                    onClick={closeInviteDialog}
                    className="bg-rail-purple hover:bg-rail-purple/90 text-white text-xs"
                  >
                    Done
                  </Button>
                ) : (
                  <Button
                    onClick={handleInvite}
                    disabled={addMember.isPending || !inviteEmail.trim() || !inviteScopeValid}
                    className="bg-rail-purple hover:bg-rail-purple/90 text-white text-xs"
                  >
                    {addMember.isPending ? 'Sending...' : 'Send Invitation'}
                  </Button>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>

      {/* Active members */}
      {membersLoading ? (
        <div className="text-[11px] text-[#6b6b7b]">Loading members...</div>
      ) : (
        <div className="space-y-2">
          {members.map((m) => {
            const role = m.role as Role
            const info = ROLE_INFO[role]
            const Icon = info.icon
            return (
              <div
                key={m.id}
                className="flex items-center justify-between p-4 rounded-xl border bg-[rgba(255,255,255,0.02)] border-[rgba(255,255,255,0.05)]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[rgba(139,92,246,0.12)] flex items-center justify-center text-rail-purple text-xs font-bold shrink-0">
                    {(m.user.name || m.user.email).slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm text-white font-medium truncate flex items-center gap-2">
                      {m.user.name}
                      {m.isYou && <span className="text-[9px] px-1.5 py-0.5 rounded bg-[rgba(255,255,255,0.06)] text-[#6b6b7b]">You</span>}
                    </div>
                    <div className="text-[11px] text-[#6b6b7b] truncate flex items-center gap-2">
                      <span className="truncate">{m.user.email}</span>
                      {canManage && role === 'member' && (
                        <span className="flex items-center gap-1 shrink-0">
                          <FolderLock size={10} />
                          {projectAccessLabel(m.allProjects, m.projectIds)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {canManage && !m.isYou ? (
                    <Select
                      value={role}
                      onValueChange={(value) => handleRoleChange(m.userId, value as Role)}
                      disabled={updateRole.isPending}
                    >
                      <SelectTrigger className="h-7 px-2 bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)] rounded text-[11px] text-white focus:outline-hidden focus:border-rail-purple">
                        <SelectValue placeholder="Select role" />
                      </SelectTrigger>
                      <SelectContent>
                        {(role === 'owner' || isOwner) && <SelectItem value="owner">Owner</SelectItem>}
                        <SelectItem value="admin">Admin</SelectItem>
                        <SelectItem value="member">Member</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className={`text-[10px] flex items-center gap-1 px-2 py-0.5 rounded ${info.color}`}>
                      <Icon size={10} />
                      {info.label}
                    </span>
                  )}
                  {canManage && !m.isYou && role === 'member' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openAccessDialog(m)}
                      className="text-[#6b6b7b] hover:text-rail-purple h-7 w-7 p-0"
                      title="Manage project access"
                      aria-label={`Manage project access for ${m.user.name}`}
                    >
                      <FolderLock size={13} />
                    </Button>
                  )}
                  {canManage && !m.isYou && role !== 'owner' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemove(m.userId, m.user.name, false)}
                      className="text-[#6b6b7b] hover:text-red-400 h-7 w-7 p-0"
                      title="Remove from organization"
                    >
                      <Trash2 size={13} />
                    </Button>
                  )}
                  {m.isYou && role !== 'owner' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemove(m.userId, m.user.name, true)}
                      className="text-[#6b6b7b] hover:text-red-400 h-7 text-[11px]"
                    >
                      Leave
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Pending invitations */}
      {canManage && (
        <div className="pt-4 border-t border-[rgba(255,255,255,0.05)]">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-medium text-white">Pending Invitations</h3>
              <p className="text-[11px] text-[#6b6b7b] mt-0.5">Invitations awaiting acceptance</p>
            </div>
          </div>

          {invitationsLoading ? (
            <div className="text-[11px] text-[#6b6b7b]">Loading...</div>
          ) : invitations.length === 0 ? (
            <div className="text-[11px] text-[#6b6b7b] bg-[rgba(255,255,255,0.02)] border border-[rgba(255,255,255,0.05)] rounded-lg p-4 text-center">
              <Mail size={18} className="text-[#6b6b7b] mx-auto mb-2" />
              No pending invitations
            </div>
          ) : (
            <div className="space-y-2">
              {invitations.map((inv) => {
                const role = (inv.role as Role) || 'member'
                const info = ROLE_INFO[role]
                const Icon = info.icon
                // A selected invitation can outlive one of its projects. Show
                // how many are still valid so an admin can revoke/re-invite.
                const selectedIds = inv.projectIds ?? []
                const availableIds = projectsLoading
                  ? selectedIds
                  : selectedIds.filter((id) => projects.some((project) => project.id === id))
                const unavailableCount = selectedIds.length - availableIds.length
                return (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between p-3 rounded-xl border bg-[rgba(255,255,255,0.02)] border-[rgba(255,255,255,0.05)]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Mail size={14} className="text-[#6b6b7b] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-sm text-white truncate">{inv.email}</div>
                        <div className="text-[10px] text-[#6b6b7b] flex items-center gap-2">
                          <span className={`flex items-center gap-1 ${info.color}`}>
                            <Icon size={10} />
                            {info.label}
                          </span>
                          {role === 'member' && (
                            <span className="flex items-center gap-1">
                              <FolderLock size={10} />
                              {projectAccessLabel(inv.allProjects, availableIds)}
                              {unavailableCount > 0 && (
                                <span className="text-amber-300/80">· {unavailableCount} unavailable</span>
                              )}
                            </span>
                          )}
                          <span className="flex items-center gap-1">
                            <Clock size={10} />
                            {daysUntilString(inv.expiresAt)}
                          </span>
                          {inv.invitedBy && (
                            <span>by {inv.invitedBy.name}</span>
                          )}
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => revokeInvitation.mutate(inv.id)}
                      disabled={revokeInvitation.isPending}
                      className="text-[#6b6b7b] hover:text-red-400 h-7 w-7 p-0"
                      title="Revoke invitation"
                    >
                      <X size={13} />
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      <Dialog open={accessTarget !== null} onOpenChange={(open) => !open && closeAccessDialog()}>
        <DialogContent className="bg-[#161618] border-[rgba(255,255,255,0.06)] text-[#F0F1F3]">
          <DialogHeader>
            <DialogTitle className="text-sm">Project access for {accessTarget?.name}</DialogTitle>
            <DialogDescription className="text-[11px] text-[#6b6b7b]">
              Choose whether this member sees every project or only the ones you select.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <ProjectAccessPicker
              projects={projects}
              allProjects={accessAllProjects}
              selectedIds={accessProjectIds}
              loading={projectsLoading}
              onModeChange={setAccessAllProjects}
              onToggleProject={toggleAccessProject}
            />
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={closeAccessDialog}
              className="text-[11px] text-[#A0A0B0] hover:text-white"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveAccess}
              disabled={updateAccess.isPending || (!accessAllProjects && accessProjectIds.length === 0)}
              className="bg-rail-purple hover:bg-rail-purple/90 text-white text-xs"
            >
              {updateAccess.isPending ? 'Saving...' : 'Save access'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => !open && setRemoveTarget(null)}
        title={removeTarget?.isYou ? 'Leave this organization?' : 'Remove member?'}
        description={
          removeTarget?.isYou ? (
            <>You will lose access to <span className="font-medium text-white">{currentOrg?.name}</span> and everything in it. An owner can re-invite you later.</>
          ) : (
            <><span className="font-medium text-white">{removeTarget?.name}</span> will lose access to <span className="font-medium text-white">{currentOrg?.name}</span> immediately.</>
          )
        }
        confirmLabel={removeTarget?.isYou ? 'Leave' : 'Remove member'}
        destructive
        pending={removeMember.isPending}
        onConfirm={async () => {
          if (!removeTarget) return
          try {
            await removeMember.mutateAsync(removeTarget.userId)
            setRemoveTarget(null)
          } catch {
            /* surfaced by the mutation hook */
          }
        }}
      />
    </div>
  )
}
