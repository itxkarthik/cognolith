# Architecture

```mermaid
flowchart LR
    User["Browser"]

    subgraph Frontend["Cognolith frontend :8080"]
        Next["Next.js 16 app"]
        Shell["Authenticated workspace shell"]
        UI["Dashboard, notes, documents, search, chat, graph, settings"]
        APIClient["API client and /api/v1 rewrite"]
        Next --> Shell --> UI --> APIClient
    end

    subgraph Backend["Cognolith API :3000"]
        Migrations["Alembic bootstrap"]
        FastAPI["FastAPI routes"]
        Auth["Session auth, CSRF, email verification"]
        Services["Workspace services"]
        Notes["Notes, folders, tags, wiki links"]
        Documents["Document upload, extraction, chunking, summaries"]
        Search["Hybrid search"]
        Chat["RAG chat orchestration"]
        Graph["Knowledge graph relationships"]
        Backups["Backup export, validation, and restore"]
        Reprocessing["Document extraction and embedding rebuild"]
        Migrations --> FastAPI
        FastAPI --> Auth --> Services
        Services --> Notes
        Services --> Documents
        Services --> Search
        Services --> Chat
        Services --> Graph
        Services --> Backups
        Backups --> Reprocessing --> Documents
    end

    subgraph Database["PostgreSQL + pgvector :5432"]
        Core["Users, sessions, notes, documents, chats"]
        Links["Note links and graph edges"]
        FullText["Full-text indexes"]
        Vectors["Document and note embeddings"]
        OTP["Hashed email OTP records"]
        BackupState["Encrypted Drive tokens, schedules, and operations"]
    end

    subgraph AI["Optional Ollama :11434"]
        ChatModel["Per-user chat model"]
        EmbedModel["Embedding model"]
    end

    subgraph Google["Google OAuth and Drive API"]
        OAuth["Scoped OAuth authorization"]
        AppData["Hidden appDataFolder snapshots"]
        OAuth --> AppData
    end

    SMTP["SMTP or Mailpit :8025"]
    Files["Uploaded file storage"]

    User -->|"HTTP"| Next
    APIClient -->|"Docker network"| FastAPI
    Auth --> OTP
    Auth -->|"Verification email"| SMTP
    Backups --> BackupState
    Backups -->|"Scoped OAuth and snapshot upload"| OAuth
    Backups -->|"Export and restore originals"| Files
    AppData -->|"Verified snapshot download"| Backups
    Notes --> Core
    Notes --> Links
    Documents --> Files
    Documents --> Core
    Documents -->|"Create embeddings"| EmbedModel
    Search --> FullText
    Search --> Vectors
    Graph --> Links
    Chat -->|"Retrieve context"| Search
    Chat -->|"Grounded prompt"| ChatModel
    EmbedModel --> Vectors
    ChatModel -->|"Answer with sources"| Chat
```

The browser communicates with the Next.js application on port `8080`. API calls go through the `/api/v1` rewrite to FastAPI on port `3000`, where authentication, CSRF checks, email verification, and account ownership are enforced before any workspace data is touched.

PostgreSQL stores users, sessions, notes, document metadata, chat history, graph links, full-text indexes, pgvector embeddings, encrypted Google refresh tokens, backup schedules, and operation history. Uploaded files live on the application filesystem. Google Drive snapshots are checksum-validated ZIP archives stored in the connected account's hidden application-data folder. Restore replaces the workspace from a verified snapshot, then rebuilds derived document text, chunks, summaries, and embeddings. Alembic runs before the backend starts so schema changes are versioned instead of inferred at runtime, including the pgvector embedding tables. The API runs as a single async process: model calls go to Ollama and database work runs off the event loop, so one process serves several users at once, and per-chat generation locks, cancel signals and rate limits stay exact in memory. An upload returns as soon as the file is stored; extraction, embedding and the summary then run as background tasks in the API (`DOCUMENT_PROCESSING_CONCURRENCY` at a time) while the document page polls its status. The `documents.status` column is the durable record: documents still `processing` when the API starts were interrupted by a restart and are processed again. Ollama is optional: Cognolith can run without local AI, while chat, semantic search, summaries, and embeddings become richer when the configured models are available.

Key directories:

```text
frontend/app/          Next.js routes
frontend/components/   UI and feature components
frontend/lib/          API clients, hooks, and utilities
frontend/store/        Zustand stores
backend/app/api/       FastAPI routes
backend/app/services/  Application services
backend/app/models/    SQLModel database models
backend/app/schemas/   Request and response schemas
```

## Notes and the knowledge graph

Notes are stored as Markdown. Link notes by title:

```markdown
This idea extends [[Distributed Systems]].
```

Saving the note creates a directed graph relationship. Renaming or deleting the wiki link updates that relationship. The graph also supports manually created `related`, `parent`, and `child` links.


---

[Back to README](../README.md)
