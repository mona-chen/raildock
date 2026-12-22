require "rails_helper"

RSpec.describe SslStatusChecker do
  let(:host_engine) { instance_double(HostEngine) }
  let(:trusted) { "notAfter=Mar 22 10:00:00 2027 GMT\nissuer=C = US, O = Let's Encrypt\nVerify return code: 0 (ok)\n" }
  let(:default_cert) { "notAfter=Dec 22 10:00:00 2027 GMT\nissuer=CN = TRAEFIK DEFAULT CERT\nVerify return code: 18 (self-signed certificate)\n" }

  before { allow(CloudflareDetector).to receive(:cloudflare?).and_return(false) }

  def check(domain, output)
    allow(host_engine).to receive(:run).and_return(success: true, output: output)
    described_class.new(host_engine).check(domain)
    domain
  end

  it "marks a trusted certificate active" do
    domain = check(create(:domain, ssl: true, ssl_status: "pending"), trusted)

    expect(domain).to have_attributes(ssl_status: "active", ssl_expires_at: Time.utc(2027, 3, 22, 10))
  end

  it "does not accept Traefik's default certificate" do
    expect(check(create(:domain, ssl: true, ssl_status: "pending"), default_cert).ssl_status).to eq("pending")
  end

  it "fails an old domain even when it was checked moments ago" do
    domain = create(:domain, ssl: true, ssl_status: "pending", created_at: 1.hour.ago, ssl_checked_at: 1.minute.ago)

    expect(check(domain, default_cert).ssl_status).to eq("failed")
  end

  it "checks a wildcard through a name underneath it and explains a failure" do
    domain = create(:domain, hostname: "*.pages.example.com", ssl: true, challenge_type: "dns", created_at: 1.hour.ago)

    check(domain, default_cert)

    expect(host_engine).to have_received(:run).with(a_string_including("-servername raildock-check.pages.example.com"))
    expect(domain.ssl_status_message).to include("DNS-01")
  end
end
