import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectBundledCjsDependencies } from "./generate-third-party-licenses.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const uiPkgDir = path.join(repoRoot, "packages/ui");
const uiPkgJson = JSON.parse(fs.readFileSync(path.join(uiPkgDir, "package.json"), "utf8"));
const lockJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "package-lock.json"), "utf8"));
const cjsMapPath = path.join(uiPkgDir, "dist/index.cjs.map");

const LICENSE_PATHS = [
  path.join(repoRoot, "THIRD_PARTY_LICENSES.txt"),
  path.join(repoRoot, "packages/ui/THIRD_PARTY_LICENSES.txt"),
  path.join(repoRoot, "apps/demo/public/THIRD_PARTY_LICENSES.txt"),
];

/**
 * Resolves the exact transitive dependency closure of `rootDeps` from `package-lock.json`
 * so the isolated consumer `node_modules` exposes ONLY declared dependencies + peers
 * (never undeclared workspace/dev packages like jest, vite, eslint, etc.).
 */
function resolveDeclaredTopLevelPackages(rootDepNames) {
  const lockPackages = lockJson.packages ?? {};
  const visitedLockKeys = new Set();
  const topLevelPkgNames = new Set();
  const queue = [];

  const resolveFromParent = (parentLockKey, depName) => {
    const candidates = [];
    if (parentLockKey) {
      candidates.push(`${parentLockKey}/node_modules/${depName}`);
      // Walk up any nested node_modules chain to root node_modules
      let cur = parentLockKey;
      while (cur.includes("/node_modules/")) {
        cur = cur.slice(0, cur.lastIndexOf("/node_modules/"));
        candidates.push(`${cur}/node_modules/${depName}`);
      }
    }
    candidates.push(`node_modules/${depName}`);
    for (const key of candidates) {
      if (lockPackages[key]) return key;
    }
    return null;
  };

  for (const name of rootDepNames) {
    const lockKey = resolveFromParent("", name);
    assert.ok(lockKey, `Declared dependency "${name}" not found in package-lock.json`);
    queue.push(lockKey);
  }

  while (queue.length > 0) {
    const lockKey = queue.shift();
    if (!lockKey || visitedLockKeys.has(lockKey)) continue;
    visitedLockKeys.add(lockKey);

    // Record top-level node_modules/<pkg> (or node_modules/@scope/<pkg>)
    if (lockKey.startsWith("node_modules/")) {
      const rest = lockKey.slice("node_modules/".length);
      const parts = rest.split("/");
      const topName = parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
      if (topName !== "@nudge-ai/chat-ui") {
        topLevelPkgNames.add(topName);
      }
    }

    const entry = lockPackages[lockKey];
    if (!entry) continue;
    const childDeps = {
      ...(entry.dependencies ?? {}),
      ...(entry.optionalDependencies ?? {}),
      ...(entry.peerDependencies ?? {}),
    };
    for (const childName of Object.keys(childDeps)) {
      const resolvedKey = resolveFromParent(lockKey, childName);
      if (resolvedKey && !visitedLockKeys.has(resolvedKey)) {
        queue.push(resolvedKey);
      }
    }
  }

  return [...topLevelPkgNames].sort();
}

function symlinkDeclaredPackages(rootNm, targetNm, pkgNames) {
  for (const pkgName of pkgNames) {
    const src = path.join(rootNm, pkgName);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(targetNm, pkgName);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (!fs.existsSync(dest)) {
      fs.symlinkSync(src, dest);
    }
  }
}

