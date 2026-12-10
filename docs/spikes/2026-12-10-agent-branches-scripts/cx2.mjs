import fs from "node:fs";
import { Cx } from "/tmp/spike-branches-2/cxlib.mjs";

const H = "/tmp/spike-branches-2/ch-parent",
  CWD = "/tmp/spike-branches-2/cws";
fs.rmSync("/tmp/spike-branches-2/cgate", { force: true });
const A = new Cx(H);
await A.init();
const t = await A.request("thread/start", {
  cwd: CWD,
  approvalPolicy: "never",
  sandbox: "danger-full-access",
});
const T = t.thread.id;
const turn1 = await A.turn(T, "Remember the code word PINEAPPLE.");
console.log("parent thread", T, "turn1", turn1);
// turn 2 in flight (mock holds the response until the gate file exists)
const r2 = await A.request("turn/start", {
  threadId: T,
  input: [{ type: "text", text: "GATE remember BANANA", text_elements: [] }],
});
console.log("parent turn2 in flight", r2.turn.id);
await new Promise((r) => setTimeout(r, 1500));
// second process, same CODEX_HOME + cwd
const B = new Cx(H, {});
await B.init();
const f = await B.request("thread/fork", {
  threadId: T,
  lastTurnId: turn1,
  cwd: CWD,
  approvalPolicy: "never",
  sandbox: "danger-full-access",
});
console.log(
  "fork thread",
  f.thread.id,
  "turns in fork:",
  (f.thread.turns ?? []).length,
  "forkedFrom",
  f.thread.forkedFromId,
);
await B.turn(f.thread.id, "Which words do you see?");
console.log(
  "B items:",
  B.notes
    .filter((m) => m.method === "item/completed" && m.params.item.type === "agentMessage")
    .map((m) => m.params.item.text),
);
// release parent
fs.writeFileSync("/tmp/spike-branches-2/cgate", "");
await A.waitFor((m) => m.method === "turn/completed" && m.params.turn?.id === r2.turn.id);
console.log(
  "A turn2 done:",
  A.notes
    .filter((m) => m.method === "item/completed" && m.params.item.type === "agentMessage")
    .map((m) => m.params.item.text),
);
fs.writeFileSync("/tmp/spike-branches-2/cids", JSON.stringify({ T, fork: f.thread.id }));
A.close();
B.close();
