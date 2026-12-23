import { linkToBroker } from "../broker/link";
import { onSignals, optionsFromEnv } from "../env";
import { VERSION } from "../version";
import { serveMcp } from "./server";

/** The `debugsy-mcp` command. Only the protocol goes to stdout. */
export async function main(args: readonly string[] = process.argv.slice(2)): Promise<void> {
  if (args.includes("--version")) return void process.stdout.write(`${VERSION}\n`);
  if (args.length > 0) {
    process.stderr.write("debugsy-mcp: an MCP server on stdin and stdout. Add it to your agent; it takes no arguments.\n");
    process.exitCode = args.includes("--help") ? 0 : 1;
    return;
  }
  const link = linkToBroker(optionsFromEnv());
  onSignals(() => void link.close().finally(() => process.exit()));
  link.ready().catch((error: unknown) => process.stderr.write(`debugsy-mcp: ${error instanceof Error ? error.message : "no broker"}\n`));
  await serveMcp({ link, input: process.stdin, output: process.stdout });
  await link.close();
}
