import { describe, it, expect, vi, beforeEach } from "vitest";
import { GitHubClient, GitHubApiError } from "../src/services/githubClient.js";

const mockReRunWorkflowFailedJobs = vi.fn();

vi.mock("@octokit/rest", () => ({
  Octokit: vi.fn().mockImplementation(() => ({
    actions: {
      reRunWorkflowFailedJobs: mockReRunWorkflowFailedJobs,
    },
  })),
}));

describe("GitHubClient", () => {
  let client: GitHubClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = new GitHubClient("ghp_test-token");
  });

  describe("constructor", () => {
    it("throws when token is empty", () => {
      expect(() => new GitHubClient("")).toThrow(
        "GITHUB_TOKEN is not configured"
      );
    });

    it("creates client with valid token", () => {
      expect(() => new GitHubClient("ghp_valid")).not.toThrow();
    });
  });

  describe("rerunFailedJobs", () => {
    it("returns success when API returns 201", async () => {
      mockReRunWorkflowFailedJobs.mockResolvedValueOnce({ status: 201 });

      const result = await client.rerunFailedJobs("owner", "repo", 123);

      expect(result).toEqual({ success: true, statusCode: 201 });
      expect(mockReRunWorkflowFailedJobs).toHaveBeenCalledWith({
        owner: "owner",
        repo: "repo",
        run_id: 123,
      });
    });

    it("returns not-success when API returns non-201", async () => {
      mockReRunWorkflowFailedJobs.mockResolvedValueOnce({ status: 200 });

      const result = await client.rerunFailedJobs("owner", "repo", 123);

      expect(result).toEqual({ success: false, statusCode: 200 });
    });

    it("throws GitHubApiError when API call fails", async () => {
      const apiError = { status: 403, message: "Forbidden" };
      mockReRunWorkflowFailedJobs.mockRejectedValueOnce(apiError);

      await expect(
        client.rerunFailedJobs("owner", "repo", 123)
      ).rejects.toThrow(GitHubApiError);

      try {
        await client.rerunFailedJobs("owner", "repo", 123);
      } catch (error) {
        // Reset the mock for second call
      }
    });

    it("throws GitHubApiError with correct properties", async () => {
      const apiError = { status: 422, message: "Unprocessable" };
      mockReRunWorkflowFailedJobs.mockRejectedValueOnce(apiError);

      try {
        await client.rerunFailedJobs("owner", "repo", 456);
        expect.fail("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(GitHubApiError);
        const ghError = error as GitHubApiError;
        expect(ghError.statusCode).toBe(422);
        expect(ghError.message).toContain("456");
        expect(ghError.message).toContain("owner/repo");
        expect(ghError.name).toBe("GitHubApiError");
        expect(ghError.cause).toBe(apiError);
      }
    });

    it("defaults to status 500 when error has no status", async () => {
      mockReRunWorkflowFailedJobs.mockRejectedValueOnce(
        new Error("Network error")
      );

      try {
        await client.rerunFailedJobs("owner", "repo", 789);
        expect.fail("Should have thrown");
      } catch (error) {
        const ghError = error as GitHubApiError;
        expect(ghError.statusCode).toBe(500);
      }
    });
  });
});

describe("GitHubApiError", () => {
  it("has correct properties", () => {
    const cause = new Error("original");
    const error = new GitHubApiError("test message", 404, cause);

    expect(error.message).toBe("test message");
    expect(error.statusCode).toBe(404);
    expect(error.name).toBe("GitHubApiError");
    expect(error.cause).toBe(cause);
    expect(error).toBeInstanceOf(Error);
  });

  it("works without cause", () => {
    const error = new GitHubApiError("no cause", 500);

    expect(error.message).toBe("no cause");
    expect(error.statusCode).toBe(500);
    expect(error.cause).toBeUndefined();
  });
});
