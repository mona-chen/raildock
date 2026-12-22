require "rails_helper"

RSpec.describe DomainSync do
  let(:proxy_mode) { "external" }
  let(:server) { create(:server, proxy_mode: proxy_mode, external_proxy_network: "coolify") }
  let(:service) { create(:service, project: create(:project, server: server)) }
  let(:engine) { instance_double(DokkuEngine) }
  let(:ok) { { success: true, output: "" } }
  let(:configurator) { instance_double(ExternalProxyConfigurator, apply!: { success: true }) }
  let(:routed) { [] }

  subject(:sync) { described_class.new(service, engine: engine) }

  before do
    allow(server).to receive(:ssh_key).and_return("key")
    allow(sync).to receive(:server).and_return(server)
    allow(engine).to receive(:with_session) { |&block| block.call }
    allow(engine).to receive_messages(domain_add: ok, domain_remove: ok, ps_rebuild: ok, ports_set: ok, run: ok)
    allow(HostEngine).to receive(:new).and_return(instance_double(HostEngine).tap { |host| allow(host).to receive(:with_session) { |&block| block.call } })
    allow(ExternalProxyConfigurator).to receive(:new) do |*, domains:|
      routed.replace(domains.map(&:hostname))
      configurator
    end
  end

  let!(:base) { create(:domain, service: service, hostname: "pages.example.com", ssl: true) }

  context "with an external proxy" do
    it "routes a wildcard without using Dokku's own Traefik" do
      wildcard = create(:domain, service: service, hostname: "*.pages.example.com", ssl: true)

      expect(sync.add(wildcard)).to be_success
      expect(routed).to contain_exactly("pages.example.com", "*.pages.example.com")
      expect(engine).not_to have_received(:domain_add)
      expect(engine).not_to have_received(:run)
    end

    it "stops routing a removed domain even though its row still exists" do
      wildcard = create(:domain, service: service, hostname: "*.pages.example.com", ssl: true)

      expect(sync.remove(wildcard)).to be_success
      expect(routed).to eq([ "pages.example.com" ])
    end

    it "routes the new hostname of an unsaved edit" do
      base.hostname = "sites.example.com"

      expect(sync.replace(base, previous_hostname: "pages.example.com")).to be_success
      expect(routed).to eq([ "sites.example.com" ])
    end

    it "restores the saved hostname when an edit is reverted" do
      base.hostname = "sites.example.com"
      restored = service.domains.new(hostname: "pages.example.com", port: 443, ssl: true)

      expect(sync.replace(restored, previous_hostname: "sites.example.com")).to be_success
      expect(routed).to eq([ "pages.example.com" ])
    end
  end

  context "with Dokku's own Traefik" do
    let(:proxy_mode) { "managed" }

    it "removes only the wildcard's labels, not the base hostname's" do
      app = service.dokku_app_name
      wildcard = create(:domain, service: service, hostname: "*.pages.example.com", ssl: true)
      allow(engine).to receive(:traefik_show_config).and_return(success: true, output: <<~LABELS)
        traefik.http.routers.#{app}-pages-example-com-http.rule=Host(`pages.example.com`)
        traefik.http.routers.#{app}-wildcard--pages-example-com-http.rule=HostRegexp(`x`)
      LABELS

      sync.remove(wildcard)

      expect(engine).to have_received(:run).once.with(a_string_including("wildcard--pages-example-com-http.rule"))
    end
  end
end
