require "rails_helper"

RSpec.describe "Project-scoped access to live channels", type: :channel do
  let(:organization) { create(:organization) }
  let(:member) { create(:user) }
  let(:granted) { create(:project, organization: organization) }
  let(:hidden) { create(:project, organization: organization) }
  let!(:membership) { create(:organization_membership, user: member, organization: organization, role: :member, all_projects: false) }

  before do
    membership.grant_projects!([ granted.id ])
    allow_any_instance_of(LogsChannel).to receive(:start_log_stream)
    stub_connection current_user: member
  end

  def params_for(channel, project)
    channel == ProjectChannel ? { project_id: project.id } : { service_id: create(:service, project: project).id }
  end

  [ LogsChannel, DeploymentsChannel, ProjectChannel ].each do |channel|
    describe channel, type: :channel do
      it "allows a granted project and rejects a hidden one" do
        subscribe(params_for(channel, granted))
        expect(subscription).to be_confirmed

        subscribe(params_for(channel, hidden))
        expect(subscription).to be_rejected
      end
    end
  end
end
