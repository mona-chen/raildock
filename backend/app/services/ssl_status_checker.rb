# Checks SSL certificate status for domains by probing port 443 via the
# external Traefik network.  Called after deploys and by a periodic background
# job for domains in "pending" state.
class SslStatusChecker
  PENDING_TIMEOUT = 5.minutes

  def initialize(host_engine)
    @host_engine = host_engine
  end

  # Check a single domain and update its ssl_status.
  def check(domain)
    unless domain.ssl
      domain.update!(ssl_status: "none", ssl_status_message: nil, ssl_checked_at: Time.current)
      return
    end

    # Auto-detect Cloudflare — if domain resolves to CF IPs, SSL is
    # handled by Cloudflare. Keep TLS labels (Cloudflare in Full mode
    # connects to origin over HTTPS and accepts Traefik's default cert).
    if CloudflareDetector.cloudflare?(domain.probe_hostname)
      domain.update!(
        ssl_status: "active",
        ssl_status_message: "Managed by Cloudflare",
        ssl_checked_at: Time.current
      )
      return
    end

    result = probe_certificate(domain.probe_hostname)

    if result[:success]
      domain.update!(
        ssl_status: "active",
        ssl_status_message: nil,
        ssl_expires_at: result[:expires_at],
        ssl_checked_at: Time.current
      )
    elsif pending_too_long?(domain)
      domain.update!(
        ssl_status: "failed",
        ssl_status_message: diagnose_failure(domain, result),
        ssl_checked_at: Time.current
      )
    else
      domain.update!(
        ssl_status: "pending",
        ssl_status_message: nil,
        ssl_checked_at: Time.current
      )
    end
  end

  # Check all pending domains for a service.
  def check_service(service)
    service.domains.where(ssl: true).each { |d| check(d) }
  end

  private

  attr_reader :host_engine

  def probe_certificate(hostname)
    # Runs on the host so it can reach Traefik's port 443. Traefik answers with
    # a self-signed default certificate when it has no real one, so finding a
    # certificate is not enough: it must be trusted and match the hostname.
    name = Shellwords.escape(hostname)
    cmd = "out=$(echo | timeout 5 openssl s_client -servername #{name} -verify_hostname #{name} -connect 127.0.0.1:443 2>&1); " \
      "printf '%s\\n' \"$out\" | openssl x509 -noout -enddate -issuer 2>/dev/null; " \
      "printf '%s\\n' \"$out\" | grep -iE -m1 'verify return code|connection refused'"
    result = host_engine.run(cmd)

    if result[:success] && result[:output].to_s.match?(/verify return code: 0 /i)
      expires_line = result[:output].match(/notAfter=(.+)/)
      issuer_line = result[:output].match(/issuer=(.+)/)
      {
        success: true,
        expires_at: expires_line ? Time.find_zone!("UTC").parse(expires_line[1]) : nil,
        issuer: issuer_line ? issuer_line[1] : nil
      }
    else
      { success: false, output: result[:output] }
    end
  rescue => e
    { success: false, output: e.message }
  end

  # Measured from when the domain was added: every check moves ssl_checked_at,
  # so timing from that would leave a domain pending forever.
  def pending_too_long?(domain)
    domain.created_at < PENDING_TIMEOUT.ago
  end

  def diagnose_failure(domain, result)
    if domain.magic_domain?
      "SSL is not available for magic domains (#{domain.hostname}). Set ssl=false."
    elsif result[:output].to_s.match?(/connection refused/i)
      "Traefik is not listening on port 443. Check your proxy configuration."
    elsif domain.wildcard?
      "No trusted certificate for #{domain.hostname} yet. Wildcards need a Traefik resolver that uses " \
        "the DNS-01 challenge. Set it as the wildcard certificate resolver in the server's proxy settings."
    elsif result[:output]&.include?("timeout") || result[:output]&.include?("Deadline")
      "Connection timed out. The ACME HTTP challenge may be blocked by a redirect or CDN. " \
        "If using Cloudflare, set SSL mode to Flexible or configure DNS challenge in server settings."
    else
      "Certificate not found after #{PENDING_TIMEOUT / 60} minutes. " \
        "The ACME challenge may be failing. Check that port 80 is accessible " \
        "and not redirected to HTTPS. For Cloudflare/CDN domains, use DNS challenge."
    end
  end
end
