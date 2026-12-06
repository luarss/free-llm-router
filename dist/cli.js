#!/usr/bin/env node
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/** Console entry point: `tollfree "prompt"` to chat, `tollfree probe` to check keys. */
require("dotenv/config");
const index_1 = require("./index");
const probe_1 = require("./probe");
async function main() {
    const argv = process.argv.slice(2);
    if (argv[0] === "probe") {
        await (0, probe_1.probeAll)();
        return;
    }
    const q = argv.join(" ") || "Say hello in one short sentence.";
    const { text, meta } = (await (0, index_1.chat)({ prompt: q, returnMeta: true, verbose: true }));
    console.log(`\n--- ${meta.provider} / ${meta.model} ---`);
    console.log(text);
}
main().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
});
