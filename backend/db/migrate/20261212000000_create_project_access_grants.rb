class CreateProjectAccessGrants < ActiveRecord::Migration[8.1]
  def change
    # `all_projects` is the default so every existing membership keeps the
    # access it had before project-scoped access existed.
    add_column :organization_memberships, :all_projects, :boolean, null: false, default: true

    # An invitation carries the intended access before the membership exists.
    add_column :organization_invitations, :all_projects, :boolean, null: false, default: true
    add_column :organization_invitations, :project_ids, :jsonb, null: false, default: []

    create_table :project_access_grants do |t|
      t.references :organization_membership, null: false, foreign_key: true
      t.references :project, null: false, foreign_key: true
      t.timestamps
    end

    add_index :project_access_grants,
      [ :organization_membership_id, :project_id ],
      unique: true,
      name: "index_project_access_grants_on_membership_and_project"
  end
end
