import { Command, Option } from "commander";
import { describe, expect, it } from "vitest";
import { handleManifest, manifest } from "./index.js";

const identity = { name: "demo", version: "1.0.0", entrypoint: "bin/demo" };

describe("Commander adapter", () => {
  it("exports nested commands, arguments and choices without executing handlers", () => {
    const root = new Command("demo");
    root
      .command("parse <file>")
      .alias("p")
      .addOption(new Option("-f, --format <format>").choices(["json", "text"]))
      .option("--token <token>", "credential", "secret")
      .action(() => {
        throw new Error("must not execute");
      });
    const result = manifest(root, identity);
    expect(result.commands[0]).toMatchObject({
      name: "parse",
      aliases: ["p"],
      args: expect.arrayContaining([
        expect.objectContaining({ long: "format", values: ["json", "text"] }),
        expect.objectContaining({ name: "file", position: 1, required: true }),
      ]),
    });
    expect(JSON.stringify(result)).not.toContain("secret");
    const output: string[] = [];
    expect(
      handleManifest(root, identity, ["__orb", "manifest"], (value) =>
        output.push(value),
      ),
    ).toBe(true);
    expect(JSON.parse(output[0])).toEqual(result);
    expect(
      handleManifest(root, identity, ["parse"], () => {
        throw new Error("unexpected write");
      }),
    ).toBe(false);
  });
});
