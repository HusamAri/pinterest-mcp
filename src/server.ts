#!/usr/bin/env node
import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { PinterestApiError, PinterestClient } from "./client.js";

const PageSize = z
  .number()
  .int()
  .min(1)
  .max(100)
  .optional()
  .describe("Items per page (1–100, Pinterest default 25).");

const Bookmark = z
  .string()
  .optional()
  .describe("Pagination cursor returned by a previous response. Omit for the first page.");

function asJsonContent(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function wrap<T extends Record<string, unknown>>(handler: (args: T) => Promise<unknown>) {
  return async (args: T) => {
    try {
      const result = await handler(args);
      return asJsonContent(result);
    } catch (err) {
      if (err instanceof PinterestApiError) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `${err.message}\n\nResponse body:\n${err.body}`,
            },
          ],
        };
      }
      throw err;
    }
  };
}

async function main(): Promise<void> {
  const client = PinterestClient.fromEnv();
  const server = new McpServer({ name: "pinterest-mcp", version: "0.1.0" });

  server.registerTool(
    "pinterest_get_user_account",
    {
      description: "Get the authenticated Pinterest user's account profile (username, full name, follower counts, etc.).",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    wrap(async () => client.get("/user_account")),
  );

  server.registerTool(
    "pinterest_list_boards",
    {
      description: "List boards owned by the authenticated user. Paginated via bookmark.",
      inputSchema: {
        page_size: PageSize,
        bookmark: Bookmark,
        privacy: z
          .enum(["PUBLIC", "PROTECTED", "SECRET"])
          .optional()
          .describe("Filter boards by privacy."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    wrap(async (args) =>
      client.get("/boards", {
        page_size: args.page_size,
        bookmark: args.bookmark,
        privacy: args.privacy,
      }),
    ),
  );

  server.registerTool(
    "pinterest_get_board",
    {
      description: "Get a single board by id.",
      inputSchema: {
        board_id: z.string().min(1).describe("Pinterest board id."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    wrap(async (args) => client.get(`/boards/${encodeURIComponent(args.board_id)}`)),
  );

  server.registerTool(
    "pinterest_list_board_pins",
    {
      description: "List pins inside a specific board. Paginated via bookmark.",
      inputSchema: {
        board_id: z.string().min(1).describe("Pinterest board id."),
        page_size: PageSize,
        bookmark: Bookmark,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    wrap(async (args) =>
      client.get(`/boards/${encodeURIComponent(args.board_id)}/pins`, {
        page_size: args.page_size,
        bookmark: args.bookmark,
      }),
    ),
  );

  server.registerTool(
    "pinterest_list_pins",
    {
      description: "List the authenticated user's pins across all boards. Paginated via bookmark.",
      inputSchema: {
        page_size: PageSize,
        bookmark: Bookmark,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    wrap(async (args) =>
      client.get("/pins", { page_size: args.page_size, bookmark: args.bookmark }),
    ),
  );

  server.registerTool(
    "pinterest_get_pin",
    {
      description: "Get a single pin by id.",
      inputSchema: {
        pin_id: z.string().min(1).describe("Pinterest pin id."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    wrap(async (args) => client.get(`/pins/${encodeURIComponent(args.pin_id)}`)),
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("pinterest-mcp listening on stdio");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : err);
  process.exit(1);
});
