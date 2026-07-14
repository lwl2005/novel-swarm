const fs = require("fs");
const t = fs.readFileSync("src/main/services/agent/ohStoryPack.ts", "utf8");
const parts = t.split(/id: '/).slice(1);
let n = 0;
for (const part of parts) {
  const id = part.slice(0, part.indexOf("'"));
  if (!id.startsWith("story-")) continue;
  const bodyStart = part.indexOf("body: `");
  if (bodyStart < 0) continue;
  const rest = part.slice(bodyStart + 7);
  const bodyEnd = rest.indexOf("`\n");
  const b = bodyEnd >= 0 ? rest.slice(0, bodyEnd) : rest;
  const steps = (b.match(/^\s*[-*\d.]+\s+/gm) || []).length;
  const len = b.trim().length;
  const ok = len >= 80 && steps >= 3 && len <= 12000;
  console.log(ok ? "OK" : "FAIL", id, "len=" + len, "steps=" + steps);
  n++;
}
console.log("count", n);
