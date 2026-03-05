import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { HttpRequest, InvocationContext } from "@azure/functions";
import type { WorkflowRunEvent } from "../src/types/github.js";

// Mock service modules before imports
const mockVerifyWebhookSignature = vi.fn();
vi.mock("../src/services/webhookValidator.js", () => ({
  verifyWebhookSignature: (...args: unknown[]) =>
    mockVerifyWebhookSignature(...args),
}));

const mockEnsureTable = vi.fn();
const mockHasReachedMaxRetries = vi.fn();
const mockGetRetryCount = vi.fn();
const mockIncrementRetry = vi.fn();
const mockGetMaxRetries = vi.fn();

vi.mock("../src/services/retryTracker.js", () => ({
  RetryTracker: vi.fn().mockImplementation(() => ({
    ensureTable: mockEnsureTable,
    hasReachedMaxRetries: mockHasReachedMaxRetries,
    getRetryCount: mockGetRetryCount,
    incrementRetry: mockIncrementRetry,
    getMaxRetries: mockGetMaxRetries,
  })),
}));

const mockRerunFailedJobs = vi.fn();

vi.mock("../src/services/githubClient.js", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../src/services/githubClient.js")
    >();
  return {
    GitHubApiError: original.GitHubApiError,
    GitHubClient: vi.fn().mockImplementation(() => ({
      rerunFailedJobs: mockRerunFailedJobs,
    })),
  };
});

// Must import after vi.mock calls
import { githubWebhookHandler } from "../src/functions/githubWebhook.js";
import { GitHubApiError } from "../src/services/githubClient.js";

function buildWorkflowRunEvent(
  overrides: Partial<{
    action: string;
    conclusion: string | null;
    runId: number;
    owner: string;
    repo: string;
    workflowName: string | null;
    headBranch: string | null;
  }> = {}
): WorkflowRunEvent {
  return {
    action: overrides.action ?? "completed",
    workflow_run: {
      id: overrides.runId ?? 12345,
      name: overrides.workflowName ?? "CI",
      head_branch: overrides.headBranch ?? "main",
      head_sha: "abc123def456",
      run_number: 1,
      run_attempt: 1,
      status: "completed",
      conclusion: overrides.conclusion ?? "failure",
      workflow_id: 100,
      url: "https://api.github.com/repos/owner/repo/actions/runs/12345",
      html_url:
        "https://github.com/owner/repo/actions/runs/12345",
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:01:00Z",
    },
    repository: {
      id: 1,
      name: overrides.repo ?? "my-repo",
      full_name: `${overrides.owner ?? "test-owner"}/${overrides.repo ?? "my-repo"}`,
      owner: {
        login: overrides.owner ?? "test-owner",
        id: 42,
        avatar_url: "https://avatars.example.com/42",
      },
      html_url: `https://github.com/${overrides.owner ?? "test-owner"}/${overrides.repo ?? "my-repo"}`,
    },
    sender: {
      login: "github-actions[bot]",
      id: 99,
      avatar_url: "https://avatars.example.com/99",
    },
  };
}

function createMockRequest(
  body: string,
  headers: Record<string, string> = {}
): HttpRequest {
  const headerMap = new Map<string, string>(Object.entries(headers));
  return {
    method: "POST",
    url: "https://func.azurewebsites.net/api/githubWebhook",
    query: new URLSearchParams(),
    params: {},
    text: vi.fn().mockResolvedValue(body),
    headers: {
      get: (key: string) => headerMap.get(key) ?? null,
      has: (key: string) => headerMap.has(key),
      entries: () => headerMap.entries(),
      forEach: (cb: (value: string, key: string) => void) =>
        headerMap.forEach(cb),
      keys: () => headerMap.keys(),
      values: () => headerMap.values(),
      [Symbol.iterator]: () => headerMap[Symbol.iterator](),
    },
  } as unknown as HttpRequest;
}

function createMockContext(): InvocationContext {
  return {
    log: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    invocationId: "test-invocation-id",
    functionName: "githubWebhook",
  } as unknown as InvocationContext;
}

