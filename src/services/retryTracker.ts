import { TableClient } from "@azure/data-tables";
import { RetryEntity } from "../types/github.js";

const TABLE_NAME = "WorkflowRetries";
const DEFAULT_MAX_RETRIES = 3;

export class RetryTracker {
  private tableClient: TableClient;
  private maxRetries: number;

  constructor(connectionString: string, maxRetries?: number) {
    this.tableClient = TableClient.fromConnectionString(
      connectionString,
      TABLE_NAME
    );
    this.maxRetries = maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  async ensureTable(): Promise<void> {
    await this.tableClient.createTable();
  }

  private makePartitionKey(owner: string, repo: string): string {
    return `${owner}/${repo}`;
  }

  private makeRowKey(runId: number): string {
    return String(runId);
  }

  async getRetryCount(
    owner: string,
    repo: string,
    runId: number
  ): Promise<number> {
    try {
      const entity = await this.tableClient.getEntity<RetryEntity>(
        this.makePartitionKey(owner, repo),
        this.makeRowKey(runId)
      );
      return entity.retryCount;
    } catch (error: unknown) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 404) {
        return 0;
      }
      throw error;
    }
  }

  async incrementRetry(
    owner: string,
    repo: string,
    runId: number,
    workflowName: string,
    headBranch: string,
    conclusion: string
  ): Promise<number> {
    const partitionKey = this.makePartitionKey(owner, repo);
    const rowKey = this.makeRowKey(runId);
    const currentCount = await this.getRetryCount(owner, repo, runId);
    const newCount = currentCount + 1;

    const entity: RetryEntity = {
      partitionKey,
      rowKey,
      retryCount: newCount,
      lastRetryAt: new Date().toISOString(),
      workflowName: workflowName || "unknown",
      headBranch: headBranch || "unknown",
      conclusion,
    };

    await this.tableClient.upsertEntity(entity, "Replace");
    return newCount;
  }

  async hasReachedMaxRetries(
    owner: string,
    repo: string,
    runId: number
  ): Promise<boolean> {
    const count = await this.getRetryCount(owner, repo, runId);
    return count >= this.maxRetries;
  }

  getMaxRetries(): number {
    return this.maxRetries;
  }
}
