module Api
  class OrganizationMembersController < BaseController
    include ProjectAccessParams

    before_action :set_organization
    before_action :set_membership, only: [ :update, :destroy ]
    before_action :require_admin!, only: [ :create, :update ]

    def index
      authorize_organization_access!(@organization)
      return if performed?
      memberships = @organization.memberships.includes(:user, :project_access_grants).order(:created_at)
      render json: memberships.map { |m| serialize(m) }
    end

    def create
      if params[:role] == "owner" && !current_membership.owner?
        raise ApplicationController::AuthorizationDenied
      end
      email = params[:email].to_s.downcase.strip
      user = User.find_by("LOWER(email) = ?", email)
      role = params[:role].presence || "member"

      access = normalized_project_access(role: role)
      return if performed?

      # If the user does not exist yet, create an invitation instead so admins
      # can onboard teammates without leaving the app.
      unless user
        invitation = OrganizationInvitation.new(
          organization: @organization,
          invited_by: current_user,
          email: email,
          role: role,
          all_projects: access[:all_projects],
          project_ids: access[:project_ids]
        )
        if invitation.save
          email_enqueued = deliver_invitation_email(invitation)
          render json: {
            invitation: invitation.as_json(include: { invited_by: { only: [ :id, :name, :email ] } }),
            accept_url: accept_url_for(invitation),
            existing_user: false,
            email_enqueued: email_enqueued
          }, status: :created
        else
          render json: { error: invitation.errors.full_messages.join(", ") },
                 status: :unprocessable_entity
        end
        return
      end

      if @organization.users.include?(user)
        return render json: { error: "User is already a member" }, status: :unprocessable_entity
      end

      membership = OrganizationMembership.new(
        user: user,
        organization: @organization,
        role: role,
        all_projects: access[:all_projects]
      )
      if membership.save
        membership.grant_projects!(access[:project_ids]) unless membership.all_projects?
        render json: serialize(membership), status: :created
      else
        render json: { error: membership.errors.full_messages.join(", ") },
               status: :unprocessable_entity
      end
    end

    def update
      unless @membership
        return render json: { error: "Membership not found" }, status: :not_found
      end

      requested_role = params[:role].presence

      # Cannot change owner's role unless you're the owner
      if @membership.owner? && !current_membership.owner?
        return render json: { error: "Only owners can change owner roles" }, status: :forbidden
      end

      # Cannot promote someone to owner unless you're an owner
      if requested_role == "owner" && !current_membership.owner?
        return render json: { error: "Only owners can promote to owner" }, status: :forbidden
      end

      # Organizations must always have at least one owner
      if @membership.owner? && requested_role.present? && requested_role != "owner" &&
         @organization.memberships.where(role: :owner).count <= 1
        return render json: { error: "Cannot demote the last owner" }, status: :unprocessable_entity
      end

      attrs = {}
      attrs[:role] = requested_role if requested_role

      access = nil
      if project_access_requested?
        access = normalized_project_access(role: requested_role || @membership.role)
        return if performed?
        attrs[:all_projects] = access[:all_projects]
      end

      if @membership.update(attrs)
        @membership.grant_projects!(access[:project_ids]) if access
        render json: serialize(@membership)
      else
        render json: { errors: @membership.errors.full_messages }, status: :unprocessable_entity
      end
    end

    def destroy
      unless @membership
        return render json: { error: "Membership not found" }, status: :not_found
      end

      # Cannot remove owner
      if @membership.owner?
        return render json: { error: "Cannot remove organization owner" }, status: :forbidden
      end

      # Members can only remove themselves; admins can remove members
      if @membership.user != current_user && !current_membership.admin? && !current_membership.owner?
        return render json: { error: "Forbidden" }, status: :forbidden
      end

      @membership.destroy
      head :no_content
    end

    private

    def set_organization
      @organization = Organization.find(params[:organization_id])
      authorize_organization_access!(@organization)
    end

    def set_membership
      @membership = @organization.memberships.find_by(user_id: params[:id])
    end

    def require_admin!
      authorize_organization_access!(@organization)
      return if performed?
      unless current_membership&.admin? || current_membership&.owner?
        render json: { error: "Admin access required" }, status: :forbidden
      end
    end

    def current_membership
      @current_membership ||= @organization.memberships.find_by(user: current_user)
    end

    def serialize(membership)
      payload = {
        id: membership.id,
        userId: membership.user_id,
        role: membership.role,
        user: membership.user.as_json(only: [ :id, :name, :email ]),
        createdAt: membership.created_at,
        isYou: membership.user_id == current_user.id
      }

      # Project access is a member-management detail. A plain member reading the
      # directory must not learn which projects their teammates can see, or even
      # how many projects exist outside their own scope.
      return payload unless can_manage_members?

      payload.merge(
        allProjects: membership.all_projects?,
        projectAccess: membership.project_access,
        projectIds: membership.all_projects? ? [] : membership.explicit_project_ids
      )
    end

    def can_manage_members?
      current_membership&.admin? || current_membership&.owner?
    end

    def accept_url_for(invitation)
      base = Rails.application.config.x.app_url.presence ||
        "#{request.protocol}#{request.host_with_port}"
      "#{base}/invitations/#{invitation.token}"
    end

    def deliver_invitation_email(invitation)
      return false unless mailer_configured?

      OrganizationMailer.invitation_email(invitation).deliver_later
      true
    rescue ApplicationController::AuthorizationDenied, ServiceOperationLock::Busy
      raise
    rescue => e
      Rails.logger.error("[Invitation] Failed to enqueue email to #{invitation.email}: #{e.message}")
      false
    end

    def mailer_configured?
      # The SmtpService switches ActiveMailer to :smtp when DB or env SMTP is configured.
      # Only enqueue real email when we have a real delivery backend.
      ActionMailer::Base.delivery_method == :smtp
    end
  end
end
