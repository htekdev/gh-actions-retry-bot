# gh-actions-retry-bot

[![Build Status](https://github.com/htekdev/gh-actions-retry-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/htekdev/gh-actions-retry-bot/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

An Azure Function App (TypeScript, Node.js v4 model) that automatically retries failed GitHub Actions workflows up to 3 times.

---

## Overview

CI pipelines fail for transient reasons — flaky tests, rate limits, network timeouts, runner provisioning errors. Manually clicking **Re-run failed jobs** every time is tedious and slows down your team.

**gh-actions-retry-bot** eliminates that toil. It listens for `workflow_run` webhook events from GitHub, detects failures, and automatically re-runs only the failed jobs — up to a configurable maximum number of retries. Retry counts are tracked in Azure Table Storage so the bot never retries forever.

---

## Features

- **Automatic retry** — Re-runs failed jobs as soon as GitHub reports a workflow failure.
- **Configurable retry limit** — Defaults to 3 retries; adjustable via the `MAX_RETRIES` environment variable.
- **Durable state** — Tracks retry counts in Azure Table Storage, surviving function restarts and redeployments.
- **Webhook signature verification** — Validates every incoming request with HMAC-SHA256 to prevent unauthorized triggers.
- **Selective re-run** — Calls GitHub's [Re-run failed jobs](https://docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-for-a-workflow-run) endpoint, so successful jobs are not re-executed.
- **TypeScript & Node.js v4 model** — Built on the latest Azure Functions programming model with full type safety.
- **Zero external dependencies at runtime** — Uses only the Node.js standard library and the Azure Functions SDK.

---

## Architecture

```
GitHub Webhook (workflow_run completed)
    │
    ▼
Azure Function (HTTP Trigger)
    │
    ├─ Verify webhook signature (HMAC-SHA256)
    ├─ Parse event: is it a failure?
    ├─ Check Azure Table Storage for retry count
    ├─ Call GitHub API: POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs
    └─ Increment retry count in Table Storage
```

1. **GitHub** sends a `workflow_run` event (action: `completed`) to the function's HTTP endpoint.
2. The function **verifies the HMAC-SHA256 signature** using the shared webhook secret.
3. If the workflow conclusion is `failure`, the function **looks up the run ID** in Azure Table Storage to get the current retry count.
4. If the count is below `MAX_RETRIES`, the function **calls the GitHub API** to re-run only the failed jobs.
5. The retry count is **incremented and persisted** back to Table Storage.
6. If the count has reached the limit, the function **skips the re-run** and returns a 200 response indicating the retry budget is exhausted.

---

## Prerequisites

| Requirement | Version / Details |
| --- | --- |
| **Node.js** | 20 or later |
| **Azure Functions Core Tools** | v4 (`npm i -g azure-functions-core-tools@4`) |
| **Azure Storage account** | Any general-purpose v2 account (or use [Azurite](https://learn.microsoft.com/en-us/azure/storage/common/storage-use-azurite) for local development) |
| **GitHub Personal Access Token** | Classic or fine-grained token with **`repo`** and **`workflow`** scopes |

---

## Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/htekdev/gh-actions-retry-bot.git
cd gh-actions-retry-bot

# 2. Install dependencies
npm install

# 3. Configure local settings
cp local.settings.json.example local.settings.json
# Edit local.settings.json and fill in the values below

# 4. Start the function locally
npm start
```

Your function will be available at `http://localhost:7071/api/retryBot` (the exact route depends on your function configuration).

> **Tip:** Use [ngrok](https://ngrok.com/) or [VS Code port forwarding](https://code.visualstudio.com/docs/editor/port-forwarding) to expose your local endpoint to GitHub webhooks during development.

---

## Environment Variables

Configure these values in `local.settings.json` (local) or in the Azure Function App's **Application Settings** (production).

| Variable | Required | Description |
| --- | --- | --- |
| `GITHUB_TOKEN` | Yes | GitHub Personal Access Token with `repo` and `workflow` scopes. Used to call the GitHub API to re-run failed jobs. |
| `GITHUB_WEBHOOK_SECRET` | Yes | The secret you set when creating the GitHub webhook. Used to verify the HMAC-SHA256 signature of incoming requests. |
| `AZURE_STORAGE_CONNECTION_STRING` | Yes | Connection string for the Azure Storage account used to persist retry counts in Table Storage. Use `UseDevelopmentStorage=true` for local development with Azurite. |
| `MAX_RETRIES` | No | Maximum number of retry attempts per workflow run. Defaults to `3`. |

Example `local.settings.json`:

```json
{
  "IsEncrypted": false,
  "Values": {
    "AzureWebJobsStorage": "UseDevelopmentStorage=true",
    "FUNCTIONS_WORKER_RUNTIME": "node",
    "GITHUB_TOKEN": "ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "GITHUB_WEBHOOK_SECRET": "your-webhook-secret",
    "AZURE_STORAGE_CONNECTION_STRING": "UseDevelopmentStorage=true",
    "MAX_RETRIES": "3"
  }
}
```

---

## GitHub Webhook Setup

1. Navigate to your GitHub repository → **Settings** → **Webhooks** → **Add webhook**.
2. Configure the webhook:

   | Field | Value |
   | --- | --- |
   | **Payload URL** | `https://<your-function-app>.azurewebsites.net/api/retryBot` |
   | **Content type** | `application/json` |
   | **Secret** | The same value you set in `GITHUB_WEBHOOK_SECRET` |

3. Under **Which events would you like to trigger this webhook?**, select **Let me select individual events**.
4. Check **Workflow runs** and uncheck everything else.
5. Ensure **Active** is checked, then click **Add webhook**.
6. GitHub will send a `ping` event — verify it returns a `200` response in the webhook's **Recent Deliveries** tab.

> **Org-level webhook:** You can also add the webhook at the organization level (**Organization Settings → Webhooks**) to cover all repositories in the org.

---

## Deployment

Deploy to Azure using the Azure Functions Core Tools CLI:

```bash
# Build the project
npm run build

# Deploy to your Azure Function App
func azure functionapp publish <YOUR_FUNCTION_APP_NAME>
```

Make sure your Azure Function App's **Application Settings** include all required [environment variables](#environment-variables) before the first webhook arrives.

For CI/CD, the repository includes a GitHub Actions workflow at `.github/workflows/ci.yml` that builds, tests, and can be extended to deploy automatically.

---

## Development

```bash
# Install dependencies
npm install

# Build TypeScript
npm run build

# Run the test suite
npm test

# Start the function locally (requires Azurite or a real Storage account)
npm start

# Lint (if configured)
npm run lint
```

### Project Structure

```
gh-actions-retry-bot/
├── .github/workflows/   # CI/CD workflows
├── src/                 # TypeScript source files
│   └── functions/       # Azure Function handlers
├── tests/               # Test files
├── host.json            # Azure Functions host configuration
├── local.settings.json  # Local environment variables (git-ignored)
├── package.json
├── tsconfig.json
└── vitest.config.ts     # Test runner configuration
```

---

## How It Works

### Retry Logic (step-by-step)

1. **Webhook received** — GitHub sends a `workflow_run` event with `action: "completed"` to the function's HTTP endpoint.

2. **Signature verification** — The function computes an HMAC-SHA256 hash of the raw request body using `GITHUB_WEBHOOK_SECRET` and compares it to the `X-Hub-Signature-256` header. If the signatures do not match, the request is rejected with `401 Unauthorized`.

3. **Event filtering** — The function checks the `conclusion` field of the workflow run payload. If the conclusion is anything other than `"failure"` (e.g., `"success"`, `"cancelled"`, `"skipped"`), the function returns `200 OK` with no further action.

4. **Retry count lookup** — The function queries Azure Table Storage using the workflow run ID as the row key. If no record exists, the retry count is `0`.

5. **Retry budget check** — If the current retry count is greater than or equal to `MAX_RETRIES`, the function logs that the retry budget is exhausted and returns `200 OK` without re-running.

6. **Re-run failed jobs** — The function sends a `POST` request to the GitHub REST API:
   ```
   POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs
   Authorization: Bearer {GITHUB_TOKEN}
   ```
   Only the jobs that failed are re-executed; successful jobs from the same run are preserved.

7. **Persist retry count** — The function upserts the retry count (incremented by 1) back to Azure Table Storage so subsequent completions of the same run are tracked correctly.

### Edge Cases

- **Concurrent webhooks** — If GitHub delivers multiple `completed` events for the same run in quick succession, the Table Storage upsert ensures at-least-once delivery semantics. In the worst case a run may be retried one extra time, which is harmless.
- **Manual re-runs** — If a developer manually re-runs a workflow, the bot treats the new run as a separate run ID and starts a fresh retry count.
- **Webhook replay** — Replayed webhooks from GitHub's UI are handled idempotently; the signature is re-verified and the retry count is checked before any action is taken.

---

## License

This project is licensed under the [MIT License](./LICENSE).
