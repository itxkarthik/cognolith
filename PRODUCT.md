# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Self-hosters in general: people who want a private knowledge workspace on their own machine or server, with local AI instead of a cloud service. They use it as a daily tool, on desktop and on phones.

## Product Purpose

Cognolith is a self-hosted knowledge workspace. It keeps connected Markdown notes and ingested documents in one place, and lets people search and chat over both. Writing linked notes and asking questions of documents matter equally: neither is a side feature of the other. Success is a workspace people return to every day because finding and connecting what they know is faster than anywhere else.

## Positioning

Everything stays on the user's own infrastructure: PostgreSQL with pgvector, optional local models through Ollama, optional Google Drive backups. Notes, documents and chats share one hybrid (full-text plus semantic) search and one knowledge graph.

## Operating Context

- Runs with Docker Compose; the frontend is served on port 8080 and the FastAPI backend on port 3000.
- Used in long sessions: writing, reading, and chatting side by side, so the interface must stay calm over hours.
- Works offline for note edits (queued and synced later) and on phones.

## Capabilities and Constraints

- Markdown notes with live preview, `[[wiki links]]`, backlinks, nested folders, tags, templates, daily notes and version history.
- Document ingestion: PDF, DOCX, PPTX, EPUB, HTML, CSV, Markdown, text, and OCR for images and scanned PDFs.
- Hybrid search across documents, notes and chats; it falls back to text matches when no embedding model is available.
- Chat grounded in documents and notes, with sources.
- Full and local knowledge graph views.
- Trash with restore; accounts with email verification, signed-in devices, optional two-factor sign-in.
- Stack: Next.js (App Router), Tailwind CSS v4, shadcn-style components; FastAPI, SQLModel, PostgreSQL.

## Brand Commitments

- Name: Cognolith.
- The redesign approved on 2026-12-01 is binding for this product's interface (recorded in DESIGN.md). Generic, gradient-heavy "AI-looking" styling was rejected.

## Evidence on Hand

- Logo artwork: `.docs/img/logo_img.png`.
- No testimonials, user counts or benchmarks exist; do not invent any.

## Product Principles

1. Notes and documents are equal citizens: every surface that shows one should know about the other.
2. The user's data and machine come first: nothing implies a cloud service the product does not use.
3. Calm over long sessions: the interface recedes so writing and reading lead.
4. Every feature works on a phone, not only on desktop.
