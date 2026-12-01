import type { Op, ToolArgs } from "@open-factory/shared";
import type { ComponentType } from "react";
import type { ToolRow } from "../rows";
import { bashRenderer } from "./bash";
import { diffRenderer } from "./diff";
import { factoryRenderer, isListedFactoryTool } from "./factory";
import { genericRenderer } from "./generic";
import { mcpRenderer } from "./mcp";
import { readRenderer } from "./read";
import { searchRenderer } from "./search";
import { todoRenderer } from "./todo";
import { webRenderer } from "./web";

/** How one tool renders inside `ToolCallRow` (spec §9.2): `Summary` fills the collapsed line after
 *  the chevron; `Body` renders only while the row is expanded. Components, so they may use hooks. */
export type ToolRenderer = {
  Summary: ComponentType<{ row: ToolRow }>;
  Body: ComponentType<{ row: ToolRow }>;
  /** False when the body would show nothing (an image read): the row then has no chevron. */
  hasBody?(row: ToolRow): boolean;
};

/** Renderers by operation; a module constant, so a row's renderer never changes identity. A
 *  subagent call has its own card, so it never reaches a tool row; it reads as `other` if it does. */
const renderers: Record<Op, ToolRenderer> = {
  shell: bashRenderer,
  edit: diffRenderer,
  read: readRenderer,
  search: searchRenderer,
  web: webRenderer,
  plan: todoRenderer,
  mcp: mcpRenderer,
  subagent: genericRenderer,
  other: genericRenderer,
};

/** The renderer for a call's arguments: the factory's task and schedule tools get the factory
 *  renderer, any other MCP tool the MCP renderer. */
export function rendererFor(args: ToolArgs): ToolRenderer {
  if (args.op === "mcp" && args.server === "factory" && isListedFactoryTool(args.tool))
    return factoryRenderer;
  return renderers[args.op];
}
