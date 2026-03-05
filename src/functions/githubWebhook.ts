import {
  app,
  HttpRequest,
  HttpResponseInit,
  InvocationContext,
} from "@azure/functions";
import { verifyWebhookSignature } from "../services/webhookValidator.js";
import { RetryTracker } from "../services/retryTracker.js";
import { GitHubClient, GitHubApiError } from "../services/githubClient.js";
import { WorkflowRunEvent } from "../types/github.js";

function getConfig() {
  return {
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET ?? "",
    githubToken: process.env.GITHUB_TOKEN ?? "",
    storageConnectionString:
      process.env.AZURE_STORAGE_CONNECTION_STRING ?? "",
    maxRetries: parseInt(process.env.MAX_RETRIES ?? "3", 10),
  };
}

export async function githubWebhookHandler(
  request: HttpRequest,
  context: InvocationContext
): Promise<HttpResponseInit> {
  context.log("Received GitHub webhook event");

  const config = getConfig();

  // Read raw body for signature verification
  const rawBody = await request.text();

  // Verify webhook signature
  const signature = request.headers.get("x-hub-signature-256");
  if (
    !verifyWebhookSignature(rawBody, signature, config.webhookSecret)
  ) {
    context.warn("Invalid webhook signature — rejecting request");
    return {
      status: 401,
      jsonBody: { error: "Invalid webhook signature" },
    };
  }

  // Parse the event
  const eventType = request.headers.get("x-github-event");
  if (eventType !== "workflow_run") {
    context.log(`Ignoring non-workflow_run event: ${eventType}`);
    return {
      status: 200,
      jsonBody: { message: `Ignored event type: ${eventType}` },
    };
  }

  let event: WorkflowRunEvent;
  try {
    event = JSON.parse(rawBody) as WorkflowRunEvent;
  } catch {
    context.error("Failed to parse webhook payload");
    return {
      status: 400,
      jsonBody: { error: "Invalid JSON payload" },
    };
  }

  // Only act on completed workflow runs that failed
  if (event.action !== "completed") {
    context.log(`Ignoring workflow_run action: ${event.action}`);
    return {
      status: 200,
      jsonBody: { message: `Ignored action: ${event.action}` },
    };
  }

  const conclusion = event.workflow_run.conclusion;
  if (conclusion !== "failure") {
    context.log(
      `Workflow run ${event.workflow_run.id} concluded with: ${conclusion} — no retry needed`
    );
    return {
      status: 200,
      jsonBody: {
        message: `No retry needed — conclusion: ${conclusion}`,
      },
    };
  }

  const owner = event.repository.owner.login;
  const repo = event.repository.name;
  const runId = event.workflow_run.id;
  const workflowName = event.workflow_run.name ?? "unknown";
  const headBranch = event.workflow_run.head_branch ?? "unknown";

  context.log(
    `Workflow "${workflowName}" (run ${runId}) failed in ${owner}/${repo} on branch ${headBranch}`
  );

  // Check retry count
  const retryTracker = new RetryTracker(
    config.storageConnectionString,
    config.maxRetries
  );

  try {
    await retryTracker.ensureTable();
  } catch (error) {
    context.error(
      `Failed to ensure retry tracking table exists: ${error}`
    );
    return {
      status: 500,
      jsonBody: { error: "Failed to initialize retry tracking" },
    };
  }

  const maxReached = await retryTracker.hasReachedMaxRetries(
    owner,
    repo,
    runId
  );
  if (maxReached) {
    const currentCount = await retryTracker.getRetryCount(
      owner,
      repo,
      runId
    );
    context.warn(
      `Max retries (${config.maxRetries}) reached for workflow run ${runId} in ${owner}/${repo}. Current count: ${currentCount}`
    );
    return {
      status: 200,
      jsonBody: {
        message: `Max retries reached (${currentCount}/${config.maxRetries})`,
        runId,
        repository: `${owner}/${repo}`,
      },
    };
  }

  // Re-run failed jobs
  const githubClient = new GitHubClient(config.githubToken);

  try {
    const result = await githubClient.rerunFailedJobs(owner, repo, runId);

    if (result.success) {
      const newCount = await retryTracker.incrementRetry(
        owner,
        repo,
        runId,
        workflowName,
        headBranch,
        conclusion
      );
      context.log(
        `Successfully re-ran failed jobs for run ${runId}. Retry ${newCount}/${config.maxRetries}`
      );
      return {
        status: 200,
        jsonBody: {
          message: "Re-run triggered successfully",
          runId,
          repository: `${owner}/${repo}`,
          retryCount: newCount,
          maxRetries: config.maxRetries,
        },
      };
    }

    context.error(
      `GitHub API returned unexpected status ${result.statusCode} for re-run`
    );
    return {
      status: 502,
      jsonBody: {
        error: `GitHub API returned status ${result.statusCode}`,
      },
    };
  } catch (error) {
    if (error instanceof GitHubApiError) {
      context.error(
        `GitHub API error (${error.statusCode}): ${error.message}`
      );
      return {
        status: 502,
        jsonBody: {
          error: error.message,
          statusCode: error.statusCode,
        },
      };
    }

    context.error(`Unexpected error re-running workflow: ${error}`);
    return {
      status: 500,
      jsonBody: { error: "Internal server error" },
    };
  }
}

app.http("githubWebhook", {
  methods: ["POST"],
  authLevel: "anonymous",
  handler: githubWebhookHandler,
});
