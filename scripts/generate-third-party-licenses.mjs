import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const cjsMapPath = path.join(repoRoot, "packages/ui/dist/index.cjs.map");

const OUTPUT_TARGETS = [
  path.join(repoRoot, "THIRD_PARTY_LICENSES.txt"),
  path.join(repoRoot, "packages/ui/THIRD_PARTY_LICENSES.txt"),
  path.join(repoRoot, "apps/demo/public/THIRD_PARTY_LICENSES.txt"),
];

const BEUI_HEADER = `Third-Party Open Source Licenses
================================

1. @beui/agent-progress (beUI / ui-components)
Source: https://beui.dev/r/agent-progress/raw
License Source: https://github.com/starc007/ui-components/blob/main/LICENSE

MIT License

Copyright (c) 2026 Saurabh Chauhan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const LICENSE_FILE_CANDIDATES = [
  "LICENSE",
  "LICENSE.md",
  "LICENSE.txt",
  "LICENSE.MIT",
  "LICENSE.ISC",
  "license",
  "license.md",
  "license.txt",
  "License",
  "License.md",
  "License.txt",
  "COPYING",
  "COPYING.md",
  "COPYING.txt",
];

function normalizeNewlines(text) {
  return text.replace(/\r\n?/g, "\n").trim();
}

function findPackageDirFromSource(mapDir, sourceEntry) {
  const normalized = sourceEntry.replace(/\\/g, "/");
  const nmMarker = "node_modules/";
  const lastNmIdx = normalized.lastIndexOf(nmMarker);
  if (lastNmIdx === -1) return null;

  const afterLastNm = normalized.slice(lastNmIdx + nmMarker.length);
  const segments = afterLastNm.split("/").filter(Boolean);
  if (segments.length === 0) return null;

  const pkgRelParts = segments[0].startsWith("@") ? segments.slice(0, 2) : segments.slice(0, 1);
  if (segments[0].startsWith("@") && pkgRelParts.length < 2) return null;

  const prefixToLastNm = normalized.slice(0, lastNmIdx + nmMarker.length);
  const candidateDir = path.resolve(mapDir, prefixToLastNm, ...pkgRelParts);
  const pkgJsonPath = path.join(candidateDir, "package.json");
  if (!fs.existsSync(pkgJsonPath)) {
    throw new Error(`Missing package.json for bundled source entry: ${sourceEntry}`);
  }
  return candidateDir;
}

function readPackageLicenseText(pkgDir, pkgJson) {
  const entries = fs.readdirSync(pkgDir);
  let matchedFile = null;
  for (const candidate of LICENSE_FILE_CANDIDATES) {
    const found = entries.find((entry) => entry === candidate);
    if (found && fs.statSync(path.join(pkgDir, found)).isFile()) {
      matchedFile = found;
      break;
    }
  }
  if (!matchedFile) {
    const fallback = entries.find((entry) => /^(?:licen[cs]e|copying)/i.test(entry));
    if (fallback && fs.statSync(path.join(pkgDir, fallback)).isFile()) {
      matchedFile = fallback;
    }
  }
  if (!matchedFile) {
    throw new Error(
      `No LICENSE file found for bundled dependency ${pkgJson.name}@${pkgJson.version}`
    );
  }
  const text = normalizeNewlines(fs.readFileSync(path.join(pkgDir, matchedFile), "utf8"));
  if (!text) {
    throw new Error(
      `Empty LICENSE file (${matchedFile}) for bundled dependency ${pkgJson.name}@${pkgJson.version}`
    );
  }
  return { filename: matchedFile, text };
}

function extractRepositoryUrl(pkgJson) {
  if (typeof pkgJson.homepage === "string" && /^https?:\/\//.test(pkgJson.homepage)) {
    return pkgJson.homepage;
  }
  const repo = pkgJson.repository;
  const raw = typeof repo === "string" ? repo : typeof repo?.url === "string" ? repo.url : "";
  if (!raw) return null;
  const cleaned = raw
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/\.git$/, "");
  if (/^https?:\/\//.test(cleaned)) return cleaned;
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cleaned)) {
    return `https://github.com/${cleaned}`;
  }
  return null;
}

export function collectBundledCjsDependencies(mapPath = cjsMapPath) {
  if (!fs.existsSync(mapPath)) {
    throw new Error("packages/ui/dist/index.cjs.map not found. Run `npm run build:ui` first.");
  }
  const mapDir = path.dirname(mapPath);
  const sourcemap = JSON.parse(fs.readFileSync(mapPath, "utf8"));
  const sources = Array.isArray(sourcemap.sources) ? sourcemap.sources : [];

  const byKey = new Map();

  for (const src of sources) {
    if (typeof src !== "string" || !src.includes("node_modules/")) continue;
    const pkgDir = findPackageDirFromSource(mapDir, src);
    if (!pkgDir) continue;

    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
    const name = String(pkgJson.name ?? "").trim();
    const version = String(pkgJson.version ?? "").trim();
    if (!name || !version) {
      throw new Error(`Invalid package.json metadata for bundled source entry: ${src}`);
    }
    const id = `${name}@${version}`;
    if (byKey.has(id)) continue;

    const licenseType =
      typeof pkgJson.license === "string"
        ? pkgJson.license
        : typeof pkgJson.license?.type === "string"
          ? pkgJson.license.type
          : "UNKNOWN";
    const { filename, text } = readPackageLicenseText(pkgDir, pkgJson);
    const sourceUrl = extractRepositoryUrl(pkgJson);

    byKey.set(id, {
      id,
      name,
      version,
      licenseType,
      sourceUrl,
      licenseFilename: filename,
      licenseText: text,
    });
  }

  return [...byKey.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function buildThirdPartyLicensesText(deps) {
  const licenseSummary = [...new Set(deps.map((d) => d.licenseType))].sort().join(", ");
  const sections = [
    BEUI_HEADER,
    [
      "================================================================================",
      `Bundled CommonJS Dependencies (packages/ui/dist/index.cjs)`,
      `Total inlined packages: ${deps.length} (Licenses: ${licenseSummary})`,
      "================================================================================",
    ].join("\n"),
  ];

  deps.forEach((dep, index) => {
    const lines = [
      `${index + 2}. ${dep.id}`,
      `License: ${dep.licenseType}`,
    ];
    if (dep.sourceUrl) {
      lines.push(`Source: ${dep.sourceUrl}`);
    }
    lines.push("", dep.licenseText);
    sections.push(lines.join("\n"));
  });

  return `${sections.join("\n\n--------------------------------------------------------------------------------\n\n")}\n`;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const deps = collectBundledCjsDependencies(cjsMapPath);
  const output = buildThirdPartyLicensesText(deps);
  for (const target of OUTPUT_TARGETS) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, output, "utf8");
  }
  const licenseCounts = {};
  for (const dep of deps) {
    licenseCounts[dep.licenseType] = (licenseCounts[dep.licenseType] ?? 0) + 1;
  }
  console.log(
    JSON.stringify({
      bundledPackagesCount: deps.length,
      licenseCounts,
      targetsWritten: OUTPUT_TARGETS.length,
    })
  );
}
