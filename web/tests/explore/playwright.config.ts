import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "@playwright/test";

const root = resolve(__dirname, "../../..");
const lab = resolve(root, "tmp/explore");
mkdirSync(lab, { recursive: true });
const data = mkdtempSync(resolve(lab, "sqlite-"));

export default defineConfig({
  testMatch: "explore.spec.ts",
  outputDir: resolve(data, "results"),
  timeout: 90000,
  expect: { timeout: 12000 },
  use: {
    baseURL: "http://127.0.0.1:3095",
    channel: process.env.PLAYWRIGHT_CHANNEL,
    viewport: { width: 1200, height: 860 },
    locale: "en-US",
  },
  webServer: [
    {
      cwd: root,
      command: `go run -buildvcs=true ./cmd/memos --addr 127.0.0.1 --port 3096 --data "${data}" --driver sqlite --config-apply off`,
      env: { MEMOS_DSN: "", MEMOS_FNOS_GATEWAY_TLS: "" },
      url: "http://127.0.0.1:3096/healthz",
      timeout: 120000,
    },
    {
      cwd: resolve(root, "web"),
      command: "pnpm exec vite preview --host 127.0.0.1 --port 3095 --strictPort",
      env: { DEV_PROXY_SERVER: "http://127.0.0.1:3096" },
      url: "http://127.0.0.1:3095/sw.js",
    },
  ],
});
