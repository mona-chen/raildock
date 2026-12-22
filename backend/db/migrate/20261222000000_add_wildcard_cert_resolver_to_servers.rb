class AddWildcardCertResolverToServers < ActiveRecord::Migration[8.1]
  def change
    add_column :servers, :external_proxy_wildcard_cert_resolver, :string
  end
end
