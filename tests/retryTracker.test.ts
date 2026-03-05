import { describe, it, expect, vi, beforeEach } from "vitest";
import { RetryTracker } from "../src/services/retryTracker.js";

const mockGetEntity = vi.fn();
const mockUpsertEntity = vi.fn();
const mockCreateTable = vi.fn();

vi.mock("@azure/data-tables", () => ({
  TableClient: {
    fromConnectionString: vi.fn(() => ({
      getEntity: mockGetEntity,
      upsertEntity: mockUpsertEntity,
      createTable: mockCreateTable,
    })),
  },
}));

describe("RetryTracker", () => {
  const connectionString = "UseDevelopmentStorage=true";
  let tracker: RetryTracker;

  beforeEach(() => {
    vi.clearAllMocks();
    tracker = new RetryTracker(connectionString);
  });

  describe("getRetryCount", () => {
    it("returns 0 when entity is not found (404 error)", async () => {
      mockGetEntity.mockRejectedValueOnce({ statusCode: 404 });

      const count = await tracker.getRetryCount("owner", "repo", 100);

      expect(count).toBe(0);
      expect(mockGetEntity).toHaveBeenCalledWith("owner/repo", "100");
    });

    it("returns stored count from the entity", async () => {
      mockGetEntity.mockResolvedValueOnce({
        partitionKey: "owner/repo",
        rowKey: "100",
        retryCount: 2,
      });

      const count = await tracker.getRetryCount("owner", "repo", 100);

      expect(count).toBe(2);
    });

    it("throws on non-404 errors", async () => {
      const serverError = { statusCode: 500, message: "Server error" };
      mockGetEntity.mockRejectedValueOnce(serverError);

      await expect(
        tracker.getRetryCount("owner", "repo", 100)
      ).rejects.toEqual(serverError);
    });
  });

  describe("incrementRetry", () => {
    it("creates/updates entity and returns new count", async () => {
      // First call: getRetryCount returns 0 (not found)
      mockGetEntity.mockRejectedValueOnce({ statusCode: 404 });
      mockUpsertEntity.mockResolvedValueOnce(undefined);

      const newCount = await tracker.incrementRetry(
        "owner",
        "repo",
        100,
        "CI Build",
        "main",
        "failure"
      );

      expect(newCount).toBe(1);
      expect(mockUpsertEntity).toHaveBeenCalledWith(
        expect.objectContaining({
          partitionKey: "owner/repo",
          rowKey: "100",
          retryCount: 1,
          workflowName: "CI Build",
          headBranch: "main",
          conclusion: "failure",
        }),
        "Replace"
      );
    });

    it("increments existing count", async () => {
      mockGetEntity.mockResolvedValueOnce({
        partitionKey: "owner/repo",
        rowKey: "200",
        retryCount: 2,
      });
      mockUpsertEntity.mockResolvedValueOnce(undefined);

      const newCount = await tracker.incrementRetry(
        "owner",
        "repo",
        200,
        "Deploy",
        "develop",
        "failure"
      );

      expect(newCount).toBe(3);
      expect(mockUpsertEntity).toHaveBeenCalledWith(
        expect.objectContaining({ retryCount: 3 }),
        "Replace"
      );
    });
  });

  describe("hasReachedMaxRetries", () => {
    it("returns false when count is below max", async () => {
      mockGetEntity.mockResolvedValueOnce({
        partitionKey: "owner/repo",
        rowKey: "100",
        retryCount: 1,
      });

      const reached = await tracker.hasReachedMaxRetries("owner", "repo", 100);

      expect(reached).toBe(false);
    });

    it("returns true when count equals max", async () => {
      mockGetEntity.mockResolvedValueOnce({
        partitionKey: "owner/repo",
        rowKey: "100",
        retryCount: 3,
      });

      const reached = await tracker.hasReachedMaxRetries("owner", "repo", 100);

      expect(reached).toBe(true);
    });

    it("returns true when count exceeds max", async () => {
      mockGetEntity.mockResolvedValueOnce({
        partitionKey: "owner/repo",
        rowKey: "100",
        retryCount: 5,
      });

      const reached = await tracker.hasReachedMaxRetries("owner", "repo", 100);

      expect(reached).toBe(true);
    });
  });

  describe("getMaxRetries", () => {
    it("returns the configured max retries", () => {
      const customTracker = new RetryTracker(connectionString, 5);
      expect(customTracker.getMaxRetries()).toBe(5);
    });

    it("returns default max retries of 3", () => {
      expect(tracker.getMaxRetries()).toBe(3);
    });
  });

  describe("ensureTable", () => {
    it("calls createTable on the table client", async () => {
      mockCreateTable.mockResolvedValueOnce(undefined);

      await tracker.ensureTable();

      expect(mockCreateTable).toHaveBeenCalledOnce();
    });
  });
});
