/**
 * The README's tool tables are the one written list of this server's tools: every listing
 * and the website copy from them. This holds them to what the server registers for an
 * athlete, tool by tool, and to the read or write hint each tool carries (node:test).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const { runWithConnectorFacts } = await import("../connector/connector_use.js");

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const read = (file: string) => readFileSync(join(root, file), "utf8").replace(/\r\n/g, "\n");

/** Every tool module index.ts registers for an athlete, read from index.ts itself. */
function athleteRegistrations(): Array<{ fn: string; module: string }> {
  const index = read("src/index.ts");
  const start = index.indexOf("User coaching tools (OAuth-scoped)");
  const end = index.indexOf("Resources ───", start);
  assert.ok(start > 0 && end > start, "index.ts keeps its section headings");
  const calls = [...index.slice(start, end).matchAll(/^\s*(register\w+)\(server\);/gm)].map((m) => m[1]);
  return calls.map((fn) => {
    const from = index.match(new RegExp(`import \\{[^}]*\\b${fn}\\b[^}]*\\} from "(\\./[^"]+)"`));
    assert.ok(from, `${fn} is imported in index.ts`);
    return { fn, module: from[1].replace("./", "../") };
  });
}

/** The tools an assistant that draws no cards is given. */
async function registeredTools(): Promise<Map<string, boolean>> {
  const server = new McpServer({ name: "test-gateway", version: "0.0.0" });
  const modules = await Promise.all(
    athleteRegistrations().map(async ({ fn, module }) => (await import(module))[fn] as (s: McpServer) => void),
  );
  runWithConnectorFacts({ profileId: "profile_test", clientClass: "other" }, () => modules.forEach((register) => register(server)));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-host", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    const { tools } = await client.listTools();
    return new Map(tools.map((t) => [t.name, t.annotations?.readOnlyHint === true]));
  } finally {
    await client.close();
    await server.close();
  }
}

function readmeTable(heading: string): { count: number; names: string[] } {
  const section = read("README.md").match(new RegExp(`### ${heading} \\((\\d+)\\)\\n([\\s\\S]*?)(?=\\n##)`));
  assert.ok(section, `README has "${heading}"`);
  return { count: Number(section[1]), names: [...section[2].matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]) };
}

test("the README lists exactly the tools the server registers, with true counts", async () => {
  const registered = await registeredTools();
  const reads = readmeTable("Read Tools");
  const writes = readmeTable("Write Tools");
  assert.deepEqual([...reads.names, ...writes.names].sort(), [...registered.keys()].sort());
  assert.equal(reads.count, reads.names.length);
  assert.equal(writes.count, writes.names.length);
  const total = read("README.md").match(/^## Tools \((\d+)\)$/m);
  assert.equal(Number(total?.[1]), registered.size);
});

test("each tool sits under the table its own hint says: read, or write", async () => {
  const registered = await registeredTools();
  const readOnly = [...registered].filter(([, isReadOnly]) => isReadOnly).map(([name]) => name);
  assert.deepEqual(readmeTable("Read Tools").names.sort(), readOnly.sort());
});
