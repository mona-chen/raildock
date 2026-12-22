FactoryBot.define do
  factory :project_access_grant do
    association :organization_membership
    association :project
  end
end