function checkCssScoping(css) {
  const unscoped = [];
  const splitCommas = (sel) => {
    const out = [];
    let cur = "";
    let d = 0;
    for (const ch of sel) {
      if (ch === "(" || ch === "[") d += 1;
      else if (ch === ")" || ch === "]") d = Math.max(0, d - 1);
      if (ch === "," && d === 0) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };
  const walk = (src) => {
    let k = 0;
    const len = src.length;
    const readLocalBlock = (start) => {
      let depth = 0;
      let j = start;
      while (j < len) {
        if (src.slice(j, j + 2) === "/*") {
          const end = src.indexOf("*/", j + 2);
          j = end === -1 ? len : end + 2;
          continue;
        }
        if (src[j] === "{") depth += 1;
        else if (src[j] === "}") {
          depth -= 1;
          if (depth === 0) return j;
        }
        j += 1;
      }
      return len - 1;
    };
    while (k < len) {
      if (src.slice(k, k + 2) === "/*") {
        const end = src.indexOf("*/", k + 2);
        k = end === -1 ? len : end + 2;
        continue;
      }
      if (/\s/.test(src[k])) {
        k += 1;
        continue;
      }
      if (src[k] === "@") {
        let j = k;
        while (j < len && src[j] !== "{" && src[j] !== ";") j += 1;
        if (src[j] === ";") {
          k = j + 1;
          continue;
        }
        const header = src.slice(k, j).trim();
        const end = readLocalBlock(j);
        if (/^@(?:media|supports|container|layer)\b/.test(header)) {
          walk(src.slice(j + 1, end));
        }
        k = end + 1;
        continue;
      }
      let j = k;
      while (j < len && src[j] !== "{") j += 1;
      if (j >= len) break;
      const sel = src.slice(k, j);
      const end = readLocalBlock(j);
      for (const part of splitCommas(sel)) {
        if (part && !part.includes(".ai-chat-root")) {
          unscoped.push(part);
        }
      }
      k = end + 1;
    }
  };
  walk(css);
  return unscoped;
}

function runCommand(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function verifyThirdPartyLicensesBySection(licenseText, bundledDeps) {
  const divider = "\n\n--------------------------------------------------------------------------------\n\n";
  const sections = licenseText.split(divider).map((s) => s.trim()).filter(Boolean);
  assert.ok(sections.length >= 3, "THIRD_PARTY_LICENSES.txt missing expected sections");

  // Section 0 must be @beui/agent-progress with full MIT notice
  assert.ok(
    sections[0].includes("1. @beui/agent-progress"),
    "Section 1 must be @beui/agent-progress"
  );
  assert.ok(
    sections[0].includes("Copyright (c) 2026 Saurabh Chauhan"),
    "@beui/agent-progress section missing copyright"
  );
  assert.ok(
    sections[0].includes("Permission is hereby granted, free of charge"),
    "@beui/agent-progress section missing MIT permission notice"
  );

  // Map every numbered bundled dependency section (`N. name@version`) strictly by section
  const packageSections = new Map();
  for (const section of sections.slice(2)) {
    const firstLine = section.split("\n")[0]?.trim() ?? "";
    const match = /^\d+\.\s+(.+)$/.exec(firstLine);
    assert.ok(match, `Malformed license section header: ${firstLine}`);
    const pkgId = match[1].trim();
    assert.equal(packageSections.has(pkgId), false, `Duplicate license section for ${pkgId}`);
    packageSections.set(pkgId, section);
  }

  assert.equal(
    packageSections.size,
    bundledDeps.length,
    `License section count (${packageSections.size}) does not match bundled CJS deps (${bundledDeps.length})`
  );

  for (const dep of bundledDeps) {
    const section = packageSections.get(dep.id);
    assert.ok(section, `THIRD_PARTY_LICENSES.txt missing dedicated section for ${dep.id}`);
    assert.ok(
      section.includes(`License: ${dep.licenseType}`),
      `Section ${dep.id} missing exact SPDX license header (License: ${dep.licenseType})`
    );
    assert.ok(
      section.includes(dep.licenseText),
      `Section ${dep.id} missing verbatim LICENSE file text`
    );
  }
}

function extractTraceBlock(traceOutput, fileBasename) {
  const escaped = fileBasename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startRe = new RegExp(
    `======== Resolving module '@nudge-ai/chat-ui' from '[^']*${escaped}'\\. ========`
  );
  const match = startRe.exec(traceOutput);
  assert.ok(match, `tsc --traceResolution missing module resolution block for ${fileBasename}`);
  const startIdx = match.index;
  const nextIdx = traceOutput.indexOf("======== Resolving module ", startIdx + match[0].length);
  return nextIdx === -1 ? traceOutput.slice(startIdx) : traceOutput.slice(startIdx, nextIdx);
}

// 1. Pack @nudge-ai/chat-ui tarball into an isolated temporary consumer directory
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nudge-ai-chat-consumer-"));

try {
  const packOut = runCommand("npm", ["pack", "--pack-destination", tmpRoot], uiPkgDir).trim();
  const tarballName = packOut.split(/\r?\n/).filter(Boolean).pop();
  assert.ok(tarballName && tarballName.endsWith(".tgz"), `Unexpected npm pack output: ${packOut}`);
  const tarballPath = path.join(tmpRoot, tarballName);

  const consumerDir = path.join(tmpRoot, "consumer");
  const consumerNm = path.join(consumerDir, "node_modules");
  const unpackedPkgDir = path.join(consumerNm, "@nudge-ai", "chat-ui");
  fs.mkdirSync(unpackedPkgDir, { recursive: true });

  // Extract packed tarball as real node_modules/@nudge-ai/chat-ui
  runCommand("tar", ["-xzf", tarballPath, "-C", unpackedPkgDir, "--strip-components=1"], tmpRoot);

  // NB5: Expose ONLY declared dependencies + peerDependencies transitive closure from package-lock.json
  const rootNm = path.join(repoRoot, "node_modules");
  const declaredRoots = [
    ...Object.keys(uiPkgJson.dependencies ?? {}),
    ...Object.keys(uiPkgJson.peerDependencies ?? {}),
  ];
  const runtimeClosure = resolveDeclaredTopLevelPackages(declaredRoots);
  symlinkDeclaredPackages(rootNm, consumerNm, runtimeClosure);

  // Verify undeclared dev tools are strictly absent from runtime consumer node_modules
  assert.equal(fs.existsSync(path.join(consumerNm, "jest")), false, "Undeclared jest leaked into consumer");
  assert.equal(fs.existsSync(path.join(consumerNm, "vite")), false, "Undeclared vite leaked into consumer");
  assert.equal(fs.existsSync(path.join(consumerNm, "eslint")), false, "Undeclared eslint leaked into consumer");

  // 2. Static bundle integrity checks directly on packed tarball files
  const cjsPath = path.join(unpackedPkgDir, "dist/index.cjs");
  const esmPath = path.join(unpackedPkgDir, "dist/index.js");
  const cssPath = path.join(unpackedPkgDir, "dist/styles.css");
  const packedLicensePath = path.join(unpackedPkgDir, "THIRD_PARTY_LICENSES.txt");

  const cjsSource = fs.readFileSync(cjsPath, "utf8");
  const esmSource = fs.readFileSync(esmPath, "utf8");
  const cssSource = fs.readFileSync(cssPath, "utf8");

  const requireMatches = [...cjsSource.matchAll(/\brequire\((["'])([^"']+)\1\)/g)].map((m) => m[2]);
  const allowedCjsRequires = new Set([
    "react",
    "react-dom",
    "react/jsx-runtime",
    "lucide-react",
    "motion",
    "motion/react",
  ]);
  const disallowedCjsRequires = requireMatches.filter((pkg) => !allowedCjsRequires.has(pkg));
  assert.equal(
    disallowedCjsRequires.length,
    0,
    `Unexpected require() in packed dist/index.cjs: ${disallowedCjsRequires.join(", ")}`
  );

  assert.equal(/process\.env\.PUBLIC_URL/.test(cjsSource), false, "dist/index.cjs contains process.env.PUBLIC_URL");
  assert.equal(/process\.env\.PUBLIC_URL/.test(esmSource), false, "dist/index.js contains process.env.PUBLIC_URL");
  assert.equal(
    /(?<![a-zA-Z0-9_$.])process\.env\b/.test(esmSource),
    false,
    "dist/index.js contains unguarded process.env"
  );
  assert.equal(
    /(?<![a-zA-Z0-9_$.])process\.env\b/.test(cjsSource),
    false,
    "dist/index.cjs contains unguarded process.env"
  );

  // Legal notices preserved in built artifacts
  assert.ok(cjsSource.includes("Saurabh Chauhan"), "dist/index.cjs missing MIT legal comment");
  assert.ok(cjsSource.includes("THIRD_PARTY_LICENSES.txt"), "dist/index.cjs missing THIRD_PARTY_LICENSES reference");
  assert.ok(
    !cjsSource.includes("Includes bundled MIT-licensed markdown libraries"),
    "dist/index.cjs banner must not inaccurately claim all bundled deps are MIT-only"
  );
  assert.ok(esmSource.includes("Saurabh Chauhan"), "dist/index.js missing MIT legal comment");
  assert.ok(cssSource.includes("Saurabh Chauhan"), "dist/styles.css missing MIT legal comment");

  // CSS scoping check
  const unscopedSelectors = checkCssScoping(cssSource);
  assert.equal(
    unscopedSelectors.length,
    0,
    `Unscoped selectors in dist/styles.css: ${unscopedSelectors.slice(0, 5).join(", ")}`
  );

  // 3. B3 + NB5: Third-Party License byte-equality + per-section verification for all bundled CJS deps
  const rootLicenseBytes = fs.readFileSync(LICENSE_PATHS[0]);
  for (const licensePath of [...LICENSE_PATHS.slice(1), packedLicensePath]) {
    const otherBytes = fs.readFileSync(licensePath);
    assert.ok(
      rootLicenseBytes.equals(otherBytes),
      `THIRD_PARTY_LICENSES.txt mismatch between ${LICENSE_PATHS[0]} and ${licensePath}`
    );
  }
  const licenseText = rootLicenseBytes.toString("utf8").replace(/\r\n?/g, "\n");
  assert.equal(
    /\/(?:tmp|home|root|Users)\//.test(licenseText),
    false,
    "THIRD_PARTY_LICENSES.txt must not leak local filesystem paths"
  );

  const bundledDeps = collectBundledCjsDependencies(cjsMapPath);
  assert.ok(bundledDeps.length > 0, "Expected bundled CJS dependencies in dist/index.cjs.map");
  verifyThirdPartyLicensesBySection(licenseText, bundledDeps);

  // 4. Real package-name CJS consumer SSR test in strictly isolated runtime node_modules
  const cjsConsumerScript = path.join(consumerDir, "verify-cjs.cjs");
  fs.writeFileSync(
    cjsConsumerScript,
    `
const assert = require("node:assert/strict");
const React = require("react");
const ReactDOMServer = require("react-dom/server");
const mod = require("@nudge-ai/chat-ui");
const cssResolved = require.resolve("@nudge-ai/chat-ui/styles.css");
assert.ok(cssResolved.endsWith("styles.css"));

const warnings = [];
const origErr = console.error;
const origWarn = console.warn;
console.error = (...args) => warnings.push(args.join(" "));
console.warn = (...args) => warnings.push(args.join(" "));
try {
  const mdHtml = ReactDOMServer.renderToString(
    React.createElement(mod.StreamingMarkdown, {
      content: "| A | B |\\n|---|---|\\n| 1 | [ok](https://example.com) [bad](/\\\\evil.com) |"
    })
  );
  assert.ok(mdHtml.includes("<table"), "CJS SSR missing <table");
  assert.ok(mdHtml.includes('href="https://example.com"'), "CJS SSR missing link");
  assert.equal(mdHtml.includes("evil.com"), false, "CJS SSR leaked /\\\\evil.com link");

  const shellHtml = ReactDOMServer.renderToString(
    React.createElement(mod.AiChatShell, {
      userId: "ssr-user",
      storage: mod.createMemorySessionAdapter(),
      notesStorage: mod.createMemoryQuickNotesAdapter(),
      theme: "light"
    })
  );
  assert.ok(shellHtml.includes("ai-chat-root"));

  const subHtml = ReactDOMServer.renderToString(
    React.createElement(
      mod.AiChatRoot,
      { theme: "light" },
      React.createElement(mod.AgentProgress, { label: "SSR Check", running: false, elapsedSeconds: 0.4 }),
      React.createElement(mod.AgentDisclosure, { open: true }, "body"),
      React.createElement(mod.AgentCodeBlock, { code: "const x = 1;", language: "typescript" }),
      React.createElement(mod.PromptComposer, {
        value: "",
        model: "balanced",
        isMock: true,
        isStreaming: false,
        variant: "start",
        onValueChange: () => {},
        onModelChange: () => {},
        onSubmit: () => {},
        onStop: () => {}
      }),
      React.createElement(mod.MessageScroller, {
        scrollSignal: "1",
        sessionKey: "s1",
        turnSubmitSignal: 0,
        busy: false,
        label: "SSR Scroller"
      }, React.createElement("div", null, "msg"))
    )
  );
  assert.ok(subHtml.includes("ai-chat-root"));
} finally {
  console.error = origErr;
  console.warn = origWarn;
}
assert.equal(warnings.length, 0, "CJS SSR emitted warnings: " + warnings.join(" | "));
console.log("CJS_CONSUMER_OK");
`,
    "utf8"
  );
  const cjsOut = runCommand(process.execPath, [cjsConsumerScript], consumerDir).trim();
  assert.equal(cjsOut, "CJS_CONSUMER_OK");

  // 5. Real package-name ESM consumer SSR test in strictly isolated runtime node_modules
  const esmConsumerScript = path.join(consumerDir, "verify-esm.mjs");
  fs.writeFileSync(
    esmConsumerScript,
    `
import assert from "node:assert/strict";
import React from "react";
import ReactDOMServer from "react-dom/server";
import * as mod from "@nudge-ai/chat-ui";

const warnings = [];
const origErr = console.error;
const origWarn = console.warn;
console.error = (...args) => warnings.push(args.join(" "));
console.warn = (...args) => warnings.push(args.join(" "));
try {
  const mdHtml = ReactDOMServer.renderToString(
    React.createElement(mod.StreamingMarkdown, {
      content: "| A | B |\\n|---|---|\\n| 1 | [ok](https://example.com) [bad](/\\\\evil.com) |"
    })
  );
  assert.ok(mdHtml.includes("<table"), "ESM SSR missing <table");
  assert.ok(mdHtml.includes('href="https://example.com"'), "ESM SSR missing link");
  assert.equal(mdHtml.includes("evil.com"), false, "ESM SSR leaked /\\\\evil.com link");

  const shellHtml = ReactDOMServer.renderToString(
    React.createElement(mod.AiChatShell, {
      userId: "ssr-user",
      storage: mod.createMemorySessionAdapter(),
      notesStorage: mod.createMemoryQuickNotesAdapter(),
      theme: "dark"
    })
  );
  assert.ok(shellHtml.includes("ai-chat-root"));
} finally {
  console.error = origErr;
  console.warn = origWarn;
}
assert.equal(warnings.length, 0, "ESM SSR emitted warnings: " + warnings.join(" | "));
console.log("ESM_CONSUMER_OK");
`,
    "utf8"
  );
  const esmOut = runCommand(process.execPath, [esmConsumerScript], consumerDir).trim();
  assert.equal(esmOut, "ESM_CONSUMER_OK");

  // 6. NB5: Isolated TypeScript NodeNext check (adding ONLY @types/react + @types/react-dom closure)
  const tsConsumerDir = path.join(tmpRoot, "ts-consumer");
  const tsConsumerNm = path.join(tsConsumerDir, "node_modules");
  const tsUnpackedPkgDir = path.join(tsConsumerNm, "@nudge-ai", "chat-ui");
  fs.mkdirSync(tsUnpackedPkgDir, { recursive: true });
  runCommand("tar", ["-xzf", tarballPath, "-C", tsUnpackedPkgDir, "--strip-components=1"], tmpRoot);
  const tsClosure = resolveDeclaredTopLevelPackages([
    ...declaredRoots,
    "@types/react",
    "@types/react-dom",
  ]);
  symlinkDeclaredPackages(rootNm, tsConsumerNm, tsClosure);

  fs.writeFileSync(
    path.join(tsConsumerDir, "package.json"),
    JSON.stringify({ name: "ts-consumer-smoke", private: true, type: "module" }, null, 2),
    "utf8"
  );
  fs.writeFileSync(
    path.join(tsConsumerDir, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          jsx: "react-jsx",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ["consumer-esm.mts", "consumer-cjs.cts"],
      },
      null,
      2
    ),
    "utf8"
  );
  fs.writeFileSync(
    path.join(tsConsumerDir, "consumer-esm.mts"),
    `
import {
  AiChat,
  AiChatRoot,
  AiChatShell,
  StreamingMarkdown,
  createHttpSseTransport,
  createMemoryQuickNotesAdapter,
  createMemorySessionAdapter,
  type AiChatProps,
  type QuickNotesStorageAdapter,
} from "@nudge-ai/chat-ui";

export const esmTransport = createHttpSseTransport({ baseUrl: "/api" });
export const esmNotes: QuickNotesStorageAdapter = createMemoryQuickNotesAdapter();
export const esmProps: AiChatProps = {
  userId: "u1",
  transport: esmTransport,
  storage: createMemorySessionAdapter(),
  theme: "light",
};
export const esmRefs = [AiChat, AiChatRoot, AiChatShell, StreamingMarkdown];
`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(tsConsumerDir, "consumer-cjs.cts"),
    `
import {
  AiChat,
  AiChatRoot,
  AiChatShell,
  StreamingMarkdown,
  createHttpSseTransport,
  createMemoryQuickNotesAdapter,
  createMemorySessionAdapter,
  type AiChatProps,
  type QuickNotesStorageAdapter,
} from "@nudge-ai/chat-ui";

export const cjsTransport = createHttpSseTransport({ baseUrl: "/api" });
export const cjsNotes: QuickNotesStorageAdapter = createMemoryQuickNotesAdapter();
export const cjsProps: AiChatProps = {
  userId: "u1",
  transport: cjsTransport,
  storage: createMemorySessionAdapter(),
  theme: "dark",
};
export const cjsRefs = [AiChat, AiChatRoot, AiChatShell, StreamingMarkdown];
`,
    "utf8"
  );

  const tscBin = path.join(repoRoot, "node_modules/.bin/tsc");
  const tscTrace = runCommand(tscBin, ["-p", "tsconfig.json", "--traceResolution"], tsConsumerDir);

  // Per-file trace verification: .mts MUST resolve index.d.ts; .cts MUST resolve index.d.cts
  const esmTraceBlock = extractTraceBlock(tscTrace, "consumer-esm.mts");
  const cjsTraceBlock = extractTraceBlock(tscTrace, "consumer-cjs.cts");
  assert.ok(
    esmTraceBlock.includes("@nudge-ai/chat-ui/dist/index.d.ts"),
    `consumer-esm.mts did not resolve dist/index.d.ts:\n${esmTraceBlock}`
  );
  assert.equal(
    esmTraceBlock.includes("@nudge-ai/chat-ui/dist/index.d.cts"),
    false,
    `consumer-esm.mts unexpectedly resolved dist/index.d.cts:\n${esmTraceBlock}`
  );
  assert.ok(
    cjsTraceBlock.includes("@nudge-ai/chat-ui/dist/index.d.cts"),
    `consumer-cjs.cts did not resolve dist/index.d.cts:\n${cjsTraceBlock}`
  );
  assert.equal(
    cjsTraceBlock.includes("@nudge-ai/chat-ui/dist/index.d.ts"),
    false,
    `consumer-cjs.cts unexpectedly resolved dist/index.d.ts:\n${cjsTraceBlock}`
  );

  const licenseCounts = {};
  for (const dep of bundledDeps) {
    licenseCounts[dep.licenseType] = (licenseCounts[dep.licenseType] ?? 0) + 1;
  }

  console.log(
    JSON.stringify({
      tarballVerified: tarballName,
      isolatedRuntimeDepCount: runtimeClosure.length,
      cjsRequires: [...new Set(requireMatches)],
      unscopedCssSelectors: unscopedSelectors.length,
      bundledLicenseCount: bundledDeps.length,
      bundledLicenseTypes: licenseCounts,
      thirdPartyPerSectionVerified: true,
      thirdPartyFilesByteIdentical: true,
      cjsConsumerSsrOk: true,
      esmConsumerSsrOk: true,
      ssrWarnings: 0,
      nodeNextEsmResolvedDts: true,
      nodeNextCjsResolvedDcts: true,
    })
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
