#!/usr/bin/env python3
"""The page must not scroll sideways at 320px: the brand subtitle and the
tier tabs must wrap under the 460px media query, and only there."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HTML = (ROOT / "site" / "index.html").read_text(encoding="utf-8")


def media_block(css, query):
    start = css.index(f"@media (max-width: {query})")
    brace = css.index("{", start)
    depth = 0
    for i in range(brace, len(css)):
        if css[i] == "{":
            depth += 1
        elif css[i] == "}":
            depth -= 1
            if depth == 0:
                return css[brace + 1:i]
    raise AssertionError(f"unterminated media query {query}")


def rule(block, selector):
    m = re.search(re.escape(selector) + r"\s*\{([^}]*)\}", block)
    assert m, f"missing rule {selector!r}"
    return m.group(1)


def main():
    small = media_block(HTML, "460px")

    sub = rule(small, ".brand .sub")
    assert re.search(r"white-space\s*:\s*normal", sub), (
        f".brand .sub must wrap under 460px, got: {sub.strip()}"
    )

    bar = rule(small, ".tier-bar")
    assert re.search(r"flex-wrap\s*:\s*wrap", bar), (
        f".tier-bar must wrap under 460px, got: {bar.strip()}"
    )

    # Must not change above 460px: base rules keep the single-line / nowrap
    # behaviour, so 412px and desktop keep their current layout.
    head = HTML[:HTML.index("@media (max-width: 1060px)")]
    assert re.search(r"white-space\s*:\s*nowrap", rule(head, ".brand .sub")), (
        "base .brand .sub should stay nowrap"
    )
    assert "flex-wrap" not in rule(head, ".tier-bar"), (
        "base .tier-bar should stay nowrap (no flex-wrap)"
    )

    print("site 320px wrap test passed")


if __name__ == "__main__":
    main()
