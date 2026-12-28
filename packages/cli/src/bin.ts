#!/usr/bin/env node
import { runCli } from "./cli.js";

const code = await runCli(process.argv, { env: process.env });
process.exitCode = code;
