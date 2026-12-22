class OrganizationInvitation < ApplicationRecord
  ROLES = %w[member admin].freeze
  EXPIRY = 7.days

  belongs_to :organization
  belongs_to :invited_by, class_name: "User"
  belongs_to :user, optional: true

  validates :email, presence: true, format: { with: URI::MailTo::EMAIL_REGEXP }
  validates :role, inclusion: { in: ROLES }
  validates :token, presence: true, uniqueness: true
  validates :project_ids, presence: { message: "must include at least one project" }, unless: :all_projects?
  validate :not_already_a_member, on: :create
  validate :project_ids_belong_to_organization

  before_validation :generate_token, on: :create
  before_validation :set_expiry, on: :create
  before_validation :normalize_project_ids
  before_validation :keep_full_access_for_privileged_roles

  scope :pending, -> { where(accepted_at: nil).where("expires_at > ?", Time.current) }
  scope :for_email, ->(email) { where("LOWER(email) = ?", email.to_s.downcase) }

  def accepted?
    accepted_at.present?
  end

  def expired?
    expires_at <= Time.current
  end

  def pending?
    !accepted? && !expired?
  end

  # Mirrors OrganizationMembership#project_access.
  def project_access
    all_projects? ? "all" : "selected"
  end

  def granted_project_ids
    Array(project_ids).map(&:to_s)
  end

  def as_json(options = {})
    super(options.reverse_merge(
      only: [ :id, :email, :role, :token, :expires_at, :accepted_at, :created_at, :all_projects ],
      include: { invited_by: { only: [ :id, :name, :email ] } }
    )).merge("project_ids" => granted_project_ids)
  end

  private

  def generate_token
    self.token ||= SecureRandom.urlsafe_base64(32)
  end

  def set_expiry
    self.expires_at ||= EXPIRY.from_now
  end

  # Only `member` invitations can be scoped to selected projects; admins always
  # get the whole organization.
  def keep_full_access_for_privileged_roles
    return if role == "member"

    self.all_projects = true
    self.project_ids = []
  end

  def normalize_project_ids
    self.project_ids = Array(project_ids).filter_map do |id|
      Integer(id.to_s, exception: false)
    end.uniq
  end

  def project_ids_belong_to_organization
    return if all_projects?
    return unless organization

    unknown = Array(project_ids) - organization.projects.pluck(:id)
    if unknown.any?
      errors.add(:project_ids, "include projects outside this organization")
    end
  end

  def not_already_a_member
    return unless organization && email.present?
    return unless organization.users.where("LOWER(users.email) = ?", email.downcase).exists?

    errors.add(:email, "is already a member of this organization")
  end
end
