require "rails_helper"

RSpec.describe OrganizationMailer, type: :mailer do
  let(:organization) { create(:organization) }
  let(:invitation) { create(:organization_invitation, organization: organization) }

  it "tells an all-projects invitee they will see every project" do
    mail = described_class.invitation_email(invitation)

    expect(mail.body.encoded).to include("every project in this organization")
  end

  it "names the selected projects for a scoped invitation" do
    project = create(:project, organization: organization, name: "Billing API", server: nil)
    invitation.update!(role: "member", all_projects: false, project_ids: [ project.id ])

    mail = described_class.invitation_email(invitation)

    expect(mail.body.encoded).to include("Billing API")
    expect(mail.body.encoded).not_to include("every project in this organization")
  end

  it "explains when the selected projects no longer exist" do
    project = create(:project, organization: organization, name: "Gone", server: nil)
    invitation.update!(role: "member", all_projects: false, project_ids: [ project.id ])
    project.destroy_with_resources!(confirmed: true)

    mail = described_class.invitation_email(invitation)

    expect(mail.body.encoded).to include("no longer available")
  end
end
