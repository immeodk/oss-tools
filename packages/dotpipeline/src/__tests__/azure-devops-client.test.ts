/**
 * Unit tests for azure-devops-client
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { executeCommand } from '../lib/core/command-utils.js';
import { verboseLog } from '../lib/core/logging-utils.js';
import { AzureDevOpsClient } from '../lib/azure/azure-devops-client.js';

vi.mock('../lib/core/command-utils.js', () => ({
  executeCommand: vi.fn(),
}));
vi.mock('../lib/core/logging-utils.js', () => ({
  verboseLog: vi.fn(),
}));

const SECRET_TOKEN = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.secret-token';

const config = {
  pipelines: {
    azdo: { organization: 'contoso', project: 'MyProject', tenantId: 'tenant-123', pipelineId: 1 },
  },
} as any;

describe('AzureDevOpsClient.getAccessToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(executeCommand).mockResolvedValue(JSON.stringify({ accessToken: SECRET_TOKEN }));
  });

  it('returns the access token from az account get-access-token', async () => {
    const token = await new AzureDevOpsClient(config, true).getAccessToken();

    expect(token).toBe(SECRET_TOKEN);
    expect(executeCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'az',
        args: expect.arrayContaining(['account', 'get-access-token', '--tenant', 'tenant-123']),
      }),
    );
  });

  it('never runs the token command in verbose mode, even when the client is verbose', async () => {
    await new AzureDevOpsClient(config, true).getAccessToken();

    expect(executeCommand).toHaveBeenCalledWith(expect.objectContaining({ isVerbose: false }));
  });

  it('does not pass the token to the verbose logger', async () => {
    await new AzureDevOpsClient(config, true).getAccessToken();

    const logged = JSON.stringify(vi.mocked(verboseLog).mock.calls);
    expect(logged).not.toContain(SECRET_TOKEN);
  });

  it('throws when no tenant ID is configured', async () => {
    await expect(
      new AzureDevOpsClient({ pipelines: { azdo: {} } } as any).getAccessToken(),
    ).rejects.toThrow(/tenant ID is required/);
  });

  it('does not echo unparsable az output (which may contain the token) in the error', async () => {
    vi.mocked(executeCommand).mockResolvedValueOnce(`garbage ${SECRET_TOKEN}`);

    const error = await new AzureDevOpsClient(config).getAccessToken().catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(SECRET_TOKEN);
  });

  it('throws instead of returning an undefined token', async () => {
    vi.mocked(executeCommand).mockResolvedValueOnce(JSON.stringify({}));

    await expect(new AzureDevOpsClient(config).getAccessToken()).rejects.toThrow(
      /returned no access token/,
    );
  });
});

describe('AzureDevOpsClient.triggerPipeline', () => {
  const fetchMock = vi.fn();
  const jsonResponse = (body: unknown, init: ResponseInit = {}): Response =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      ...init,
    });
  const withAzdo = (azdo: Record<string, unknown>) =>
    ({ pipelines: { azdo: { tenantId: 't', ...azdo } } }) as any;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(executeCommand).mockResolvedValue(JSON.stringify({ accessToken: SECRET_TOKEN }));
    fetchMock.mockImplementation(async () =>
      jsonResponse({ id: 1, name: 'run', url: 'u', _links: { web: { href: 'h' } } }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the run id and web URL on success', async () => {
    const result = await new AzureDevOpsClient(config).triggerPipeline({ pipelineId: '7' });

    expect(result).toEqual({ id: '1', url: 'h' });
  });

  it('URL-encodes organization and project so config cannot change the request path', async () => {
    await new AzureDevOpsClient(
      withAzdo({ organization: 'contoso', project: 'My Project.v2' }),
    ).triggerPipeline({ pipelineId: '7' });

    const url = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(url.host).toBe('dev.azure.com');
    expect(url.pathname).toBe('/contoso/My%20Project.v2/_apis/pipelines/7/runs');
    expect(url.hash).toBe('');
  });

  it.each([
    ['organization', { organization: '..', project: 'p' }],
    ['organization', { organization: '.', project: 'p' }],
    ['project', { organization: 'contoso', project: '..' }],
    ['project', { organization: 'contoso', project: '.' }],
    ['organization', { organization: 'evil/../other-org', project: 'p' }],
    ['project', { organization: 'contoso', project: 'p?x=1#frag' }],
    ['project', { organization: 'contoso', project: '-p' }],
  ])('rejects an unsafe %s before requesting a token (%j)', async (field, azdo) => {
    await expect(
      new AzureDevOpsClient(withAzdo(azdo)).triggerPipeline({ pipelineId: '7' }),
    ).rejects.toThrow(new RegExp(`Invalid pipelines\\.azdo\\.${field}`));
    expect(executeCommand).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric pipelineId before requesting a token', async () => {
    await expect(
      new AzureDevOpsClient(config).triggerPipeline({ pipelineId: '1/../../x' }),
    ).rejects.toThrow(/Invalid Azure DevOps pipelineId/);
    expect(executeCommand).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a detached HEAD instead of requesting refs/heads/HEAD', async () => {
    await expect(
      new AzureDevOpsClient(config).triggerPipeline({ pipelineId: '7', sourceBranch: 'HEAD' }),
    ).rejects.toThrow(/detached HEAD/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sets a request timeout and refuses to follow redirects', async () => {
    await new AzureDevOpsClient(config).triggerPipeline({ pipelineId: '7' });

    expect(fetchMock.mock.calls[0]![1]).toEqual(
      expect.objectContaining({ signal: expect.any(AbortSignal), redirect: 'error' }),
    );
  });

  it('wraps a network failure (e.g. a refused redirect) with the original as cause', async () => {
    const networkError = new TypeError('fetch failed');
    fetchMock.mockRejectedValueOnce(networkError);

    const error = await new AzureDevOpsClient(config)
      .triggerPipeline({ pipelineId: '7' })
      .catch((e: Error) => e);

    expect((error as Error).message).toMatch(/request to Azure DevOps failed/);
    expect((error as Error).cause).toBe(networkError);
  });

  it('treats 203 with an HTML sign-in page as failure without echoing the body', async () => {
    fetchMock.mockImplementationOnce(
      async () =>
        new Response('<html><title>Sign In</title>SECRET-PAGE</html>', {
          status: 203,
          headers: { 'content-type': 'text/html' },
        }),
    );

    const error = await new AzureDevOpsClient(config, true)
      .triggerPipeline({ pipelineId: '7' })
      .catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/203/);
    expect((error as Error).message).not.toContain('SECRET-PAGE');
  });

  it('treats 203 as failure even when the body is JSON', async () => {
    fetchMock.mockImplementationOnce(async () => jsonResponse({ id: 1 }, { status: 203 }));

    await expect(
      new AzureDevOpsClient(config).triggerPipeline({ pipelineId: '7' }),
    ).rejects.toThrow(/203/);
  });

  it('includes the status but not the body for other error statuses', async () => {
    fetchMock.mockImplementationOnce(
      async () =>
        new Response('<html>boom BODY-TEXT</html>', {
          status: 401,
          statusText: 'Unauthorized',
          headers: { 'content-type': 'text/html' },
        }),
    );

    const error = await new AzureDevOpsClient(config)
      .triggerPipeline({ pipelineId: '7' })
      .catch((e: Error) => e);

    expect((error as Error).message).toMatch(/401/);
    expect((error as Error).message).not.toContain('BODY-TEXT');
  });

  it('rejects a 200 response that is not JSON', async () => {
    fetchMock.mockImplementationOnce(
      async () =>
        new Response('<html>HTML-BODY</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    );

    const error = await new AzureDevOpsClient(config)
      .triggerPipeline({ pipelineId: '7' })
      .catch((e: Error) => e);

    expect((error as Error).message).toMatch(/non-JSON/);
    expect((error as Error).message).not.toContain('HTML-BODY');
  });

  it.each([{}, { id: null }, { id: '' }, { id: { x: 1 } }, { id: true }])(
    'rejects a response without a valid run id (%j)',
    async (body) => {
      fetchMock.mockImplementationOnce(async () => jsonResponse(body));

      await expect(
        new AzureDevOpsClient(config).triggerPipeline({ pipelineId: '7' }),
      ).rejects.toThrow(/no run id/);
    },
  );

  it('accepts a string run id', async () => {
    fetchMock.mockImplementationOnce(async () => jsonResponse({ id: '42', url: 'u' }));

    await expect(
      new AzureDevOpsClient(config).triggerPipeline({ pipelineId: '7' }),
    ).resolves.toEqual({ id: '42', url: 'u' });
  });
});
