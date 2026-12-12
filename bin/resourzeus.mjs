#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const compiledCli = path.resolve(here, "../dist-bin/packages/core/cli.js");
const sourceCli = path.resolve(here, "../packages/core/cli.ts");
const entry = fs.existsSync(compiledCli) ? compiledCli : sourceCli;

const { main } = await import(pathToFileURL(entry).href);
const code = await main(process.argv.slice(2));
process.exitCode = typeof code === "number" ? code : 0;
