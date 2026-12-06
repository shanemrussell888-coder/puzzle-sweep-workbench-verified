/* CLI runner for the btc-core self-test. */
import { runSelfTest } from "./selftest";

const report = await runSelfTest();
for (const r of report.results) {
  process.stdout.write(`${r.status === "pass" ? "PASS" : "FAIL"}  ${r.label} — ${r.detail}\n`);
}
process.stdout.write(`\n${report.passed} passed, ${report.failed} failed\n`);
if (report.failed) process.exit(1);

declare const process: { stdout: { write(s: string): void }; exit(code: number): never };
