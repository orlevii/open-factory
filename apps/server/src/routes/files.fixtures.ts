import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MAX_TEXT_BYTES } from "@open-factory/shared";
import { png } from "../uploads/fixtures.ts";

/** Writes the workspace tree the file routes' tests share; `outside` points at a folder beyond the factory home. */
export function seedWorkspace(workdir: string): void {
  const put = (name: string, data: string | Buffer) => {
    const file = path.join(workdir, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
  };
  put("AGENTS.md", "# Agent\n");
  put("notes/todo.md", "- one\n");
  put("notes/crlf.txt", "a\r\nb");
  put(".claude-config/settings.json", "{}\n");
  put("pic.png", png(2, 3));
  put("bin.dat", Buffer.from(Array.from({ length: 256 }, (_, i) => i)));
  put("page.html", "<html><body>x</body></html>");
  put("big.txt", "a".repeat(MAX_TEXT_BYTES + 1));
  put("exact.txt", "a".repeat(MAX_TEXT_BYTES));
  put("empty.txt", "");
  for (let i = 0; i < 1005; i++) put(`many/f${String(i).padStart(4, "0")}`, "");
  const outside = mkdtempSync(path.join(tmpdir(), "of-outside-"));
  writeFileSync(path.join(outside, "secret.txt"), "secret\n");
  symlinkSync(outside, path.join(workdir, "outside"));
  symlinkSync("./nope", path.join(workdir, "gone"));
  symlinkSync(".", path.join(workdir, "loop"));
}
