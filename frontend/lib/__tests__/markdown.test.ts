// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import {
  ensureMarkdown,
  extractMarkdownHeadings,
  extractWikiLinkTitles,
  markdownToPlainText,
} from "../markdown";

describe("markdown note helpers", () => {
  it("converts legacy rich text notes to Markdown", () => {
    expect(ensureMarkdown("<h2>Research</h2><p>Read <strong>this</strong>.</p>", "html")).toBe(
      "## Research\n\nRead **this**."
    );
  });

  it("converts every supported element and keeps entities as text", () => {
    const html =
      "<h1>Plan</h1><blockquote><p>Ship it</p><p>Soon</p></blockquote>" +
      "<ul><li>One <em>a</em></li><li><a href=\"https://x.y\">Two</a></li></ul>" +
      "<pre><code>a &lt; b</code></pre><p>Use <code>npm</code>,<br>x &amp;lt; y&nbsp;z</p>" +
      "<script>alert(1)</script>";
    expect(ensureMarkdown(html, "html")).toBe(
      "# Plan\n\n> Ship it\n> \n> Soon\n\n- One *a*\n- [Two](https://x.y)\n\n" +
        "```\na < b\n```\n\nUse `npm`,\nx &lt; y z"
    );
  });

  it("stays fast on malformed HTML", () => {
    const inputs = [
      '<a href="x" '.repeat(20_000),
      "<h1".repeat(20_000),
      "<".repeat(60_000) + ">".repeat(60_000),
    ];
    const started = performance.now();
    for (const input of inputs) ensureMarkdown(input, "html");
    ensureMarkdown("<p".repeat(20_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });

  // jsdom parses deep nesting slowly (a browser caps the tree at ~512 levels), hence the timeout
  it("keeps the text of HTML nested deeper than the stack allows", () => {
    const markdown = ensureMarkdown("<b>x".repeat(5_000), "html");
    expect(markdown.replace(/\*/g, "")).toBe("x".repeat(5_000));
  }, 20_000);

  it("leaves a Markdown note's HTML samples alone", () => {
    const note = "Embed it:\n\n```html\n<div class=\"card\"><b>Hi</b></div>\n```\n\na < b > c";
    expect(ensureMarkdown(note, "markdown")).toBe(note);
  });

  it("extracts headings with source offsets", () => {
    expect(extractMarkdownHeadings("# One\n\nText\n\n## Two")).toEqual([
      { id: "heading-0", title: "One", level: 1, offset: 0 },
      { id: "heading-13", title: "Two", level: 2, offset: 13 },
    ]);
  });

  it("deduplicates Obsidian wiki-link targets", () => {
    expect(extractWikiLinkTitles("[[Research]] [[Meeting#Notes|log]] [[research]]")).toEqual([
      "Research",
      "Meeting",
    ]);
  });

  it("creates readable previews from Markdown", () => {
    expect(markdownToPlainText("## Topic\n\nRead [[Research|the report]] and **compare**.")).toBe(
      "Topic Read the report and compare."
    );
  });

  it("collapses links with parens in the URL, fast on unclosed brackets", () => {
    expect(markdownToPlainText("See [Paris](https://en.wikipedia.org/wiki/Paris_(city)).")).toBe(
      "See Paris."
    );
    const started = performance.now();
    markdownToPlainText("![](".repeat(20_000) + "[\\".repeat(20_000) + "[".repeat(50_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
