module Api
  class OrganizationInvitationsController < BaseController
    include ProjectAccessParams

    before_action :set_organization
    before_action :authorize_action!

    def index
      invitations = @organization.invitations
        .where(accepted_at: nil)
        .order(created_at: :desc)
      render json: invitations.as_json(include: { invited_by: { only: [ :id, :name, :email ] } })
    end

    def create
      email = params[:email].to_s.downcase.strip
      role  = params[:role].presence || "member"

      unless OrganizationInvitation::ROLES.include?(role)
        return render json: { error: "Invalid role" }, status: :unprocessable_entity
      end

      access = normalized_project_access(role: role)
      return if performed?

      existing_user = User.find_by("LOWER(email) = ?", email)
      if existing_user && @organization.users.include?(existing_user)
        return render json: { error: "User is already a member of this organization" },
                      status: :unprocessable_entity
      end

      invitation = OrganizationInvitation.new(
        organization: @organization,
        invited_by: current_user,
        email: email,
        role: role,
        all_projects: access[:all_projects],
        project_ids: access[:project_ids]
      )

      if existing_user
        invitation.user = existing_user
      end

      if invitation.save
        email_enqueued = deliver_invitation(invitation, existing_user)
        render json: invitation_payload(invitation, existing_user: existing_user, email_enqueued: email_enqueued),
               status: :created
      else
        render json: { error: invitation.errors.full_messages.join(", ") },
               status: :unprocessable_entity
      end
    end

    def destroy
      invitation = @organization.invitations.find(params[:id])
      invitation.destroy
      head :no_content
    end

    private

    def set_organization
      @organization = Organization.find(params[:organization_id])
    end

    def authorize_action!
      authorize_organization_access!(@organization)
      return if performed?

      unless current_user_membership&.admin? || current_user_membership&.owner?
        render json: { error: "Admin access required" }, status: :forbidden
      end
    end

    def current_user_membership
      @current_user_membership ||= @organization.memberships.find_by(user: current_user)
    end

    def deliver_invitation(invitation, existing_user)
      return false unless mailer_configured?

      OrganizationMailer.invitation_email(invitation).deliver_later
      Rails.logger.info(
        "[Invitation] #{invitation.email} invited to org=#{@organization.id} " \
        "by user=#{current_user.id} role=#{invitation.role} existing=#{existing_user.present?}"
      )
      true
    rescue ApplicationController::AuthorizationDenied, ServiceOperationLock::Busy
      raise
    rescue => e
      Rails.logger.error("[Invitation] Failed to enqueue mailer: #{e.message}")
      false
    end

    def mailer_configured?
      ActionMailer::Base.delivery_method == :smtp
    end

    def invitation_payload(invitation, existing_user:, email_enqueued: false)
      base = invitation.as_json(include: { invited_by: { only: [ :id, :name, :email ] } })
      base.merge(
        "accept_url" => accept_url_for(invitation),
        "existing_user" => existing_user.present?,
        "email_enqueued" => email_enqueued
      )
    end

    def accept_url_for(invitation)
      base = Rails.application.config.x.app_url.presence ||
        "#{request.protocol}#{request.host_with_port}"
      "#{base}/invitations/#{invitation.token}"
    end
  end
end
