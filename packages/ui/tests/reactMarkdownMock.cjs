const React = require("react");

function ReactMarkdownMock({ children, urlTransform, components }) {
  const text = typeof children === "string" ? children : "";
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const lineStarts = [];
  let offsetAcc = 0;
  for (let i = 0; i < lines.length; i += 1) {
    lineStarts.push(offsetAcc);
    offsetAcc += lines[i].length + 1;
  }

  const stripContainers = (line) => {
    let rest = line;
    while (true) {
      const bq = /^[ ]{0,3}>[ ]?/.exec(rest);
      if (bq) {
        rest = rest.slice(bq[0].length);
        continue;
      }
      const list = /^([ ]{0,3}(?:[-*+]|\d{1,9}[.)])(?:[ ]{1,4}|\t|$))/.exec(rest);
      if (list) {
        rest = rest.slice(list[1].length);
        continue;
      }
      break;
    }
    return rest;
  };

  const elements = [];
  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const inner = stripContainers(rawLine);
    const fenceOpen = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(inner);
    if (fenceOpen) {
      const markerChar = fenceOpen[1][0];
      const markerLen = fenceOpen[1].length;
      const lang = fenceOpen[2].trim().split(/\s+/)[0] || "";
      const startLine = i + 1;
      const startOffset = lineStarts[i];
      const bodyLines = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        const innerJ = stripContainers(lines[j]);
        const closeRe = new RegExp(`^ {0,3}${markerChar}{${markerLen},}[ \\t]*$`);
        if (closeRe.test(innerJ)) {
          closed = true;
          break;
        }
        bodyLines.push(innerJ);
        j += 1;
      }
      const endLineIdx = closed ? j : lines.length - 1;
      const endOffset = lineStarts[endLineIdx] + lines[endLineIdx].length;
      const codeStr = bodyLines.join("\n") + (bodyLines.length > 0 ? "\n" : "");
      const CodeComp = (components && components.code) || "code";
      const PreComp = (components && components.pre) || "pre";
      const codeEl = React.createElement(
        CodeComp,
        {
          className: lang ? `language-${lang}` : undefined,
          node: {
            position: {
              start: { line: startLine, column: 1, offset: startOffset },
              end: { line: endLineIdx + 1, column: lines[endLineIdx].length + 1, offset: endOffset },
            },
          },
        },
        codeStr
      );
      elements.push(React.createElement(PreComp, { key: `fence-${i}` }, codeEl));
      i = closed ? j + 1 : lines.length;
      continue;
    }

    // Indented 4-space code block
    if (/^(?: {4}|\t)\S/.test(rawLine)) {
      const startLine = i + 1;
      const startOffset = lineStarts[i];
      const bodyLines = [];
      let j = i;
      while (j < lines.length && (/^(?: {4}|\t)/.test(lines[j]) || lines[j].trim() === "")) {
        bodyLines.push(lines[j].replace(/^(?: {4}|\t)/, ""));
        j += 1;
      }
      const endLineIdx = j - 1;
      const endOffset = lineStarts[endLineIdx] + lines[endLineIdx].length;
      const CodeComp = (components && components.code) || "code";
      const PreComp = (components && components.pre) || "pre";
      const codeEl = React.createElement(
        CodeComp,
        {
          node: {
            position: {
              start: { line: startLine, column: 1, offset: startOffset },
              end: { line: endLineIdx + 1, column: lines[endLineIdx].length + 1, offset: endOffset },
            },
          },
        },
        bodyLines.join("\n")
      );
      elements.push(React.createElement(PreComp, { key: `indent-${i}` }, codeEl));
      i = j;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(rawLine);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const tag = `h${level}`;
      const HeadingComp = (components && components[tag]) || tag;
      elements.push(React.createElement(HeadingComp, { key: `h-${i}` }, headingMatch[2]));
      i += 1;
      continue;
    }

    // Links inside line (supports multiple inline links per line)
    const linkMatches = [...rawLine.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)];
    if (linkMatches.length > 0) {
      const Anchor = (components && components.a) || "a";
      const childrenNodes = linkMatches.map((m, idx) => {
        const href = urlTransform ? urlTransform(m[2], "href") : m[2];
        return React.createElement(Anchor, { key: `a-${i}-${idx}`, href }, m[1]);
      });
      elements.push(React.createElement("p", { key: `p-${i}` }, childrenNodes));
      i += 1;
      continue;
    }

    if (rawLine.trim()) {
      elements.push(React.createElement("p", { key: `p-${i}` }, rawLine));
    }
    i += 1;
  }

  return React.createElement("div", { "data-testid": "md-stub" }, elements);
}

module.exports = {
  __esModule: true,
  default: ReactMarkdownMock,
};
