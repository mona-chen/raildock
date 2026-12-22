require "rails_helper"

RSpec.describe OrganizationMembership, type: :model do
  let(:org) { create(:organization) }
  let(:user) { create(:user) }
  let(:project) { create(:project, organization: org) }
  let(:other_project) { create(:project, organization: org) }

  describe "project access" do
    it "defaults to every project" do
      membership = create(:organization_membership, user: user, organization: org, role: :member)

      expect(membership).to be_all_projects
      expect(membership.project_access).to eq("all")
      expect(membership.can_access_project?(project)).to be true
    end

    it "limits a selected member to the granted projects" do
      membership = create(:organization_membership, user: user, organization: org, role: :member, all_projects: false)
      membership.grant_projects!([ project.id ])

      expect(membership.project_access).to eq("selected")
      expect(membership.can_access_project?(project)).to be true
      expect(membership.can_access_project?(other_project)).to be false
      expect(membership.explicit_project_ids).to eq([ project.id.to_s ])
    end

    it "replaces grants instead of appending" do
      membership = create(:organization_membership, user: user, organization: org, role: :member, all_projects: false)
      membership.grant_projects!([ project.id ])
      membership.grant_projects!([ other_project.id ])

      expect(membership.explicit_project_ids).to eq([ other_project.id.to_s ])
    end

    it "ignores projects from another organization" do
      foreign_project = create(:project)
      membership = create(:organization_membership, user: user, organization: org, role: :member, all_projects: false)
      membership.grant_projects!([ foreign_project.id ])

      expect(membership.explicit_project_ids).to eq([])
    end

    it "always gives admins and owners full access" do
      admin = create(:organization_membership, user: user, organization: org, role: :admin, all_projects: false)
      owner = create(:organization_membership, user: create(:user), organization: org, role: :owner, all_projects: false)

      expect(admin.reload.all_projects).to be true
      expect(owner.reload.all_projects).to be true
      expect(admin.can_access_project?(project)).to be true
    end

    it "drops explicit grants when a scoped member is promoted" do
      membership = create(:organization_membership, user: user, organization: org, role: :member, all_projects: false)
      membership.grant_projects!([ project.id ])

      membership.update!(role: :admin)

      expect(membership.reload).to be_all_projects
      expect(membership.explicit_project_ids).to eq([])
    end
  end
end
