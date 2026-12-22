# Shared parsing for the "all projects" / "selected projects" choice made when
# inviting a member or editing an existing one.
#
# The dashboard sends snake_case (`all_projects`, `project_ids`); the camelCase
# aliases are accepted too so an agent or a hand-written client does not have
# its choice silently dropped.
module ProjectAccessParams
  extend ActiveSupport::Concern

  private

  def project_access_requested?
    params.key?(:all_projects) || params.key?(:allProjects) ||
      params.key?(:project_ids) || params.key?(:projectIds)
  end

  def project_ids_supplied?
    params.key?(:project_ids) || params.key?(:projectIds)
  end

  def requested_all_projects(default: true)
    raw =
      if params.key?(:all_projects)
        params[:all_projects]
      elsif params.key?(:allProjects)
        params[:allProjects]
      else
        default
      end
    ActiveModel::Type::Boolean.new.cast(raw)
  end

  def requested_project_ids
    raw = params[:project_ids].presence || params[:projectIds]
    Array(raw).map(&:to_s).reject(&:blank?).uniq
  end

  # Normalizes the request into `{ all_projects:, project_ids: }`. Returns nil
  # after rendering a 422 when the selection is not usable. Admins and owners
  # always keep full access, so their selection is ignored rather than rejected.
  #
  # A request that names projects but omits `all_projects` is a "selected"
  # request, not a full-access one — otherwise a client that only sends
  # `project_ids` would silently be granted every project.
  def normalized_project_access(role:, default_all: nil)
    return { all_projects: true, project_ids: [] } unless role.to_s == "member"

    default_all = !project_ids_supplied? if default_all.nil?
    all_projects = requested_all_projects(default: default_all)
    project_ids = requested_project_ids

    if !all_projects && project_ids.empty?
      render json: {
        error: "Select at least one project, or allow all projects",
        code: "projects_required"
      }, status: :unprocessable_entity
      return
    end

    unless all_projects
      known = @organization.projects.where(id: project_ids).pluck(:id).map(&:to_s)
      unknown = project_ids - known
      if unknown.any?
        render json: {
          error: "Unknown project ids: #{unknown.join(', ')}",
          code: "unknown_projects"
        }, status: :unprocessable_entity
        return
      end
    end

    { all_projects: all_projects, project_ids: all_projects ? [] : project_ids }
  end
end
