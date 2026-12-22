# Gives one organization membership access to one project.
#
# Only a `member` role can be scoped; owners and admins always see every project
# in the organization, so a grant on an elevated membership is ignored. Grants
# are deleted together with either side: `dependent: :destroy` on the
# membership's `project_access_grants`, and on `Project`, so a destroyed project
# can never leave a membership pointing at a dead id.
class ProjectAccessGrant < ApplicationRecord
  belongs_to :organization_membership
  belongs_to :project

  validates :project_id, uniqueness: { scope: :organization_membership_id }
  validate :project_belongs_to_membership_organization

  private

  def project_belongs_to_membership_organization
    return unless project && organization_membership

    if project.organization_id != organization_membership.organization_id
      errors.add(:project, "must belong to the organization")
    end
  end
end
