import { Octokit } from "@octokit/rest";

export class GitHubClient {
  private octokit: Octokit;

  constructor(token: string) {
    if (!token) {
      throw new Error("GITHUB_TOKEN is not configured");
    }
    this.octokit = new Octokit({ auth: token });
  }

  async rerunFailedJobs(
    owner: string,
    repo: string,
    runId: number
  ): Promise<{ success: boolean; statusCode: number }> {
    try {
      const response =
        await this.octokit.actions.reRunWorkflowFailedJobs({
          owner,
          repo,
          run_id: runId,
        });

      return {
        success: response.status === 201,
        statusCode: response.status,
      };
    } catch (error: unknown) {
      const status = (error as { status?: number }).status ?? 500;
      throw new GitHubApiError(
        `Failed to re-run workflow ${runId} in ${owner}/${repo}`,
        status,
        error
      );
    }
  }
}

export class GitHubApiError extends Error {
  public readonly statusCode: number;
  public readonly cause: unknown;

  constructor(message: string, statusCode: number, cause?: unknown) {
    super(message);
    this.name = "GitHubApiError";
    this.statusCode = statusCode;
    this.cause = cause;
  }
}
