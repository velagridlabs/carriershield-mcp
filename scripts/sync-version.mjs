// Runs from `npm version <x.y.z>`: copies the new package.json version to every other file that
// states it. `npm test` fails if any of them disagree.
import { readFileSync, writeFileSync } from "node:fs";

const { name, version } = JSON.parse(readFileSync("package.json", "utf8"));
const image = `ghcr.io/velagridlabs/${name}`;

function replace(file, pattern, replacement) {
  const before = readFileSync(file, "utf8");
  if (before.search(pattern) === -1) throw new Error(`${file}: nothing matches ${pattern}`);
  writeFileSync(file, before.replace(pattern, replacement));
}

const imageRef = new RegExp(`${image}:[\\w.-]+`, "g");
replace("src/client.ts", /(?<=export const VERSION = ")[^"]+/, version);
replace("server.json", /(?<=^ {2}"version": ")[^"]+/m, version);
replace("server.json", imageRef, `${image}:${version}`);
replace("README.md", imageRef, `${image}:${version}`);
console.log(`synced version ${version}`);
