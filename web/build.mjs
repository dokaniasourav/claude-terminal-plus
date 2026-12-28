import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const outputs = {
  "web/src/main.ts": "claude_terminal_plus/ui/app.js",
  "web/src/terminal-page/main.ts": "claude_terminal_plus/scripts/terminal-page.js",
};
const isCheck = process.argv.includes("--check");

for (const [entry, outfile] of Object.entries(outputs)) {
  const result = await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    charset: "utf8",
    format: "iife",
    target: "es2022",
    write: !isCheck,
    banner: { js: `// Built from ${entry}. Edit that file, then run: npm run build` },
  });
  if (isCheck && result.outputFiles[0].text !== (await readFile(outfile, "utf8"))) {
    console.error(`${outfile} is out of date. Run: npm run build`);
    process.exitCode = 1;
  }
}
