import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import DomainsTab from '@/features/service-panel/tabs/DomainsTab'
import type { Service, Domain } from '@/types'

const addMutate = vi.fn()
const removeMutate = vi.fn()
const generateMutate = vi.fn()
const updateMutate = vi.fn()

vi.mock('@/hooks/useServices', () => ({
  useAddDomain: () => ({ mutate: addMutate, isPending: false }),
  useRemoveDomain: () => ({ mutate: removeMutate, isPending: false }),
  useGenerateDomain: () => ({ mutate: generateMutate, isPending: false }),
  useUpdateDomain: () => ({ mutate: updateMutate, isPending: false }),
}))

vi.mock('@/hooks/useCopy', () => ({
  useCopy: () => ({ copy: vi.fn(), copiedKey: null }),
}))

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

function mockDomain(overrides: Partial<Domain> = {}): Domain {
  return {
    id: 'd-1',
    hostname: 'example.com',
    port: 443,
    targetPort: 3000,
    ssl: true,
    letsencrypt: true,
    temporary: false,
    wildcard: false,
    sslStatus: 'active',
    challengeType: 'http',
    ...overrides,
  }
}

function mockService(overrides = {}): Service {
  return {
    id: 'svc-1',
    projectId: 'proj-1',
    name: 'Test Service',
    type: 'app',
    subtype: 'web',
    status: 'running',
    envVars: [],
    domains: [],
    storageMounts: [],
    logs: [],
    backups: [],
    linkedServiceIds: [],
    linkedByServiceIds: [],
    nginx: {
      clientMaxBodySize: '1m',
      readTimeout: '60s',
      keepaliveTimeout: '75s',
      hsts: true,
      hstsMaxAge: 15724800,
      hstsIncludeSubdomains: true,
      hstsPreload: false,
      bindAddressIpv4: '0.0.0.0',
      bindAddressIpv6: '[::]',
    },
    proxy: { enabled: true, proxyType: 'traefik', portMappings: [] },
    traefik: { labels: {}, properties: {} },
    dockerOptions: [],
    resourceLimits: [],
    resourceReservations: [],
    checks: { enabled: true, wait: 10, timeout: 60, skipList: [] },
    letsencrypt: { enabled: false, email: '', staging: false, autoRenew: true },
    git: { deployBranch: 'main', keepGitDir: false, revEnvVar: true },
    restartPolicy: 'on-failure',
    restartMaxRetries: 10,
    locked: false,
    processTypes: [{ name: 'web', quantity: 1, running: 1, command: 'rails server' }],
    autoDeploy: false,
    maintenanceMode: false,
    externalNetworks: [],
    ...overrides,
  } as Service
}

