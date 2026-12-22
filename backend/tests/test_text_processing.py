import time

from app.utils.text_processing import (
    extract_wiki_link_titles,
    markdown_to_plain_text,
    normalize_markdown,
)


def test_extract_wiki_link_titles_supports_aliases_and_headings() -> None:
    content = "See [[Research Lab]], [[Meeting#Decisions|decision log]], and [[research lab]]."

    assert extract_wiki_link_titles(content) == ["Research Lab", "Meeting"]


def test_normalize_markdown_preserves_indentation() -> None:
    content = "# Heading\r\n\r\n    indented code\r\n\r\n\r\n\r\nText  with  spaces"

    assert normalize_markdown(content) == ("# Heading\n\n    indented code\n\n\nText  with  spaces")


def test_markdown_to_plain_text_uses_wiki_link_alias() -> None:
    content = "## Topic\n\nRead [[Research Lab|the research note]] and **compare** results."

    assert markdown_to_plain_text(content) == (
        "Topic\n\nRead the research note and compare results."
    )


def test_markdown_to_plain_text_drops_tables_tasks_and_emphasis_marks() -> None:
    content = (
        "| Strategy | Read consistency |\n| --- | :---: |\n| Quorum | tunable |\n\n"
        "- [x] Ship **RFC-012**\n- [ ] Index _customer_id_ and order_id\n\n~~old~~ plan"
    )

    assert markdown_to_plain_text(content) == (
        "Strategy Read consistency\nQuorum tunable\n"
        "Ship RFC-012\nIndex customer_id and order_id\n\nold plan"
    )


def test_markdown_to_plain_text_keeps_paragraph_breaks_around_a_table() -> None:
    content = "Intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nNext"

    assert markdown_to_plain_text(content) == "Intro\n\na b\n1 2\n\nNext"


def test_markdown_to_plain_text_keeps_the_code_of_a_fenced_block() -> None:
    content = "Run this:\n```bash\ndocker compose up -d\n```\nThen open `localhost`."

    assert (
        markdown_to_plain_text(content) == "Run this:\ndocker compose up -d\n\nThen open localhost."
    )


def test_markdown_to_plain_text_is_fast_on_long_runs_of_tabs() -> None:
    started = time.perf_counter()
    markdown_to_plain_text("a" + "\t" * 200_000 + "b |")

    assert time.perf_counter() - started < 1.0


def test_markdown_to_plain_text_is_fast_on_unclosed_links() -> None:
    started = time.perf_counter()
    markdown_to_plain_text("![](" * 20_000 + "[\\" * 20_000)

    assert time.perf_counter() - started < 1.0
    assert markdown_to_plain_text("See ![chart](a.png) and [docs](https://x.y).") == (
        "See chart and docs."
    )
    assert markdown_to_plain_text("See [Paris](https://en.wikipedia.org/wiki/Paris_(city)).") == (
        "See Paris."
    )
