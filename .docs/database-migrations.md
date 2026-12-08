# Database migrations

Alembic is the authoritative schema manager. The backend applies pending migrations before Uvicorn starts. Before the first upgrade of an existing deployment, create a database backup:

```bash
docker compose exec db pg_dump -U postgres knowledge_assistant > knowledge_assistant-backup.sql
```

Migration `0018_timezone_aware_timestamps` converts every timestamp column to `timestamptz`, which rewrites the tables that have one and locks each while it runs. On a large database, expect startup to take longer for that one upgrade.

Inspect and apply migrations manually when needed:

```bash
docker compose exec backend alembic current
docker compose exec backend alembic history
docker compose exec backend alembic upgrade head
```

Create a reviewed schema revision after changing SQLModel metadata:

```bash
docker compose exec backend alembic revision --autogenerate -m "describe schema change"
```

Downgrade only after reviewing the target revision and restoring from backup if necessary:

```bash
docker compose exec backend alembic downgrade -1
```

---

[Back to README](../README.md)
