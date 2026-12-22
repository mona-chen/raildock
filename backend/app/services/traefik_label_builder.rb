class TraefikLabelBuilder
  # Traefik ranks routers by rule length, which would let a long wildcard rule
  # win over an exact hostname served by another app. 1 is the lowest priority
  # that is still explicit (0 means "use the rule length").
  WILDCARD_PRIORITY = "1"

  def initialize(service, domain, server: nil)
    @service = service
    @domain = domain
    @server = server
    @app_name = service.dokku_app_name
  end

  def build_labels
    # An explicit domain target_port wins (a manifest `port` or a user
    # override); otherwise follow the service's effective port so the label
    # tracks the app instead of a stale snapshot.
    target = domain.resolved_target_port
    router_name = "#{app_name}-#{domain.router_key}"
    service_name = "#{app_name}-web"
    http_entrypoint = server&.external_proxy_http_entrypoint.presence || "web"
    https_entrypoint = server&.external_proxy_https_entrypoint.presence || "websecure"
    redirect_middleware = server&.external_proxy_redirect_middleware.presence || (server.nil? ? "redirect-to-https" : nil)
    cert_resolver = cert_resolver_name

    labels = {}
    supports_ssl = domain.ssl != false  # nil = not set = assume SSL is supported

    # HTTP router — always created
    labels["traefik.http.routers.#{router_name}-http.rule"] = domain.traefik_rule
    labels["traefik.http.routers.#{router_name}-http.entrypoints"] = http_entrypoint
    # Only add redirect middleware when the domain supports SSL (otherwise
    # there's no HTTPS to redirect to — e.g. sslip.io / nip.io domains).
    labels["traefik.http.routers.#{router_name}-http.middlewares"] = redirect_middleware if redirect_middleware && supports_ssl
    labels["traefik.http.routers.#{router_name}-http.service"] = service_name
    labels["traefik.http.routers.#{router_name}-http.priority"] = WILDCARD_PRIORITY if domain.wildcard?

    # HTTPS router — only when the domain supports SSL
    if supports_ssl
      labels["traefik.http.routers.#{router_name}-https.rule"] = domain.traefik_rule
      labels["traefik.http.routers.#{router_name}-https.entrypoints"] = https_entrypoint
      labels["traefik.http.routers.#{router_name}-https.tls"] = "true"
      labels["traefik.http.routers.#{router_name}-https.tls.certresolver"] = cert_resolver if cert_resolver
      labels["traefik.http.routers.#{router_name}-https.service"] = service_name
      labels["traefik.http.routers.#{router_name}-https.priority"] = WILDCARD_PRIORITY if domain.wildcard?

      # Wildcard cert request
      if domain.wildcard?
        labels["traefik.http.routers.#{router_name}-https.tls.domains[0].main"] = domain.base_hostname
        labels["traefik.http.routers.#{router_name}-https.tls.domains[0].sans"] = domain.hostname
      end
    end

    # Service target port
    labels["traefik.http.services.#{service_name}.loadbalancer.server.port"] = target.to_s

    labels
  end

  private

  attr_reader :service, :domain, :server, :app_name

  # Wildcard certificates need a DNS-01 resolver, which is usually not the
  # server's default. Without one, fall back to the default: it may be DNS-01.
  def cert_resolver_name
    return "letsencrypt" if server.nil?

    wildcard = server.external_proxy_wildcard_cert_resolver.presence if domain.wildcard?
    wildcard || server.external_proxy_cert_resolver.presence
  end
end