describe("githubWebhookHandler", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GITHUB_WEBHOOK_SECRET = "test-secret";
    process.env.GITHUB_TOKEN = "test-token";
    process.env.AZURE_STORAGE_CONNECTION_STRING = "UseDevelopmentStorage=true";
    process.env.MAX_RETRIES = "3";
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it("returns 401 when signature is invalid", async () => {
    mockVerifyWebhookSignature.mockReturnValue(false);

    const event = buildWorkflowRunEvent();
    const body = JSON.stringify(event);
    const request = createMockRequest(body, {
      "x-hub-signature-256": "sha256=invalid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(401);
    expect(response.jsonBody).toEqual({
      error: "Invalid webhook signature",
    });
    expect(context.warn).toHaveBeenCalled();
  });

  it("returns 200 and ignores non-workflow_run events", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);

    const body = '{"action":"push"}';
    const request = createMockRequest(body, {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "push",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({
      message: "Ignored event type: push",
    });
  });

  it("returns 400 on invalid JSON payload", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);

    const request = createMockRequest("not-valid-json{{{", {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(400);
    expect(response.jsonBody).toEqual({
      error: "Invalid JSON payload",
    });
    expect(context.error).toHaveBeenCalled();
  });

  it("returns 200 and ignores non-completed actions", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);

    const event = buildWorkflowRunEvent({ action: "requested" });
    const request = createMockRequest(JSON.stringify(event), {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({
      message: "Ignored action: requested",
    });
  });

  it("returns 200 and ignores non-failure conclusions", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);

    const event = buildWorkflowRunEvent({ conclusion: "success" });
    const request = createMockRequest(JSON.stringify(event), {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({
      message: "No retry needed — conclusion: success",
    });
  });

  it("returns 200 and triggers re-run on failure with retry count below max", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);
    mockEnsureTable.mockResolvedValue(undefined);
    mockHasReachedMaxRetries.mockResolvedValue(false);
    mockRerunFailedJobs.mockResolvedValue({
      success: true,
      statusCode: 201,
    });
    mockIncrementRetry.mockResolvedValue(1);

    const event = buildWorkflowRunEvent({
      runId: 999,
      owner: "test-owner",
      repo: "my-repo",
    });
    const request = createMockRequest(JSON.stringify(event), {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({
      message: "Re-run triggered successfully",
      runId: 999,
      repository: "test-owner/my-repo",
      retryCount: 1,
      maxRetries: 3,
    });
    expect(mockRerunFailedJobs).toHaveBeenCalledWith(
      "test-owner",
      "my-repo",
      999
    );
    expect(mockIncrementRetry).toHaveBeenCalledWith(
      "test-owner",
      "my-repo",
      999,
      "CI",
      "main",
      "failure"
    );
  });

  it("returns 200 with max retries message when retries exhausted", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);
    mockEnsureTable.mockResolvedValue(undefined);
    mockHasReachedMaxRetries.mockResolvedValue(true);
    mockGetRetryCount.mockResolvedValue(3);

    const event = buildWorkflowRunEvent({
      runId: 777,
      owner: "test-owner",
      repo: "my-repo",
    });
    const request = createMockRequest(JSON.stringify(event), {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(200);
    expect(response.jsonBody).toEqual({
      message: "Max retries reached (3/3)",
      runId: 777,
      repository: "test-owner/my-repo",
    });
    expect(context.warn).toHaveBeenCalled();
    expect(mockRerunFailedJobs).not.toHaveBeenCalled();
  });

  it("returns 502 when GitHub API fails with GitHubApiError", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);
    mockEnsureTable.mockResolvedValue(undefined);
    mockHasReachedMaxRetries.mockResolvedValue(false);
    mockRerunFailedJobs.mockRejectedValue(
      new GitHubApiError("Failed to re-run workflow 555 in test-owner/my-repo", 403)
    );

    const event = buildWorkflowRunEvent({ runId: 555 });
    const request = createMockRequest(JSON.stringify(event), {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(502);
    expect(response.jsonBody).toMatchObject({
      error: expect.stringContaining("Failed to re-run workflow"),
      statusCode: 403,
    });
    expect(context.error).toHaveBeenCalled();
  });

  it("returns 500 on unexpected errors", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);
    mockEnsureTable.mockResolvedValue(undefined);
    mockHasReachedMaxRetries.mockResolvedValue(false);
    mockRerunFailedJobs.mockRejectedValue(new Error("Something broke"));

    const event = buildWorkflowRunEvent();
    const request = createMockRequest(JSON.stringify(event), {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(500);
    expect(response.jsonBody).toEqual({
      error: "Internal server error",
    });
    expect(context.error).toHaveBeenCalled();
  });

  it("returns 500 when ensureTable fails", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);
    mockEnsureTable.mockRejectedValue(new Error("Storage unavailable"));

    const event = buildWorkflowRunEvent();
    const request = createMockRequest(JSON.stringify(event), {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(500);
    expect(response.jsonBody).toEqual({
      error: "Failed to initialize retry tracking",
    });
  });

  it("returns 502 when rerunFailedJobs succeeds with non-201 status", async () => {
    mockVerifyWebhookSignature.mockReturnValue(true);
    mockEnsureTable.mockResolvedValue(undefined);
    mockHasReachedMaxRetries.mockResolvedValue(false);
    mockRerunFailedJobs.mockResolvedValue({
      success: false,
      statusCode: 409,
    });

    const event = buildWorkflowRunEvent();
    const request = createMockRequest(JSON.stringify(event), {
      "x-hub-signature-256": "sha256=valid",
      "x-github-event": "workflow_run",
    });
    const context = createMockContext();

    const response = await githubWebhookHandler(request, context);

    expect(response.status).toBe(502);
    expect(response.jsonBody).toEqual({
      error: "GitHub API returned status 409",
    });
  });
});
