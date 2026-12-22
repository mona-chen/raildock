require "rails_helper"

RSpec.describe "Project-scoped member access", type: :request do
  let(:owner) { create(:user) }
  let(:organization) { create(:organization, owner: owner) }
  let!(:owner_membership) { create(:organization_membership, user: owner, organization: organization, role: :owner) }
  let(:granted_project) { create(:project, organization: organization, name: "Granted", server: nil) }
  let(:other_project) { create(:project, organization: organization, name: "Hidden", server: nil) }
  let(:member) { create(:user) }
  let(:member_membership) do
    create(:organization_membership, user: member, organization: organization, role: :member, all_projects: false).tap do |membership|
      membership.grant_projects!([ granted_project.id ])
    end
  end

  def headers(user)
    auth_headers(user).merge("X-Organization-ID" => organization.id.to_s)
  end

  describe "as a scoped member" do
    before do
      member_membership
      granted_project
      other_project
    end

    it "lists only the projects it can access" do
      get "/api/projects", headers: headers(member)

      expect(response).to have_http_status(:ok)
      ids = JSON.parse(response.body).map { |project| project["id"] }
      expect(ids).to include(granted_project.id)
      expect(ids).not_to include(other_project.id)
    end

    it "cannot read a project that was not granted" do
      get "/api/projects/#{other_project.id}", headers: headers(member)
      expect(response).to have_http_status(:not_found)
    end

    it "cannot read a service in a project that was not granted" do
      service = create(:service, project: other_project)

      get "/api/services/#{service.id}", headers: headers(member)
      expect(response).to have_http_status(:forbidden)
    end

    it "can still operate on a granted project" do
      service = create(:service, project: granted_project)

      get "/api/services/#{service.id}", headers: headers(member)
      expect(response).to have_http_status(:ok)
    end

    it "is restricted through the agent API too" do
      token = ApiToken.issue!(
        organization: organization,
        user: member,
        name: "Agent",
        scopes: [ "read" ]
      )

      get "/api/v1/context",
        headers: { "Authorization" => "Bearer #{token.plaintext}", "X-Organization-ID" => organization.id.to_s }

      expect(response).to have_http_status(:ok)
      project_ids = JSON.parse(response.body)["projects"].map { |project| project["id"] }
      expect(project_ids).to include(granted_project.id.to_s)
      expect(project_ids).not_to include(other_project.id.to_s)
    end

    it "does not leak project access to a plain member reading the directory" do
      get "/api/organizations/#{organization.id}/members", headers: headers(member)

      expect(response).to have_http_status(:ok)
      JSON.parse(response.body).each do |entry|
        expect(entry).not_to have_key("allProjects")
        expect(entry).not_to have_key("projectIds")
      end
    end
  end

  describe "member directory" do
    it "shows project access to managers" do
      member_membership

      get "/api/organizations/#{organization.id}/members", headers: headers(owner)

      expect(response).to have_http_status(:ok)
      entry = JSON.parse(response.body).find { |m| m["userId"] == member.id }
      expect(entry["allProjects"]).to be false
      expect(entry["projectIds"]).to eq([ granted_project.id.to_s ])
    end
  end

  describe "invitations" do
    it "stores the selected projects and grants them on acceptance" do
      post "/api/organizations/#{organization.id}/invitations",
        params: { email: "scoped@example.com", role: "member", all_projects: false, project_ids: [ granted_project.id ] },
        headers: headers(owner)

      expect(response).to have_http_status(:created)
      invitation = OrganizationInvitation.find_by!(email: "scoped@example.com")
      expect(invitation).not_to be_all_projects
      expect(invitation.granted_project_ids).to eq([ granted_project.id.to_s ])

      post "/api/invitations/#{invitation.token}/accept",
        params: { name: "Scoped", password: "supersecret" }

      expect(response).to have_http_status(:ok)
      membership = OrganizationMembership.find_by!(user: User.find_by!(email: "scoped@example.com"), organization: organization)
      expect(membership).not_to be_all_projects
      expect(membership.explicit_project_ids).to eq([ granted_project.id.to_s ])
      expect(membership.can_access_project?(granted_project)).to be true
      expect(membership.can_access_project?(other_project)).to be false
    end

    it "rejects a selected invitation without any projects" do
      post "/api/organizations/#{organization.id}/invitations",
        params: { email: "nobody@example.com", role: "member", all_projects: false, project_ids: [] },
        headers: headers(owner)

      expect(response).to have_http_status(:unprocessable_entity)
    end

    it "forces full access for an admin invitation" do
      post "/api/organizations/#{organization.id}/invitations",
        params: { email: "boss@example.com", role: "admin", all_projects: false, project_ids: [ granted_project.id ] },
        headers: headers(owner)

      expect(response).to have_http_status(:created)
      invitation = OrganizationInvitation.find_by!(email: "boss@example.com")
      expect(invitation).to be_all_projects
      expect(invitation.granted_project_ids).to eq([])
    end

    it "refuses to accept a selected invitation whose projects no longer exist" do
      invitation = OrganizationInvitation.create!(
        organization: organization,
        invited_by: owner,
        email: "late@example.com",
        role: "member",
        all_projects: false,
        project_ids: [ granted_project.id ]
      )
      granted_project.destroy_with_resources!(confirmed: true)

      post "/api/invitations/#{invitation.token}/accept",
        params: { name: "Late", password: "supersecret" }

      expect(response).to have_http_status(:unprocessable_entity)
      expect(JSON.parse(response.body)["code"]).to eq("projects_unavailable")
      expect(User.find_by(email: "late@example.com")).to be_nil
    end
  end

  describe "adding an existing user" do
    it "creates a scoped membership with the chosen projects" do
      post "/api/organizations/#{organization.id}/members",
        params: { email: member.email, role: "member", all_projects: false, project_ids: [ granted_project.id ] },
        headers: headers(owner)

      expect(response).to have_http_status(:created)
      membership = OrganizationMembership.find_by!(user: member, organization: organization)
      expect(membership).not_to be_all_projects
      expect(membership.explicit_project_ids).to eq([ granted_project.id.to_s ])
      expect(membership.can_access_project?(other_project)).to be false
    end
  end

  describe "editing a member's access" do
    it "moves a member from all projects to selected and back" do
      membership = create(:organization_membership, user: member, organization: organization, role: :member)

      patch "/api/organizations/#{organization.id}/members/#{member.id}",
        params: { all_projects: false, project_ids: [ other_project.id ] },
        headers: headers(owner)

      expect(response).to have_http_status(:ok)
      membership.reload
      expect(membership).not_to be_all_projects
      expect(membership.explicit_project_ids).to eq([ other_project.id.to_s ])

      patch "/api/organizations/#{organization.id}/members/#{member.id}",
        params: { all_projects: true },
        headers: headers(owner)

      expect(response).to have_http_status(:ok)
      expect(membership.reload).to be_all_projects
    end

    it "treats a project_ids-only edit as selected access" do
      membership = create(:organization_membership, user: member, organization: organization, role: :member)

      patch "/api/organizations/#{organization.id}/members/#{member.id}",
        params: { project_ids: [ granted_project.id ] },
        headers: headers(owner)

      expect(response).to have_http_status(:ok)
      membership.reload
      expect(membership).not_to be_all_projects
      expect(membership.explicit_project_ids).to eq([ granted_project.id.to_s ])
    end

    it "refuses an empty selection" do
      create(:organization_membership, user: member, organization: organization, role: :member)

      patch "/api/organizations/#{organization.id}/members/#{member.id}",
        params: { all_projects: false, project_ids: [] },
        headers: headers(owner)

      expect(response).to have_http_status(:unprocessable_entity)
    end

    it "forces full access when a member is promoted to admin" do
      create(:organization_membership, user: member, organization: organization, role: :member, all_projects: false)

      patch "/api/organizations/#{organization.id}/members/#{member.id}",
        params: { role: "admin" },
        headers: headers(owner)

      expect(response).to have_http_status(:ok)
      membership = OrganizationMembership.find_by!(user: member, organization: organization)
      expect(membership.role).to eq("admin")
      expect(membership).to be_all_projects
    end
  end
end
