import { executeCommand } from '../core/command-utils.js';
import { verboseLog } from '../core/logging-utils.js';
import { assertAzureDevOpsName } from '../core/validation.js';
import type { ResolvedConfig, AzureDevOpsPipeline } from '../../types/index.js';

const AZURE_DEVOPS_RESOURCE_ID = '499b84ac-1321-427f-aa17-267ca6975798';

/**
 * Options for triggering a pipeline
 */
export interface TriggerPipelineOptions {
  pipelineId: string;
  parameters?: Record<string, unknown>;
  sourceBranch?: string | null;
}

/**
 * Result from triggering a pipeline
 */
export interface TriggerPipelineResult {
  id: string;
  url?: string | undefined;
}

/**
 * Azure DevOps API request body for a pipeline run
 */
interface PipelineRunRequestBody {
  templateParameters: Record<string, unknown>;
  variables: Record<string, unknown>;
  resources?: {
    repositories: {
      self: {
        refName: string;
      };
    };
  };
}

/**
 * Azure DevOps API response for pipeline run
 */
interface PipelineRunResponse {
  id: number | string;
  url?: string;
  _links?: {
    web?: {
      href: string;
    };
  };
}

/**
 * Azure DevOps access token response
 */
interface AccessTokenResponse {
  accessToken: string;
  expiresOn?: string;
  subscription?: string;
  tenant?: string;
  tokenType?: string;
}

export class AzureDevOpsClient {
  private config: ResolvedConfig;
  private isVerbose: boolean;

  constructor(config: ResolvedConfig, isVerbose = false) {
    this.config = config;
    this.isVerbose = isVerbose;
  }

  async getAccessToken(): Promise<string> {
    const azdoConfig = this.config.pipelines?.azdo as AzureDevOpsPipeline | undefined;
    const { tenantId } = azdoConfig || {};

    if (!tenantId) {
      throw new Error('Azure AD tenant ID is required in configuration (pipelines.azdo.tenantId)');
    }

    // Verbose is forced off for this call: executeCommand logs raw stdout in
    // verbose mode, and this command's stdout contains the bearer token.
    verboseLog({
      message: `Requesting Azure DevOps access token for tenant ${tenantId}`,
      isVerbose: this.isVerbose,
    });
    const tokenResult = await executeCommand({
      command: 'az',
      args: [
        'account',
        'get-access-token',
        '--resource',
        AZURE_DEVOPS_RESOURCE_ID,
        '--tenant',
        tenantId,
      ],
      isVerbose: false,
    });

    // Never let a parse error echo the raw output: it may contain the token.
    let tokenData: Partial<AccessTokenResponse>;
    try {
      tokenData = JSON.parse(tokenResult) as Partial<AccessTokenResponse>;
    } catch {
      throw new Error('Could not parse the response from `az account get-access-token`');
    }
    if (typeof tokenData.accessToken !== 'string' || tokenData.accessToken.length === 0) {
      throw new Error('`az account get-access-token` returned no access token');
    }
    return tokenData.accessToken;
  }

  async triggerPipeline({
    pipelineId,
    parameters = {},
    sourceBranch = null,
  }: TriggerPipelineOptions): Promise<TriggerPipelineResult> {
    const azdoConfig = this.config.pipelines?.azdo as AzureDevOpsPipeline | undefined;

    if (!azdoConfig) {
      throw new Error('Azure DevOps configuration not found (pipelines.azdo)');
    }

    const { organization, project } = azdoConfig;

    if (!organization || !project) {
      throw new Error('Azure DevOps organization and project are required in configuration');
    }

    // Validated before a token is requested: these become URL path segments.
    assertAzureDevOpsName(organization, 'pipelines.azdo.organization');
    assertAzureDevOpsName(project, 'pipelines.azdo.project');

    if (!/^\d+$/.test(String(pipelineId))) {
      throw new Error(
        `Invalid Azure DevOps pipelineId "${pipelineId}": must be a positive integer`,
      );
    }

    if (sourceBranch === 'HEAD') {
      throw new Error('Cannot trigger a pipeline from a detached HEAD: check out a branch first');
    }

    const token = await this.getAccessToken();

    // Use latest Pipeline Runs API version (7.1) for YAML pipelines.
    // Segments are validated above and encoded here so config values can only
    // ever address the configured org/project, never another path on dev.azure.com.
    const url = `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_apis/pipelines/${pipelineId}/runs?api-version=7.1`;

    const requestBody: PipelineRunRequestBody = {
      templateParameters: parameters,
      variables: {},
    };

    // Set branch targeting using resources (matching Port.io working example)
    if (sourceBranch && sourceBranch !== 'unknown') {
      requestBody.resources = {
        repositories: {
          self: {
            refName: `refs/heads/${sourceBranch}`,
          },
        },
      };
    }

    verboseLog({
      message: 'Azure DevOps Pipeline Trigger Details',
      isVerbose: this.isVerbose,
      data: {
        organization,
        project,
        pipelineId,
        sourceBranch: sourceBranch || 'default',
        url,
        body: requestBody,
      },
    });

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
        // Never follow a redirect: it would carry the bearer token elsewhere.
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to trigger pipeline: request to Azure DevOps failed (${reason})`, {
        cause: error,
      });
    }

    return parsePipelineRunResponse(response, this.isVerbose);
  }
}

/**
 * Turn the Runs API response into a result, or throw. Only 200 with a JSON
 * body counts as success: for a rejected token Azure DevOps answers 203 with
 * an HTML sign-in page, and `response.ok` is true for 203. Error messages
 * carry the status only, never the (possibly HTML) body.
 */
async function parsePipelineRunResponse(
  response: Response,
  isVerbose: boolean,
): Promise<TriggerPipelineResult> {
  const contentType = response.headers.get('content-type') ?? '';

  if (response.status !== 200 || !/^application\/json\b/i.test(contentType)) {
    if (isVerbose) {
      const errorText = await response.text().catch(() => '');
      verboseLog({
        message: 'Azure DevOps API Error Details',
        isVerbose,
        data: {
          status: response.status,
          statusText: response.statusText,
          contentType,
          response: errorText.substring(0, 500),
        },
      });
    }
    if (response.status === 203) {
      throw new Error(
        'Failed to trigger pipeline: Azure DevOps returned 203 (the access token was probably rejected; run `az login`)',
      );
    }
    if (response.status !== 200) {
      throw new Error(`Failed to trigger pipeline: ${response.status} ${response.statusText}`);
    }
    throw new Error('Failed to trigger pipeline: Azure DevOps returned a non-JSON response');
  }

  let result: Partial<PipelineRunResponse>;
  try {
    result = (await response.json()) as Partial<PipelineRunResponse>;
  } catch (error) {
    throw new Error('Failed to trigger pipeline: could not parse the Azure DevOps response', {
      cause: error,
    });
  }

  const { id } = result ?? {};
  if (!((typeof id === 'number' && Number.isFinite(id)) || (typeof id === 'string' && id !== ''))) {
    throw new Error('Failed to trigger pipeline: Azure DevOps response has no run id');
  }

  const webHref = result._links?.web?.href;
  const url = typeof webHref === 'string' && webHref ? webHref : result.url;
  return {
    id: String(id),
    url: typeof url === 'string' ? url : undefined,
  };
}
