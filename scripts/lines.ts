import { globSync, readFileSync } from "node:fs";

for (const file of globSync("**/*.{ts,js,mjs,cjs,mts,cts,tsx,jsx}", {
  exclude: ["node_modules/**", ".git/**"],
})) {
  const lines = readFileSync(file, "utf8").replace(/\n$/, "").split("\n").length;
  if (lines > 200) {
    console.error(`${file}: ${lines} lines exceeds 200`);
    process.exitCode = 1;
  }
}
