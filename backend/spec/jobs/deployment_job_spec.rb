require "rails_helper"

RSpec.describe DeploymentJob, type: :job do
  let!(:server) { create(:server) }
  let!(:project) { create(:project, server: server) }
  let!(:service) do
    create(
      :service,
      project: project,
      branch: "main",
      config: config,
      status: :stopped,
      git_repo: "https://github.com/example/repo.git"
    )
  end
  let!(:deployment) do
    create(:deployment, service: service, status: :pending, branch: "feature", commit_sha: nil)
  end

  let(:config) do
    {
      "nginx" => {
        "clientMaxBodySize" => "50m",
        "readTimeout" => "60s",
        "keepaliveTimeout" => "75s"
      },
      "proxy" => { "enabled" => true, "proxyType" => "nginx" },
      "dockerOptions" => [
        { "phase" => "deploy", "option" => "--restart=on-failure" }
      ],
      "resourceLimits" => [
        { "processType" => "web", "memory" => "512", "cpu" => "1", "nvidiaGpu" => "1" }
      ]
    }
  end

  let(:engine) { instance_double(DokkuEngine) }
  let(:host_engine) { instance_double(HostEngine) }
  let(:network_manager) do
    instance_double(
      ProjectNetworkManager,
      configure_attach_networks: { success: true, output: "" },
      connect_service: { success: true, output: "" },
      connect_to_post_deploy_networks: { success: true, output: "", connected: [] },
      ensure_linked_aliases: { success: true, output: "" },
      inject_internal_hostnames: { success: true, output: "" }
    )
  end

  before do
    create_list(:environment_variable, 2, service: service)
    create_list(:domain, 2, service: service)
    create(:storage_mount, service: service, host_path: "/var/lib/dokku/data/storage/mount-a")
    create(:storage_mount, service: service, host_path: "/var/lib/dokku/data/storage/mount-b")
    create(:process_type, service: service, name: "web", quantity: 2)
    create(:process_type, service: service, name: "worker", quantity: 1)

    allow(DokkuEngine).to receive(:new).with(server).and_return(engine)
    allow(HostEngine).to receive(:new).with(server).and_return(host_engine)
    allow(ProjectNetworkManager).to receive(:new).with(project, engine).and_return(network_manager)
    allow(ManagedAppJson).to receive(:new).with(service, host_engine).and_return(instance_double(ManagedAppJson, apply!: { success: true }))
    allow(DeploymentArtifact).to receive(:new).and_return(instance_double(DeploymentArtifact, capture: true, available?: true))
    allow(DeploymentsChannel).to receive(:broadcast_to)

    allow(engine).to receive(:with_session).and_yield
    allow(host_engine).to receive(:with_session).and_yield
    allow(host_engine).to receive(:builder_available?).and_return(true)
    allow(host_engine).to receive(:dokku_container_name).and_return(nil)
    allow(host_engine).to receive(:run).and_return({ success: false, output: "" })
    allow(host_engine).to receive(:docker_inspect).and_return({ success: false, output: "" })
    allow(host_engine).to receive(:prune_exited_containers_for_app).and_return({ success: true, removed: 0 })
    allow(engine).to receive(:config_export_json).and_return({ success: true, output: "{}" })
    allow(engine).to receive(:app_exists?).and_return(true)
    allow(engine).to receive(:app_create).and_return({ success: true, output: "" })
    allow(DokkuEngine).to receive(:new).and_return(engine)
    allow(engine).to receive(:config_replace_all).and_return({ success: true, output: "" })
    allow(engine).to receive(:domain_add).and_return({ success: true, output: "" })
    allow(engine).to receive(:domain_set).and_return({ success: true, output: "" })
    allow(engine).to receive(:storage_mount).and_return({ success: true, output: "" })
    allow(engine).to receive(:nginx_set).and_return({ success: true, output: "" })
    allow(engine).to receive(:proxy_set).and_return({ success: true, output: "" })
    allow(engine).to receive(:proxy_enable).and_return({ success: true, output: "" })
    allow(engine).to receive(:proxy_disable).and_return({ success: true, output: "" })
    allow(engine).to receive(:docker_option_add).and_return({ success: true, output: "" })
    allow(engine).to receive(:resource_limit).and_return({ success: true, output: "" })
    allow(engine).to receive(:ports_set).and_return({ success: true, output: "" })
    allow(engine).to receive(:ports_clear).and_return({ success: true, output: "" })
    allow(engine).to receive(:builder_set).and_return({ success: true, output: "" })
    allow(engine).to receive(:builder_dockerfile_set_path).and_return({ success: true, output: "" })
    allow(engine).to receive(:git_set_deploy_branch).and_return({ success: true, output: "" })
    allow(engine).to receive(:run).and_return({ success: true, output: "synced" })
    allow(engine).to receive(:run_streaming).and_yield("deployed").and_return({ success: true, output: "deployed" })
    allow(engine).to receive(:ps_restart).and_return({ success: true, output: "" })
    allow(engine).to receive(:ps_scale).and_return({ success: true, output: "" })
    allow(engine).to receive(:ps_scale_report).and_return({
      success: true,
      output: "proctype: qty\n--------: ---\nrelease: 0\nweb:  1\nworker: 0\n"
    })
    allow(engine).to receive(:ps_set).and_return({ success: true, output: "" })
  end

  describe "#perform" do
    context "when new managed storage blocks a non-root app" do
      let(:permissions) { instance_double(ManagedStoragePermissions, repair: [ "/data" ], messages: [ "/data: initialized empty storage for the application." ]) }

      before do
        allow(ManagedStoragePermissions).to receive(:new).with(service, engine: engine, host_engine: host_engine).and_return(permissions)
        allow(engine).to receive(:escape) { |value| value }
        attempts = 0
        allow(engine).to receive(:run_streaming) do |_command, cancelled: nil, &block|
          attempts += 1
          output = attempts == 1 ? "PermissionError: Operation not permitted: '/data'" : "storage recovered"
          block&.call(output)
          { success: attempts > 1, output: output, cancelled: false }
        end
      end

      it "prepares managed storage and retries the deployment once" do
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(permissions).to have_received(:repair).once
        expect(engine).to have_received(:run_streaming).twice
        expect(deployment.reload.status).to eq("succeeded")
        expect(deployment.deploy_log).to include("Prepared new storage", "storage recovered")
      end

      it "keeps the original failure when no storage can be safely repaired" do
        allow(permissions).to receive(:repair).and_return([])
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(engine).to have_received(:run_streaming).once
        expect(deployment.reload.status).to eq("failed")
      end

      it "does not retry a second permission failure" do
        allow(engine).to receive(:run_streaming) do |_command, cancelled: nil, &block|
          block&.call("Permission denied")
          { success: false, output: "Permission denied", cancelled: false }
        end
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(permissions).to have_received(:repair).once
        expect(engine).to have_received(:run_streaming).twice
        expect(deployment.reload.status).to eq("failed")
      end
    end

    context "happy path" do
      it "marks deployment as succeeded, service as running, and broadcasts status" do
        expect {
          DeploymentJob.perform_now(service.id, deployment.id)
        }.to change { deployment.reload.status }.from("pending").to("succeeded")
          .and change { service.reload.status }.to("running")
          .and change(ActivityEvent, :count).by(1)

        expect(deployment.reload.deploy_log).to eq("synceddeployed")
        expect(deployment.completed_at).to be_present

        event = ActivityEvent.last
        expect(event.action).to eq("deployed")
        expect(event.service_name).to eq(service.name)
      end

      it "keeps deploying when a realtime log broadcast fails" do
        allow(DeploymentsChannel).to receive(:broadcast_to) do |_target, payload|
          raise "cable unavailable" if payload[:log_chunk]
        end

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("succeeded")
        expect(deployment.deploy_log).to eq("synceddeployed")
      end

      it "invokes every dokku command with the correct parameters" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:app_exists?).with(service.dokku_app_name)
        expect(engine).not_to have_received(:app_create)

        # Env sync now happens via batched config:clear + config:set.
        expect(engine).to have_received(:config_replace_all)
          .with(service.dokku_app_name, hash_including(service.environment_variables.first.key => service.environment_variables.first.value))

        expect(engine).to have_received(:domain_set).with(
          service.dokku_app_name,
          *service.domains.map(&:hostname)
        )

        service.storage_mounts.each do |mount|
          expect(engine).to have_received(:storage_mount).with(service.dokku_app_name, mount.host_path, mount.container_path)
        end

        expect(engine).to have_received(:nginx_set).with(service.dokku_app_name, "client-max-body-size", "50m")
        expect(engine).to have_received(:nginx_set).with(service.dokku_app_name, "proxy-read-timeout", "60s")
        expect(engine).to have_received(:nginx_set).with(service.dokku_app_name, "proxy-send-timeout", "75s")
        expect(engine).to have_received(:proxy_set).with(service.dokku_app_name, "nginx")
        expect(engine).to have_received(:proxy_enable).with(service.dokku_app_name)
        expect(engine).to have_received(:docker_option_add).with(service.dokku_app_name, "deploy", "--restart=on-failure")
        expect(engine).to have_received(:resource_limit).with(
          service.dokku_app_name, "web", memory: "512", cpu: "1", memory_swap: nil, nvidia_gpu: "1"
        )
        expect(engine).to have_received(:git_set_deploy_branch).with(service.dokku_app_name, "feature")
        expect(engine).to have_received(:run).with("git:sync #{service.dokku_app_name} #{service.git_repo} feature")
        expect(engine).to have_received(:run_streaming).with(
          "ps:rebuild #{service.dokku_app_name}",
          cancelled: kind_of(Proc)
        )

        service.process_types.each do |pt|
          expect(engine).to have_received(:ps_scale).with(service.dokku_app_name, pt.name, pt.quantity)
        end
      end

      it "uses the requested commit SHA as the git sync reference" do
        deployment.update!(commit_sha: "abc1234")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:run).with(
          "git:sync #{service.dokku_app_name} #{service.git_repo} abc1234"
        )
      end

      it "keeps the service deploying when another deployment is pending" do
        create(:deployment, service: service, status: :pending, branch: "main")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(service.reload.status).to eq("deploying")
      end

      it "broadcasts deploying and succeeded events" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(DeploymentsChannel).to have_received(:broadcast_to).with(
          service,
          hash_including(deployment_id: deployment.id, status: "building", message: "Build started")
        ).once
        expect(DeploymentsChannel).to have_received(:broadcast_to).with(
          service,
          hash_including(deployment_id: deployment.id, status: "building", log_chunk: "deployed")
        ).once
        expect(DeploymentsChannel).to have_received(:broadcast_to).with(
          service,
          hash_including(deployment_id: deployment.id, status: "deploying", message: "Release configuration started")
        ).once
        expect(DeploymentsChannel).to have_received(:broadcast_to).with(
          service,
          hash_including(deployment_id: deployment.id, status: "succeeded")
        ).once
      end
    end

    context "when the app does not exist" do
      before { allow(engine).to receive(:app_exists?).and_return(false) }

      it "creates the app and continues deployment" do
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(engine).to have_received(:app_create).with(service.dokku_app_name)
        expect(deployment.reload.status).to eq("succeeded")
      end
    end

    context "when app creation fails" do
      before do
        allow(engine).to receive(:app_exists?).and_return(false)
        allow(engine).to receive(:app_create).and_return({ success: false, output: "name already taken" })
      end

      it "marks deployment and service as failed and broadcasts the error" do
        expect {
          DeploymentJob.perform_now(service.id, deployment.id)
        }.to change { deployment.reload.status }.to("failed")
          .and change { service.reload.status }.to("error")
          .and change(ActivityEvent, :count).by(1)

        expect(deployment.deploy_log).to match(/name already taken/)
        expect(ActivityEvent.last.action).to eq("warning")

        expect(DeploymentsChannel).to have_received(:broadcast_to).with(
          service,
          hash_including(status: "failed", message: "App creation failed")
        )
      end
    end

    context "when git sync fails" do
      before do
        allow(engine).to receive(:run).and_return({ success: false, output: "git sync failed" })
      end

      it "marks deployment and service as failed" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("failed")
        expect(service.reload.status).to eq("error")
        expect(deployment.deploy_log).to match(/git sync failed/)

        expect(DeploymentsChannel).to have_received(:broadcast_to).with(
          service,
          hash_including(status: "failed", message: "Git sync failed")
        )
      end
    end

    context "when Git object directory permissions drift" do
      let(:permission_error) { "insufficient permission for adding an object to repository database ./objects" }
      let(:sync_command) { "git:sync #{service.dokku_app_name} #{service.git_repo} feature" }
      let(:recovery) { instance_double(GitRepositoryPermissions, repair: true, messages: [ "Verified object directory permission repair" ]) }

      before do
        allow(GitRepositoryPermissions).to receive(:new).with(service, host_engine: host_engine).and_return(recovery)
        allow(engine).to receive(:run).with(sync_command).and_return({ success: false, output: permission_error }, { success: true, output: "synced" })
      end

      it "records the repair, retries the same ref once and continues the deployment" do
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(engine).to have_received(:run).with(sync_command).twice
        expect(deployment.reload.status).to eq("succeeded")
        expect(deployment.deploy_log).to include("Verified object directory permission repair", "Retrying Git sync once")
        expect(ActivityEvent.where(action: "warning").pluck(:message).join).to include("Repaired Git object-directory permissions")
      end

      it "fails without rebuilding or looping when the retry still fails" do
        allow(engine).to receive(:run).with(sync_command).and_return(success: false, output: permission_error)
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(engine).to have_received(:run).with(sync_command).twice
        expect(recovery).to have_received(:repair).once
        expect(engine).not_to have_received(:run_streaming)
        expect(deployment.reload.status).to eq("failed")
      end

      it "does not retry or record a repair when host validation refuses it" do
        allow(recovery).to receive(:repair).and_return(false)
        allow(recovery).to receive(:messages).and_return([ "Git permission recovery skipped: unsafe repository" ])
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(engine).to have_received(:run).with(sync_command).once
        expect(deployment.reload.status).to eq("failed")
        expect(deployment.deploy_log).to include("unsafe repository")
        expect(ActivityEvent.where(action: "warning").pluck(:message).join).not_to include("Repaired Git object-directory permissions")
      end

      it "never invokes privileged repair for GitHub authentication failures" do
        allow(engine).to receive(:run).with(sync_command).and_return(success: false, output: "Permission denied (publickey)")
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(recovery).not_to have_received(:repair)
        expect(engine).to have_received(:run).with(sync_command).once
      end
    end

    context "when the service uses a GitHub App repository" do
      let!(:owner) { create(:user) }
      let!(:project) { create(:project, server: server, user: owner) }

      before do
        service.update!(git_repo: "https://github.com/acme/private-app.git")
        create(
          :git_source,
          user: owner,
          provider: "github",
          access_token: nil,
          installation_id: "12345",
          auth_method: :oauth_app,
          metadata: {
            "repos" => [
              { "full_name" => "acme/private-app", "clone_url" => "https://github.com/acme/private-app.git" }
            ]
          }
        )
        allow(GithubAppService).to receive(:installation_token).with("12345").and_return("install-token")
      end

      it "uses an installation-token clone URL for git sync" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:run).with("git:sync #{service.dokku_app_name} https://x-access-token:install-token@github.com/acme/private-app.git feature")
      end
    end

    context "when a root directory is configured" do
      before do
        service.update!(root_directory: "apps/web")
        allow(host_engine).to receive(:run).and_return({ success: true, output: "RAILDOCK_DEPLOY_SHA=deadbeef\n" })
      end

      it "deploys from a subdirectory-only git repository" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(host_engine).to have_received(:run).with(/git clone --depth 1 -b feature .*\/var\/cache\/raildock\/repos\/#{service.dokku_app_name}/)
        expect(host_engine).to have_received(:run).with(/cp -a .*\/apps\/web\/\. .*\/tmp\/raildock-deploy-#{service.dokku_app_name}-#{deployment.id}/)
        expect(engine).to have_received(:run).with("git:sync --skip-deploy-branch #{service.dokku_app_name} file:\/\/\/tmp\/raildock-deploy-#{service.dokku_app_name}-#{deployment.id} deadbeef")
        expect(engine).to have_received(:run_streaming).with(
          "ps:rebuild #{service.dokku_app_name}",
          cancelled: kind_of(Proc)
        )
      end

      it "sets GIT_REV from the source repository after the build" do
        allow(host_engine).to receive(:run).with(/cd \/var\/cache\/raildock\/repos\/#{service.dokku_app_name} && git rev-parse HEAD/).and_return({ success: true, output: "abc123def456\n" })

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:run).with("config:set --no-restart #{service.dokku_app_name} GIT_REV=abc123def456")
      end

      it "checks out the requested commit SHA before preparing the deploy repo" do
        deployment.update!(commit_sha: "a" * 40)

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(host_engine).to have_received(:run).with(/git clone --depth 1 -b feature/)
        expect(host_engine).to have_received(:run).with(/git fetch --depth 1 origin #{"a" * 40}/)
      end
    end

    context "when ps:rebuild fails" do
      before do
        allow(engine).to receive(:run_streaming).and_yield("build output").and_return(
          { success: false, output: "build output", error: "Remote build session ended unexpectedly" }
        )
      end

      it "marks deployment and service as failed" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("failed")
        expect(service.reload.status).to eq("error")
        expect(deployment.deploy_log).to include("build output", "Remote build session ended unexpectedly")

        expect(DeploymentsChannel).to have_received(:broadcast_to).with(
          service,
          hash_including(status: "failed", message: "Deploy failed")
        )
      end
    end

    context "when scaling fails" do
      before do
        allow(engine).to receive(:ps_scale).and_return({ success: false, output: "scale failed" })
      end

      it "marks deployment as failed" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("failed")
        expect(service.reload.status).to eq("error")
        expect(deployment.deploy_log).to include("Scaling failed")
      end
    end

    context "when environment sync fails" do
      before do
        allow(engine).to receive(:config_replace_all)
          .and_return({ success: false, output: "", error: "sync failed" })
      end

      it "marks deployment as failed before building" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("failed")
        expect(service.reload.status).to eq("error")
        expect(engine).not_to have_received(:run_streaming)
      end
    end

    context "when an unexpected exception is raised" do
      before do
        allow(engine).to receive(:app_exists?).and_raise(StandardError.new("network timeout"))
      end

      it "marks deployment and service as failed and broadcasts the exception" do
        expect {
          DeploymentJob.perform_now(service.id, deployment.id)
        }.to change { deployment.reload.status }.to("failed")
          .and change { service.reload.status }.to("error")
          .and change(ActivityEvent, :count).by(1)

        expect(deployment.deploy_log).to match(/network timeout/)
        expect(DeploymentsChannel).to have_received(:broadcast_to).with(
          service,
          hash_including(status: "failed", message: /network timeout/)
        )
      end
    end

    context "when the project has no server" do
      let!(:server) { create(:server) }
      let!(:project) { create(:project, server: server) }
      let!(:serverless_service) { create(:service, project: project, status: :stopped) }
      let!(:serverless_deployment) { create(:deployment, service: serverless_service, status: :pending) }

      it "marks deployment as failed immediately" do
        allow_any_instance_of(Project).to receive(:server).and_return(nil)
        DeploymentJob.perform_now(serverless_service.id, serverless_deployment.id)
        expect(serverless_deployment.reload.status).to eq("failed")
        expect(serverless_service.reload.status).to eq("error")
      end
    end

    context "when the server has no SSH key" do
      let!(:no_ssh_server) { create(:server, ssh_key: "") }
      let!(:no_ssh_project) { create(:project, server: no_ssh_server) }
      let!(:no_ssh_service) { create(:service, project: no_ssh_project) }
      let!(:no_ssh_deployment) { create(:deployment, service: no_ssh_service, status: :pending) }

      it "marks deployment as failed immediately" do
        DeploymentJob.perform_now(no_ssh_service.id, no_ssh_deployment.id)
        expect(no_ssh_deployment.reload.status).to eq("failed")
        expect(no_ssh_service.reload.status).to eq("error")
      end
    end

    context "when proxy is disabled in config" do
      let(:config) { { "proxy" => { "enabled" => false } } }

      it "disables the proxy instead of enabling it" do
        DeploymentJob.perform_now(service.id, deployment.id)
        expect(engine).to have_received(:proxy_disable).with(service.dokku_app_name)
        expect(engine).not_to have_received(:proxy_enable)
      end
    end

    context "when the docker image has not changed (No changes detected)" do
      let(:service) do
        create(
          :service,
          project: project,
          branch: "main",
          config: config,
          status: :stopped,
          docker_image: "wordpress:latest",
          git_repo: nil
        )
      end

      before do
        allow(engine).to receive(:run_streaming).and_yield("No changes detected, skipping git commit").and_return(
          { success: false, output: "No changes detected, skipping git commit" }
        )
        allow(engine).to receive(:run).with("ps:rebuild #{service.dokku_app_name}").and_return({ success: true, output: "" })
      end

      it "rebuilds the container and rebuilds proxy and network config" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:run).with("ps:rebuild #{service.dokku_app_name}")
        expect(engine).to have_received(:run).with("network:rebuild #{service.dokku_app_name}")
        expect(engine).to have_received(:run).with("proxy:build-config #{service.dokku_app_name}")
        expect(deployment.reload.status).to eq("succeeded")
      end
    end

    context "when the service declares a start_command" do
      let(:service) do
        create(
          :service,
          project: project,
          branch: "main",
          config: config,
          status: :stopped,
          start_command: "yarn start",
          docker_image: "bitcart/bitcart-admin:stable",
          git_repo: nil
        )
      end

      it "sets the Dokku dockerfile-start-cmd property before deploying" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:ps_set).with(service.dokku_app_name, "dockerfile-start-cmd", "yarn start")
        expect(deployment.reload.status).to eq("succeeded")
      end
    end

    context "when the service is a static site" do
      let(:config) { { "staticSite" => { "publishDirectory" => "dist" } } }
      let(:service) do
        create(
          :service,
          project: project,
          branch: "main",
          config: config,
          builder: "herokuish",
          status: :stopped,
          start_command: nil,
          git_repo: "https://github.com/example/repo.git"
        )
      end

      it "builds with railpack and serves the bundle with Caddy" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:builder_set).with(service.dokku_app_name, "railpack")
        expect(engine).to have_received(:ps_set).with(
          service.dokku_app_name,
          "dockerfile-start-cmd",
          "caddy run --config /Caddyfile --adapter caddyfile"
        )
        expect(engine).to have_received(:config_replace_all) do |_app, env|
          expect(env).to include("RAILPACK_SPA_OUTPUT_DIR" => "dist")
        end
        expect(deployment.reload.status).to eq("succeeded")
      end

      it "serves a plain static site from railpack's app-root Caddyfile" do
        service.update!(config: { "staticSite" => { "plainStatic" => true } })

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:builder_set).with(service.dokku_app_name, "railpack")
        expect(engine).to have_received(:ps_set).with(
          service.dokku_app_name,
          "dockerfile-start-cmd",
          "caddy run --config /app/Caddyfile --adapter caddyfile"
        )
        expect(engine).to have_received(:config_replace_all) do |_app, env|
          expect(env).not_to include("RAILPACK_SPA_OUTPUT_DIR")
          expect(env).not_to include("NIXPACKS_SPA_OUT_DIR")
        end
        expect(deployment.reload.status).to eq("succeeded")
      end

      it "falls back to nixpacks with a supported Node version" do
        allow(host_engine).to receive(:builder_available?).and_return(false)
        allow(host_engine).to receive(:builder_available?).with("nixpacks").and_return(true)

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:builder_set).with(service.dokku_app_name, "nixpacks")
        expect(engine).to have_received(:ps_set).with(
          service.dokku_app_name,
          "dockerfile-start-cmd",
          "caddy run --config /assets/Caddyfile --adapter caddyfile"
        )
        expect(engine).to have_received(:config_replace_all) do |_app, env|
          expect(env).to include("NIXPACKS_SPA_OUT_DIR" => "dist", "NIXPACKS_NODE_VERSION" => "22")
        end
      end

      it "fails with an actionable message when no static builder is installed" do
        allow(host_engine).to receive(:builder_available?).and_return(false)

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("failed")
        expect(deployment.deploy_log).to include("No static-capable builder")
      end

      it "clears a stale process command when the service is no longer static" do
        service.update!(config: {})

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:ps_set).with(service.dokku_app_name, "dockerfile-start-cmd", "")
      end

      it "passes through a Dockerfile deploy without substituting a builder" do
        service.update!(builder: "dockerfile")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:builder_set).with(service.dokku_app_name, "dockerfile")
        expect(engine).to have_received(:config_replace_all) do |_app, env|
          expect(env).not_to include("RAILPACK_SPA_OUTPUT_DIR")
        end
        expect(deployment.reload.status).to eq("succeeded")
      end
    end

    context "when the repository is a static frontend with no saved settings" do
      let!(:owner) { create(:user) }
      let!(:project) { create(:project, server: server, user: owner) }

      let(:detected) do
        StaticSiteDetector::Result.new(
          framework: "vite",
          publish_directory: "dist",
          spa_fallback: true,
          node_version: nil,
          plain_static: nil
        )
      end

      before do
        service.update!(git_repo: "https://github.com/acme/storefront.git")
        create(
          :git_source,
          user: owner,
          provider: "github",
          access_token: nil,
          installation_id: "12345",
          auth_method: :oauth_app,
          metadata: { "repos" => [ { "full_name" => "acme/storefront" } ] }
        )
        allow(GithubAppService).to receive(:installation_client).with("12345").and_return(double("octokit"))
        allow(StaticSiteProbe).to receive(:new).and_return(instance_double(StaticSiteProbe, detect: detected))
        allow(engine).to receive(:escape) { |value| value }
      end

      it "builds the bundle and serves it with the builder's static server" do
        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:builder_set).with(service.dokku_app_name, "railpack")
        expect(engine).to have_received(:ps_set).with(
          service.dokku_app_name,
          "dockerfile-start-cmd",
          "caddy run --config /Caddyfile --adapter caddyfile"
        )
        expect(deployment.reload.deploy_log).to include("Detected a static vite build", "publish directory: dist")
        expect(deployment.reload.status).to eq("succeeded")
      end

      it "leaves services that already declare static settings to their own config" do
        service.update!(config: { "staticSite" => { "publishDirectory" => "build" } })

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(StaticSiteProbe).not_to have_received(:new)
        expect(engine).to have_received(:ps_set).with(
          service.dokku_app_name,
          "dockerfile-start-cmd",
          "caddy run --config /Caddyfile --adapter caddyfile"
        )
      end
    end

    context "when the build produces an image with no start command" do
      let(:caddyfile) do
        <<~CADDY
          {
          \tadmin off
          }

          :{$PORT:80} {
          \troot * /app/dist
          }
        CADDY
      end

      before do
        allow(engine).to receive(:escape) { |value| value }
        allow(engine).to receive(:run).with(/^run .* cat \/app\/Caddyfile$/).and_return({ success: false, output: "No such file or directory" })
        allow(engine).to receive(:run).with(/^run .* cat \/Caddyfile$/).and_return({ success: true, output: caddyfile })
        allow(engine).to receive(:run).with(/^run .* cat \/assets\/Caddyfile$/).and_return({ success: false, output: "No such file or directory" })
      end

      def stub_build_outcomes(first_success:)
        attempts = 0
        allow(engine).to receive(:run_streaming) do |_command, cancelled: nil, &block|
          attempts += 1
          output = if attempts == 1
            "npm error Missing script: \"start\"\nError response from daemon: no command specified"
          else
            "recovered deploy"
          end
          block&.call(output)
          { success: attempts > 1 || first_success, output: output, cancelled: false }
        end
      end

      it "recovers the serve command from the image, saves it, and retries the deploy" do
        stub_build_outcomes(first_success: false)

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:ps_set).with(
          service.dokku_app_name,
          "dockerfile-start-cmd",
          "caddy run --config /Caddyfile --adapter caddyfile"
        )
        expect(engine).to have_received(:run_streaming).twice
        expect(service.reload.publish_directory).to eq("dist")
        expect(deployment.reload.status).to eq("succeeded")
        expect(deployment.reload.deploy_log).to include("recovering it from the image", "caddy run --config /Caddyfile")
      end

      it "recovers a plain static site from its app-root Caddyfile without saving a publish directory" do
        plain_caddyfile = <<~CADDY
          :{$PORT:80} {
          \troot * .
          \tfile_server
          }
        CADDY
        allow(engine).to receive(:run).with(/^run .* cat \/app\/Caddyfile$/).and_return({ success: true, output: plain_caddyfile })
        allow(engine).to receive(:run).with(/^run .* cat \/Caddyfile$/).and_return({ success: false, output: "No such file or directory" })
        stub_build_outcomes(first_success: false)

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(engine).to have_received(:ps_set).with(
          service.dokku_app_name,
          "dockerfile-start-cmd",
          "caddy run --config /app/Caddyfile --adapter caddyfile"
        )
        expect(engine).to have_received(:run_streaming).twice
        expect(service.reload.publish_directory).to be_nil
        expect(deployment.reload.status).to eq("succeeded")
        expect(deployment.reload.deploy_log).to include("recovering it from the image", "caddy run --config /app/Caddyfile")
      end

      it "fails with an actionable message when the image carries no serve command" do
        stub_build_outcomes(first_success: false)
        allow(engine).to receive(:run).with(/^run .* cat /).and_return({ success: false, output: "No such file or directory" })

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("failed")
        expect(service.reload.publish_directory).to be_nil
        expect(deployment.deploy_log).to include("could not determine how to start this app")
        expect(deployment.deploy_log).to include("Publish Directory")
      end
    end

    context "when a manifest-managed service deploys from a git push" do
      let!(:owner) { create(:user) }
      let!(:project) { create(:project, server: server, user: owner) }

      let(:manifest_toml) do
        <<~TOML
          [[services]]
          name = "web"
          category = "app"
          subtype = "web"
          builder = "nixpacks"
          restart_policy = "on-failure"
          restart_max_retries = 10
          source = { type = "git", repo = "https://github.com/example/repo.git", branch = "main" }

            [services.env]
            NEW_FROM_MANIFEST = "hello"
        TOML
      end

      let(:github_client) { instance_double(Octokit::Client) }

      before do
        create(
          :git_source,
          user: owner,
          provider: "github",
          access_token: nil,
          installation_id: "12345",
          auth_method: :oauth_app,
          metadata: {
            "repos" => [
              { "full_name" => "example/repo", "clone_url" => "https://github.com/example/repo.git" }
            ]
          }
        )
        allow(GithubAppService).to receive(:installation_token).with("12345").and_return("install-token")
        allow(GithubAppService).to receive(:installation_client).with("12345").and_return(github_client)
        allow(github_client).to receive(:contents) do |_repo, path:, ref:|
          path == "raildock.toml" ? double(content: Base64.encode64(manifest_toml)) : (raise Octokit::NotFound)
        end
        # Static-site detection is a separate collaborator with its own coverage;
        # these examples are about the manifest sync.
        allow(StaticSiteProbe).to receive(:new).and_return(instance_double(StaticSiteProbe, detect: nil))

        allow(engine).to receive(:config_set).and_return({ success: true, output: "" })
        allow(engine).to receive(:escape) { |value| value }
        allow(engine).to receive(:checks_enable).and_return({ success: true, output: "" })
        allow(engine).to receive(:checks_disable).and_return({ success: true, output: "" })
        allow(engine).to receive(:checks_skip).and_return({ success: true, output: "" })
        allow(engine).to receive(:checks_set).and_return({ success: true, output: "" })

        service.update!(name: "web", managed_by: :manifest)
        service.environment_variables.destroy_all
        service.domains.destroy_all
        service.storage_mounts.destroy_all
        service.process_types.destroy_all
      end

      it "syncs env and manifest content from the repo before deploying (webhook trigger)" do
        deployment.update!(triggered_by: "webhook")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("succeeded")
        expect(service.reload.environment_variables.find_by(key: "NEW_FROM_MANIFEST")&.value).to eq("hello")
        expect(engine).to have_received(:config_set).with(service.dokku_app_name, "NEW_FROM_MANIFEST", "hello")
        expect(project.reload.manifest_content).to eq(manifest_toml)
        expect(project.manifest_format).to eq("raildock.toml")
        expect(project.manifest_last_applied_at).to be_present
      end

      it "syncs from the repo for github_app-triggered deploys too" do
        deployment.update!(triggered_by: "github_app")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("succeeded")
        expect(service.reload.environment_variables.find_by(key: "NEW_FROM_MANIFEST")&.value).to eq("hello")
      end

      it "skips the repo manifest sync for manual deploys" do
        deployment.update!(triggered_by: "manual")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("succeeded")
        expect(service.reload.environment_variables.find_by(key: "NEW_FROM_MANIFEST")).to be_nil
        expect(project.reload.manifest_content).to be_nil
      end

      it "skips the repo manifest sync for UI-managed services" do
        service.update!(managed_by: :ui)
        deployment.update!(triggered_by: "webhook")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("succeeded")
        expect(service.reload.environment_variables.find_by(key: "NEW_FROM_MANIFEST")).to be_nil
        expect(project.reload.manifest_content).to be_nil
      end

      it "flags drift when the repo manifest omits a service the project still owns" do
        create(:service, project: project, name: "legacy-worker", managed_by: :manifest)
        deployment.update!(triggered_by: "webhook")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(deployment.reload.status).to eq("succeeded")
        expect(project.reload.manifest_drift_detected).to be(true)
        expect(project.manifest_synced?).to be(false)
      end

      it "does not flag drift when the manifest describes every service" do
        deployment.update!(triggered_by: "webhook")

        DeploymentJob.perform_now(service.id, deployment.id)

        expect(project.reload.manifest_drift_detected).to be(false)
      end
    end
  end

  describe "#dokku_processes_deploy_script?" do
    let(:job) { described_class.new }

    it "defers to Dokku only for a repository-sourced app.json" do
      expect(job.send(:dokku_processes_deploy_script?, { "source" => "repository", "format" => "app.json" })).to be(true)
    end

    it "keeps RailDock responsible for UI manifests" do
      expect(job.send(:dokku_processes_deploy_script?, { "source" => "manifest", "format" => "app.json" })).to be(false)
    end

    it "keeps RailDock responsible for formats Dokku cannot read" do
      expect(job.send(:dokku_processes_deploy_script?, { "source" => "repository", "format" => "raildock.toml" })).to be(false)
    end

    it "is false when no scripts are configured" do
      expect(job.send(:dokku_processes_deploy_script?, {})).to be(false)
    end
  end
  describe "external proxy port metadata" do
    it "sets the runtime port even when an external proxy owns routing" do
      allow(server).to receive(:external_proxy?).and_return(true)
      expect(engine).to receive(:ports_set).with(service.dokku_app_name, "http:80:3000").and_return(success: true)
      expect(described_class.new.send(:apply_container_port_mapping, service, engine, 3000, deployment)).to eq(success: true)
    end
  end
end
