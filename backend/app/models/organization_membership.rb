class OrganizationMembership < ApplicationRecord
  belongs_to :user
  belongs_to :organization

  has_many :project_access_grants, dependent: :destroy
  has_many :granted_projects, through: :project_access_grants, source: :project

  enum :role, { member: 0, admin: 1, owner: 2 }

  validates :role, presence: true
  validates :user_id, uniqueness: { scope: :organization_id }

  # Admins and owners need the whole organization to do their job (servers,
  # members, every project), so they can never be project-scoped. Only `member`
  # can be restricted to selected projects.
  before_validation :keep_full_access_for_privileged_roles
  # Keep the invariant that a full-access membership carries no explicit grants,
  # even when a role change forces full access without touching `project_ids`.
  after_save :clear_grants_for_full_access, if: :all_projects?

  # "all" when the membership sees every project, "selected" when it is limited
  # to the projects in `project_access_grants`.
  def project_access
    all_projects? ? "all" : "selected"
  end

  # The explicitly granted projects, as strings (the frontend compares ids as
  # strings). Empty for a full-access membership.
  def explicit_project_ids
    project_access_grants.pluck(:project_id).map(&:to_s)
  end

  # The single source of truth every authorization path uses.
  def can_access_project?(project)
    return false if project.nil?
    return false unless organization_id.present? && project.organization_id == organization_id
    return true if all_projects? || admin? || owner?

    project_access_grants.exists?(project_id: project.id)
  end

  # Replaces the membership's project grants with exactly `project_ids`,
  # ignoring ids outside the organization. Callers must have set `all_projects`
  # first; a full-access membership keeps no explicit grants.
  def grant_projects!(project_ids)
    ids = all_projects? ? [] : organization.projects.where(id: Array(project_ids)).pluck(:id)
    transaction do
      project_access_grants.where.not(project_id: ids).delete_all
      existing = project_access_grants.pluck(:project_id)
      (ids - existing).each { |project_id| project_access_grants.create!(project_id: project_id) }
    end
  end

  private

  def keep_full_access_for_privileged_roles
    self.all_projects = true if admin? || owner?
  end

  def clear_grants_for_full_access
    project_access_grants.delete_all
  end
end
