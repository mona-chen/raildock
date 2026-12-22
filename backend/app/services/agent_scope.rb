# Resolves what an agent credential may see.
#
# Shared by the v1 controllers and the MCP toolset so a token's project and
# environment binding is applied identically on both surfaces: an out-of-binding
# id is "not found", never a 403 that confirms it exists.
#
# The membership's project access is applied here too. An agent token acts as
# its owner, so a member who is scoped to selected projects must not be able to
# read or write the rest of the organization through `/api/v1` or `/mcp`.
class AgentScope
  def initialize(organization:, token: nil, user: nil)
    @organization = organization
    @token = token
    @user = user || token&.user
  end

  def projects
    projects = Project.where(organization: organization)
    projects = projects.where(id: accessible_project_ids) if restrict_to_selected_projects?
    projects = projects.where(id: token.project_id) if token&.project_id
    projects
  end

  def services
    services = Service.where(project_id: projects.select(:id))
    services = services.where(environment_id: token.environment_id) if token&.environment_id
    services
  end

  def servers
    Server.where(organization_id: organization.id)
  end

  private

  attr_reader :organization, :token, :user

  def membership
    return @membership if defined?(@membership)

    @membership = user && organization.memberships.find_by(user_id: user.id)
  end

  def restrict_to_selected_projects?
    membership && membership.member? && !membership.all_projects?
  end

  def accessible_project_ids
    membership.project_access_grants.select(:project_id)
  end
end
