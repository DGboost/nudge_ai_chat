const { TextEncoder, TextDecoder } = require("node:util");

if (typeof globalThis.TextEncoder === "undefined") {
  globalThis.TextEncoder = TextEncoder;
}
if (typeof globalThis.TextDecoder === "undefined") {
  globalThis.TextDecoder = TextDecoder;
}
if (typeof globalThis.Headers === "undefined" && typeof Headers !== "undefined") {
  globalThis.Headers = Headers;
}
