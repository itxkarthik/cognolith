export interface MarkdownHeading {
  id: string;
  title: string;
  level: number;
  offset: number;
}

export function htmlToMarkdown(content: string): string {
  // The browser's parser, not regexes: linear on any input, and the parsed document is inert (no scripts, no loads)
  const body = new DOMParser().parseFromString(content, "text/html").body;
  return nodeToMarkdown(body).replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

// Below this depth only the text is kept, so absurdly nested HTML can't overflow the stack
const MAX_DEPTH = 100;

function nodeToMarkdown(node: Node, depth = 0): string {
  if (node.nodeType === Node.TEXT_NODE || depth > MAX_DEPTH) return node.textContent ?? "";
  if (!(node instanceof Element)) return "";
  const inner = () => Array.from(node.childNodes, (child) => nodeToMarkdown(child, depth + 1)).join("");
  const tag = node.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) return `${"#".repeat(Number(tag[1]))} ${inner().trim()}\n\n`;
  switch (tag) {
    case "script":
    case "style":
    case "template":
      return "";
    case "br":
      return "\n";
    case "p":
      return `${inner()}\n\n`;
    case "blockquote":
      return `${inner().trim().split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    case "pre":
      return `\`\`\`\n${node.textContent ?? ""}\n\`\`\`\n\n`;
    case "code":
      return `\`${node.textContent ?? ""}\``;
    case "strong":
    case "b":
      return `**${inner()}**`;
    case "em":
    case "i":
      return `*${inner()}*`;
    case "li":
      return `- ${inner().trim()}\n`;
    case "ul":
    case "ol":
      return `\n${inner()}\n`;
    case "a": {
      const href = node.getAttribute("href");
      return href ? `[${inner()}](${href})` : inner();
    }
    default:
      return inner();
  }
}

export function ensureMarkdown(content: string, contentType?: string): string {
  // Trust a stated type: a Markdown note may hold HTML in a code sample, which converting would strip
  const isHtml = contentType ? contentType === "html" : /<\/?[a-z][^<>]*>/i.test(content);
  return isHtml ? htmlToMarkdown(content) : content;
}

export function extractMarkdownHeadings(content: string): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  const pattern = /^(#{1,3})\s+(.+)$/gm;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(content)) !== null && headings.length < 24) {
    headings.push({
      id: `heading-${match.index}`,
      title: stripMarkdown(match[2]),
      level: match[1].length,
      offset: match.index,
    });
  }

  return headings;
}

export function extractWikiLinkTitles(content: string): string[] {
  const titles: string[] = [];
  const seen = new Set<string>();

  for (const match of content.matchAll(/\[\[([^\[\]\n]+?)\]\]/g)) {
    const title = match[1].split("|", 1)[0].split("#", 1)[0].trim();
    const key = title.toLocaleLowerCase();
    if (title && !seen.has(key)) {
      seen.add(key);
      titles.push(title);
    }
  }

  return titles;
}

export function markdownToPlainText(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, " ")
    // No "[" inside a match, as in the backend's patterns: keeps these linear on runs of brackets
    .replace(/\[\[([^[\]|#]+)(?:#[^[\]|]+)?(?:\|([^[\]]+))?\]\]/g, (_, title, alias) => alias || title)
    .replace(/!\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/\[([^[\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-+*]|\d+\.)\s+/gm, "")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function stripMarkdown(content: string): string {
  return content.replace(/[`*_~]/g, "").trim();
}
