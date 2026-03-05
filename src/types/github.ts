export interface WorkflowRunEvent {
  action: string;
  workflow_run: WorkflowRun;
  repository: Repository;
  sender: User;
}

export interface WorkflowRun {
  id: number;
  name: string | null;
  head_branch: string | null;
  head_sha: string;
  run_number: number;
  run_attempt: number;
  status: string | null;
  conclusion: string | null;
  workflow_id: number;
  url: string;
  html_url: string;
  created_at: string;
  updated_at: string;
}

export interface Repository {
  id: number;
  name: string;
  full_name: string;
  owner: User;
  html_url: string;
}

export interface User {
  login: string;
  id: number;
  avatar_url: string;
}

export interface RetryEntity {
  partitionKey: string;
  rowKey: string;
  retryCount: number;
  lastRetryAt: string;
  workflowName: string;
  headBranch: string;
  conclusion: string;
}
