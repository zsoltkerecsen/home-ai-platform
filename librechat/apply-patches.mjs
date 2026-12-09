// Applies unified diffs (git diff output) to the LibreChat source in the image.
// The official image has neither `patch` nor `git`, so this does the simple, strict version:
// every hunk's context and removed lines must match the file exactly (at the stated line or
// anywhere else in the file if lines moved); otherwise the build stops with the hunk that failed.
// Usage: node apply-patches.mjs <root> <patch>...
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [root, ...patches] = process.argv.slice(2);

function parse(text) {
  const files = [];
  let file = null;
  let hunk = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = { path: null, hunks: [] };
      files.push(file);
      hunk = null;
    } else if (line.startsWith("+++ ")) {
      file.path = line.slice(4).replace(/^b\//, "");
    } else if (line.startsWith("--- ") || line.startsWith("index ")) {
      // header
    } else if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(line);
      hunk = { start: Number(m[1]), old: [], new: [] };
      file.hunks.push(hunk);
    } else if (hunk && (line.startsWith(" ") || line === "")) {
      hunk.old.push(line.slice(1));
      hunk.new.push(line.slice(1));
    } else if (hunk && line.startsWith("-")) {
      hunk.old.push(line.slice(1));
    } else if (hunk && line.startsWith("+")) {
      hunk.new.push(line.slice(1));
    }
  }
  // A trailing empty line of the patch text is not part of the last hunk.
  for (const f of files) {
    for (const h of f.hunks) {
      while (h.old.length && h.new.length && h.old.at(-1) === "" && h.new.at(-1) === "") {
        h.old.pop();
        h.new.pop();
      }
    }
  }
  return files;
}

function matchesAt(lines, block, at) {
  if (at < 0 || at + block.length > lines.length) return false;
  return block.every((l, i) => lines[at + i] === l);
}

let failed = false;
for (const patchFile of patches) {
  for (const f of parse(readFileSync(patchFile, "utf8"))) {
    const path = join(root, f.path);
    const lines = readFileSync(path, "utf8").split("\n");
    let shift = 0;
    for (const h of f.hunks) {
      let at = h.start - 1 + shift;
      if (!matchesAt(lines, h.old, at)) {
        const found = lines.findIndex((_, i) => matchesAt(lines, h.old, i));
        if (found < 0) {
          console.error(`${patchFile}: hunk at line ${h.start} does not apply to ${f.path}:\n${h.old.join("\n")}`);
          failed = true;
          continue;
        }
        at = found;
      }
      lines.splice(at, h.old.length, ...h.new);
      shift += h.new.length - h.old.length;
    }
    writeFileSync(path, lines.join("\n"));
    console.log(`patched ${f.path} (${f.hunks.length} hunks)`);
  }
}
process.exit(failed ? 1 : 0);
