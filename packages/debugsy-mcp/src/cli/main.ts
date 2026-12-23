import { linkToBroker } from "../broker/link";
import { onSignals, optionsFromEnv } from "../env";
import { VERSION } from "../version";
import { runCli } from "./cli";

/** The `debugsy` command. Returns its exit code. */
export async function main(args: readonly string[]): Promise<number> {
  const print = (line: string): void => void process.stdout.write(`${line}\n`);
  if (args[0] === "--version") {
    print(VERSION);
    return 0;
  }
  const stop = new AbortController();
  // A broker of its own would end with the command, before any page could find it
  const link = linkToBroker({ ...optionsFromEnv(), start: args[0] === "serve" });
  if (args[0] === "serve" || args[0] === "watch") onSignals(() => stop.abort());
  try {
    return await runCli(args[0] === "--help" ? ["help"] : args, {
      link,
      print,
      fail: (line) => void process.stderr.write(`${line}\n`),
      signal: stop.signal,
    });
  } finally {
    await link.close();
    // A page may still be thinking about its last question
    if (stop.signal.aborted) process.exit(0);
  }
}
