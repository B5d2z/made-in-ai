# MADE IN AI MCP

Open **Settings → General → Local MCP server** in Electron. Choose **Read only** or **Ask before actions**, then start the server. Copy the configuration into a trusted desktop MCP client that supports Streamable HTTP with custom Authorization headers. Merge the made-in-ai entry into existing settings. Reload the client.

The endpoint is http://127.0.0.1:38471/mcp. A fresh bearer token is generated on every start. Keep the copied configuration private. Do not paste it into chat or commit it. Stop the server to revoke access. Reconnect with the new configuration after restarting. Browser requests with an Origin header are rejected.

## Example workflow

1. Use list_projects and list_datasets to discover IDs. Use hardware to check device memory.
2. Use create_project with a name to create a scratch text draft, or choose an existing project.
3. Call start_training with projectId, optional epochs and batch, and an optional array of datasetIds from the training library. Supplying IDs replaces previous inputs for this selection. Omit IDs to reuse saved inputs. Media projects use their existing folder. Existing trained models require resume metadata.
4. Poll training_status for loss, step, memory and checkpoint progress. Use control_training with projectId and action pause, resume, checkpoint or stop. A checkpoint request is asynchronous. Confirm lastCheckpointStep before stopping. Resume a stopped model with start_training.
5. Use ask_model with projectId and text after training. Use unload_model to free inference memory.

Read-only access includes names, identifiers, hardware and metrics. Action mode asks for approval inside the app for each change and model query. Only one request can be active. Stopping the server disconnects clients without cancelling training. A timeout does not guarantee the operation was cancelled. Check project status before retrying.

There are no tools for deleting files, arbitrary commands, reading secrets or uploading data. The assistant can see model answers. Use a client you trust with that information.