describe('DomainsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    addMutate.mockReset()
    removeMutate.mockReset()
    generateMutate.mockReset()
    updateMutate.mockReset()
  })

  it('normalizes https:// prefix when adding a domain', () => {
    renderWithClient(<DomainsTab svc={mockService({ detectedPort: 3000 })} />)

    const input = screen.getByPlaceholderText('example.com or *.example.com')
    fireEvent.change(input, { target: { value: 'https://api.example.com' } })

    expect(screen.getByText('api.example.com')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(addMutate).toHaveBeenCalledWith({
      id: 'svc-1',
      hostname: 'api.example.com',
      port: 443,
    }, expect.anything())
  })

  it('strips port and path from input', () => {
    renderWithClient(<DomainsTab svc={mockService({ detectedPort: 3000 })} />)

    const input = screen.getByPlaceholderText('example.com or *.example.com')
    fireEvent.change(input, { target: { value: 'https://app.example.com:3000/v1' } })

    expect(screen.getByText('app.example.com')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(addMutate).toHaveBeenCalledWith({
      id: 'svc-1',
      hostname: 'app.example.com',
      port: 443,
    }, expect.anything())
  })

  it('shows an error for invalid hostnames', () => {
    renderWithClient(<DomainsTab svc={mockService()} />)

    const input = screen.getByPlaceholderText('example.com or *.example.com')
    fireEvent.change(input, { target: { value: 'not a valid host' } })

    expect(screen.getByText(/enter a valid hostname/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(addMutate).not.toHaveBeenCalled()
  })

  it('accepts a wildcard hostname', () => {
    renderWithClient(<DomainsTab svc={mockService()} />)
    const input = screen.getByPlaceholderText('example.com or *.example.com')

    fireEvent.change(input, { target: { value: '*.pages.example.com' } })
    expect(screen.queryByText(/Enter a valid hostname/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(addMutate).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: '*.pages.example.com' }),
      expect.anything()
    )
  })

  it.each(['*pages.example.com', '*.', 'a.*.example.com', '**.example.com'])('rejects %s', (value) => {
    renderWithClient(<DomainsTab svc={mockService()} />)
    fireEvent.change(screen.getByPlaceholderText('example.com or *.example.com'), { target: { value } })
    expect(screen.getByText(/Enter a valid hostname/)).toBeInTheDocument()
  })

  it('submits on Enter key', () => {
    renderWithClient(<DomainsTab svc={mockService({ detectedPort: 3000 })} />)

    const input = screen.getByPlaceholderText('example.com or *.example.com')
    fireEvent.change(input, { target: { value: 'sub.example.com' } })
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })

    expect(addMutate).toHaveBeenCalledWith({
      id: 'svc-1',
      hostname: 'sub.example.com',
      port: 443,
    }, expect.anything())
  })

  it('allows overriding target port in advanced mode', () => {
    renderWithClient(<DomainsTab svc={mockService({ detectedPort: 3000 })} />)

    fireEvent.click(screen.getByRole('button', { name: /advanced/i }))

    const portInput = screen.getByPlaceholderText('3000')
    fireEvent.change(portInput, { target: { value: '8080' } })

    const input = screen.getByPlaceholderText('example.com or *.example.com')
    fireEvent.change(input, { target: { value: 'custom.example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(addMutate).toHaveBeenCalledWith({
      id: 'svc-1',
      hostname: 'custom.example.com',
      port: 443,
      targetPort: 8080,
    }, expect.anything())
  })

  it('renders configured domains with routing info', () => {
    const service = mockService({
      detectedPort: 3000,
      domains: [mockDomain({ hostname: 'api.example.com', targetPort: 3000, sslStatus: 'active' })],
    })
    renderWithClient(<DomainsTab svc={service} />)

    expect(screen.getByText('api.example.com')).toBeInTheDocument()
    expect(screen.getByText(/container port 3000/i)).toBeInTheDocument()
  })

  it('removes a domain after confirmation', async () => {
    const service = mockService({
      detectedPort: 3000,
      domains: [mockDomain({ hostname: 'api.example.com' })],
    })
    renderWithClient(<DomainsTab svc={service} />)

    fireEvent.click(screen.getByTitle('Remove domain'))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))

    expect(removeMutate).toHaveBeenCalledWith({ id: 'svc-1', hostname: 'api.example.com' })
  })

  it('does not remove a domain when confirmation is cancelled', async () => {
    const service = mockService({
      detectedPort: 3000,
      domains: [mockDomain({ hostname: 'api.example.com' })],
    })
    renderWithClient(<DomainsTab svc={service} />)

    fireEvent.click(screen.getByTitle('Remove domain'))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))

    expect(removeMutate).not.toHaveBeenCalled()
  })

  it('shows the resolved port for a domain that follows the app', () => {
    const service = mockService({
      detectedPort: 3001,
      domains: [mockDomain({ hostname: 'api.example.com', targetPort: undefined, resolvedTargetPort: 3001 })],
    })
    renderWithClient(<DomainsTab svc={service} />)

    expect(screen.getByText(/container port 3001/i)).toBeInTheDocument()
    expect(screen.getByText(/follows app/i)).toBeInTheDocument()
  })

  it('edits a domain target port', () => {
    const service = mockService({
      detectedPort: 3000,
      domains: [mockDomain({ hostname: 'api.example.com', targetPort: undefined, resolvedTargetPort: 3000 })],
    })
    renderWithClient(<DomainsTab svc={service} />)

    fireEvent.click(screen.getByRole('button', { name: 'Edit domain api.example.com' }))

    const portInput = screen.getByPlaceholderText('3000')
    fireEvent.change(portInput, { target: { value: '8080' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(updateMutate).toHaveBeenCalledWith(
      { id: 'svc-1', domainId: 'd-1', targetPort: 8080 },
      expect.anything()
    )
  })

  it('clears an override so the domain follows the app again', () => {
    const service = mockService({
      detectedPort: 3000,
      domains: [mockDomain({ hostname: 'api.example.com', targetPort: 5000, resolvedTargetPort: 5000 })],
    })
    renderWithClient(<DomainsTab svc={service} />)

    expect(screen.getByText(/overrides app port 3000/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Edit domain api.example.com' }))
    fireEvent.change(screen.getByPlaceholderText('3000'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(updateMutate).toHaveBeenCalledWith(
      { id: 'svc-1', domainId: 'd-1', targetPort: null },
      expect.anything()
    )
  })
})
