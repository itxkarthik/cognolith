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

  it("strips nested tags and decodes &amp; last", () => {
    expect(ensureMarkdown("<p><<b>script>x &amp;lt; y</p>", "html")).toBe("script>x &lt; y");
    const started = performance.now();
    ensureMarkdown("<b>" + "<".repeat(60_000) + "<".repeat(60_000) + ">".repeat(60_000), "html");
    expect(performance.now() - started).toBeLessThan(1000);
  });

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
