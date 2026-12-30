import { defineConfig } from "tsup";

const COMMON_PEER_AND_CJS_EXTERNALS = [
  "react",
  "react-dom",
  "react/jsx-runtime",
  "lucide-react",
  "motion",
  "motion/react",
];

const CJS_BUNDLE_NO_EXTERNAL_REGEX =
  /^(?!(?:react|react-dom|react\/jsx-runtime|lucide-react|motion|motion\/react)(?:\/|$))/;

export default defineConfig([
  // 1. ESM build: keep all direct dependencies external for optimal tree-shaking.
  {
    entry: ["src/index.ts"],
    format: ["esm"],
    dts: true,
    sourcemap: true,
    clean: true,
    external: [...COMMON_PEER_AND_CJS_EXTERNALS, "react-markdown", "remark-gfm"],
    esbuildOptions(options) {
      // Preserve /*! @license MIT ... */ third-party legal notices in built bundles.
      options.legalComments = "inline";
    },
  },
  // 2. CJS build: inline ESM-only dependencies (react-markdown, remark-gfm, and their
  //    unified/remark/rehype/micromark transitive graph) so CommonJS consumers never hit
  //    ERR_REQUIRE_ESM on Node 18/20 or CJS bundlers.
  {
    entry: ["src/index.ts"],
    format: ["cjs"],
    platform: "neutral",
    dts: true,
    sourcemap: true,
    clean: false,
    external: COMMON_PEER_AND_CJS_EXTERNALS,
    noExternal: [CJS_BUNDLE_NO_EXTERNAL_REGEX],
    esbuildOptions(options) {
      options.mainFields = ["module", "main"];
      options.legalComments = "inline";
      options.banner = {
        js: "/*! Includes code adapted from @beui/agent-progress (MIT License, Copyright (c) 2026 Saurabh Chauhan) and bundled third-party dependencies licensed under MIT, ISC, and related permissive licenses. See THIRD_PARTY_LICENSES.txt for the complete notices and license texts. */",
      };
    },
  },
]);
