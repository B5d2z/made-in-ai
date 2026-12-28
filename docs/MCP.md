# MADE IN AI MCP

Open **Settings → General → Local MCP server** in Electron. Choose **Read only** or **Ask before actions**, then start the server. Copy the configuration into a trusted desktop MCP client that supports Streamable HTTP with custom Authorization headers. Merge the made-in-ai entry into existing settings. Reload the client.

The endpoint is http://127.0.0.1:38471/mcp. A fresh bearer token is generated on every start. Keep the copied configuration private. Do not paste it into chat or commit it. Stop the server to revoke access. Reconnect with the new configuration after restarting. Browser requests with an Origin header are rejected.

## Discovery and diagnostics

The local endpoint supports [2026-07-28 discovery](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning) and legacy initialization for 2025-11-25, 2025-06-18 and 2025-03-26. Modern requests carry protocol version, client info and client capabilities in `params._meta`, plus the [HTTP headers](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) for version, method and tool name where applicable. Discovery and tool lists are private with a zero TTL.

**Listening** indicates the local port is open. **Test local connection** sends an authenticated discovery request. It does not increment client counters or confirm an external assistant is connected. Starting the server resets the counters.

## Read-only planning and comparison

| Tool | Input | Result |
| --- | --- | --- |
| `dataset_report` | `datasetId` | Validation counts, duplicates and issue codes without raw records |
| `plan_training` | Same arguments as `start_training` | Proposed settings, library rows, saved inputs, warnings and blockers |
| `training_history` | `projectId`, optional `limit` (1 to 100) | Recent measurements in chronological order, or loss samples for older runs |
| `compare_projects` | `projectIds` (2 to 8 unique IDs) | Recorded metrics for each project, without running inference |

For example, ask “Check my glossary dataset, then preview three epochs with batch size four.” The plan uses stored metadata. Scratch memory estimates are approximate. File availability and device capacity still need checking at runtime. Plans never start training. Compare accuracy or loss only when tasks and evaluation data match.

## Example workflow

1. Use list_projects and list_datasets to discover IDs. Use hardware to check device memory.
2. Use create_project with a name to create a scratch text draft, or choose an existing project.
3. Call start_training with projectId, optional epochs and batch, and an optional array of datasetIds from the training library. Supplying IDs replaces previous inputs for this selection. Omit IDs to reuse saved inputs. Media projects use their existing folder. Existing trained models require resume metadata.
4. Poll training_status for loss, step, memory and checkpoint progress. Use control_training with projectId and action pause, resume, checkpoint or stop. A checkpoint request is asynchronous. Confirm lastCheckpointStep before stopping. Resume a stopped model with start_training.
5. Use ask_model with projectId and text after training. Use unload_model to free inference memory.

Read-only access includes names, identifiers, hardware and metrics. Action mode asks for approval inside the app for each change and model query. Only one request can be active. Stopping the server disconnects clients without cancelling training. A timeout does not guarantee the operation was cancelled. Check project status before retrying.

There are no tools for deleting files, arbitrary commands, reading secrets or uploading data. The assistant can see model answers. Use a client you trust with that information.

## MCP Activity Center

Choose MCP Center in the sidebar. Select a project and switch between data analysis, architecture, training plan, execution and evaluation. The plan uses library metadata and estimates scratch model memory. Architecture suggestions are editable starting points based on row count. Session summaries can include epochs, batch size, dataset IDs and the final run status. The center keeps the latest 100 request statuses in memory. It does not include raw tool arguments in the activity log. Up to eight recent text samples appear locally while monitoring a supported run.

| Tool | Behavior |
| --- | --- |
| inspect_model | Shows recorded metrics, scratch architecture and warning signals. Parameter counts may be estimates. |
| configure_architecture | Requires approval and an empty scratch draft. Pass projectId, layers, hidden, heads and ctx. Width must be divisible by heads. |
| set_learning_rate | Requests a base rate between 1e-7 and 0.01 for an active scratch run. The scheduler still applies. Check the next reported rate. |
| recovery_plan | Suggests a next step from recent failure messages. For memory failures the center can create a separate draft with a smaller batch. |
| prepare_dataset | Submit a topic or a Hugging Face repo ID and optional count. Review the proposal locally, select a provider or split and confirm generation or import. |

The latest plan_training proposal for each project is available for review in the center. Neither a proposal nor a recovery diagnosis starts training.
