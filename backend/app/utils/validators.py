"""Input sanitization and attack-pattern checks used by the Pydantic schemas."""

import html
import re


def sanitize_plain_text(text: str | None) -> str | None:
    """
    Sanitize plain text to prevent injection attacks.

    This escapes HTML entities and removes control characters.

    Args:
        text: Text to sanitize

    Returns:
        Sanitized text or None
    """
    if text is None:
        return None

    # Escape HTML entities
    text = html.escape(text)

    # Remove control characters (except newlines and tabs)
    text = "".join(char for char in text if ord(char) >= 32 or char in "\n\t\r")

    return text.strip()


def validate_no_xss(value: str | None) -> str | None:
    """
    Validate that string doesn't contain XSS patterns.

    Args:
        value: Value to check

    Returns:
        Validated value or None

    Raises:
        ValueError: If potential XSS detected
    """
    if value is None:
        return None

    # Check for common XSS patterns
    xss_patterns = [
        r"<\s*script[^>]*>",
        r"javascript\s*:",
        r"on[a-z]+\s*=",
        r"<\s*iframe",
        r"<\s*object",
        r"<\s*embed",
    ]

    value_lower = value.lower()
    for pattern in xss_patterns:
        if re.search(pattern, value_lower, re.IGNORECASE):
            raise ValueError("Potential XSS attack detected in input")

    return value


def validate_no_sql_injection(value: str | None) -> str | None:
    """
    Validate that string doesn't contain SQL injection patterns.
    Note: The primary defense is parameterized queries in the ORM.
    This is a secondary defense check.

    Args:
        value: Value to check

    Returns:
        Validated value or None

    Raises:
        ValueError: If potential SQL injection detected
    """
    if value is None:
        return None

    # Check for common SQL injection patterns
    sql_patterns = [
        r"('\s*(OR|AND)\s*'1'\s*=\s*'1)",  # Classic SQL injection
        r"(;\s*DROP\s+TABLE)",
        r"(UNION\s+SELECT)",
        r"(\/\*.*\*\/)",  # SQL comments
        r"(--\s*\n)",
        r"(xp_|sp_)",  # SQL Server extended procedures
    ]

    value_upper = value.upper()
    for pattern in sql_patterns:
        if re.search(pattern, value_upper):
            raise ValueError("Potential SQL injection detected in input")

    return value


# Pydantic field validators (ready to use in models)


