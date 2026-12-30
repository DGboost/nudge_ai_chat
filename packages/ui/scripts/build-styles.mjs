import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const distDir = path.join(pkgRoot, "dist");

const cssFiles = [
  "src/styles/shell.css",
  "src/styles/workArea.css",
  "src/styles/aiChat.css",
];

fs.mkdirSync(distDir, { recursive: true });

const licenseBanner = `/*!
 * @nudge-ai/chat-ui — Scoped Stylesheet
 * Includes styles adapted from @beui/agent-progress (MIT License, Copyright (c) 2026 Saurabh Chauhan).
 * See THIRD_PARTY_LICENSES.txt for full license text.
 */
`;

const combined = [
  licenseBanner,
  ...cssFiles.map((rel) => {
    const abs = path.join(pkgRoot, rel);
    return `/* === ${rel} === */\n${fs.readFileSync(abs, "utf8")}`;
  }),
].join("\n\n");

fs.writeFileSync(path.join(distDir, "styles.css"), combined, "utf8");
