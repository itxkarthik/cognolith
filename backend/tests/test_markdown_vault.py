import io
import zipfile
from collections.abc import Mapping

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app import crud
from app.core.config import settings
from app.main import app
from app.models.user import UserCreate
from app.services import markdown_vault

API = f"{settings.API_V1_STR}/notes"
PASSWORD = "secure-password"


def _client(session: Session, email: str) -> TestClient:
    crud.create_user(session=session, user_create=UserCreate(email=email, password=PASSWORD))
    client = TestClient(app)
    client.post(
        f"{settings.API_V1_STR}/login/access-token", data={"username": email, "password": PASSWORD}
    ).raise_for_status()
    client.headers[settings.CSRF_HEADER_NAME] = client.cookies.get(settings.CSRF_COOKIE_NAME) or ""
    return client


@pytest.fixture
def owner(session: Session) -> TestClient:
    return _client(session, "vault@example.com")


def _post(client: TestClient, path: str, body: dict) -> dict:
    response = client.post(f"{API}{path}", json=body)
    response.raise_for_status()
    return response.json()


def _zip(files: Mapping[str, bytes | str]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return buffer.getvalue()


def _export(client: TestClient, **params: int) -> dict[str, str]:
    response = client.get(f"{API}/export", params=params)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        return {name: archive.read(name).decode() for name in archive.namelist()}


def _import(client: TestClient, data: bytes, name: str = "vault.zip", **form: str) -> dict:
    response = client.post(f"{API}/import", files={"file": (name, data)}, data=form)
    assert response.status_code == 200, response.text
    return response.json()


def test_an_exported_vault_imports_back_with_folders_tags_and_links(
    owner: TestClient, session: Session
) -> None:
    work = _post(owner, "/folders", {"name": "Work"})
    projects = _post(owner, "/folders", {"name": "Projects", "parent_folder_id": work["id"]})
    tag = _post(owner, "/tags", {"name": "idea"})
    _post(owner, "/", {"title": "Roadmap", "content": "See [[Launch]].", "folder_id": projects["id"], "tag_ids": [tag["id"]]})
    _post(owner, "/", {"title": "Launch", "content": "Ship it.", "folder_id": work["id"]})
    _post(owner, "/", {"title": "Loose", "content": "No folder."})

    files = _export(owner)
    assert set(files) == {"Work/Projects/Roadmap.md", "Work/Launch.md", "Loose.md"}
    assert "tags:\n- idea" in files["Work/Projects/Roadmap.md"]

    other = _client(session, "copy@example.com")
    result = _import(other, _zip(files))
    assert (result["notes_created"], result["folders_created"], result["tags_created"]) == (3, 2, 1)
    notes = {note["title"]: note for note in other.get(f"{API}/", params={"limit": 50}).json()["data"]}
    assert set(notes) == {"Roadmap", "Launch", "Loose"}
    assert notes["Roadmap"]["content"].strip() == "See [[Launch]]."
    assert notes["Roadmap"]["linked_note_ids"] == [notes["Launch"]["id"]]
    folders = {folder["name"]: folder for folder in other.get(f"{API}/folders").json()}
    assert folders["Projects"]["parent_folder_id"] == folders["Work"]["id"]
    assert notes["Roadmap"]["folder_id"] == folders["Projects"]["id"]
    assert [t["name"] for t in other.get(f"{API}/tags").json()] == ["idea"]


def test_export_can_be_one_folder_or_one_note_and_names_never_clash(owner: TestClient) -> None:
    work = _post(owner, "/folders", {"name": "Work"})
    sub = _post(owner, "/folders", {"name": "Sub", "parent_folder_id": work["id"]})
    first = _post(owner, "/", {"title": "a/b: c?", "content": "one", "folder_id": work["id"]})
    _post(owner, "/", {"title": "A-B- C", "content": "two", "folder_id": work["id"]})
    _post(owner, "/", {"title": "Deep", "content": "three", "folder_id": sub["id"]})
    _post(owner, "/", {"title": "Elsewhere", "content": "four"})

    assert set(_export(owner, folder_id=work["id"])) == {
        "Work/a-b- c-.md",
        "Work/A-B- C.md",
        "Work/Sub/Deep.md",
    }
    assert set(_export(owner, note_id=first["id"])) == {"a-b- c-.md"}

    _post(owner, "/", {"title": "Same", "content": "x"})
    _post(owner, "/", {"title": "same", "content": "y"})
    names = [name for name in _export(owner) if name.casefold().startswith("same")]
    assert sorted(name.casefold() for name in names) == ["same (2).md", "same.md"]


def test_import_skips_what_it_must_not_trust(owner: TestClient) -> None:
    data = _zip(
        {
            "../escape.md": "outside",
            "notes/latin1.md": "caf\xe9".encode("latin-1"),
            ".obsidian/workspace.md": "app settings",
            "__MACOSX/notes/._fork.md": "fork",
            "image.png": b"\x89PNG",
            "notes/script.md": "<script>alert(1)</script>",
            "notes/empty.md": "---\ntitle: Nothing\n---\n",
            "notes/ok.md": "---\ntitle: Kept\ntags: '#alpha, beta'\n---\nHello",
            "notes/bad-yaml.md": "---\ntitle: [unclosed\n---\nBody stays",
        }
    )

    result = _import(owner, data)

    assert result["notes_created"] == 2
    reasons = {item["path"]: item["reason"] for item in result["skipped"]}
    assert reasons["../escape.md"] == "unsafe path"
    assert reasons["notes/latin1.md"] == "not UTF-8 text"
    assert reasons["notes/empty.md"] == "empty note"
    assert "notes/script.md" in reasons
    assert result["skipped_count"] == 4
    titles = {note["title"] for note in owner.get(f"{API}/").json()["data"]}
    assert titles == {"Kept", "bad-yaml"}
    assert sorted(tag["name"] for tag in owner.get(f"{API}/tags").json()) == ["alpha", "beta"]


def test_import_limits_refuse_oversized_archives(owner: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(markdown_vault, "MAX_IMPORT_FILES", 2)
    many = _zip({f"{i}.md": "x" for i in range(3)})
    assert owner.post(f"{API}/import", files={"file": ("v.zip", many)}).status_code == 400

    monkeypatch.setattr(markdown_vault, "MAX_IMPORT_FILE_SIZE", 10)
    big = _zip({"big.md": "x" * 11})
    assert owner.post(f"{API}/import", files={"file": ("v.zip", big)}).status_code == 400
    assert owner.post(f"{API}/import", files={"file": ("v.zip", b"not a zip")}).status_code == 400
    assert owner.get(f"{API}/").json()["data"] == []


def test_a_single_file_imports_into_an_existing_folder(owner: TestClient, session: Session) -> None:
    inbox = _post(owner, "/folders", {"name": "Inbox"})
    _post(owner, "/folders", {"name": "Daily", "parent_folder_id": inbox["id"]})

    single = _import(owner, b"# Today", name="Journal.md", folder_id=str(inbox["id"]))
    assert single["notes_created"] == 1
    zipped = _import(owner, _zip({"Daily/Mon.md": "monday"}), folder_id=str(inbox["id"]))
    assert zipped["folders_created"] == 0  # "Daily" already exists under Inbox
    assert len(owner.get(f"{API}/folders").json()) == 2

    stranger = _client(session, "stranger@example.com")
    refused = stranger.post(
        f"{API}/import", files={"file": ("a.md", b"x")}, data={"folder_id": str(inbox["id"])}
    )
    assert refused.status_code == 404
    assert stranger.get(f"{API}/export", params={"folder_id": inbox["id"]}).status_code == 404


def test_folders_whose_names_clean_alike_stay_apart(owner: TestClient) -> None:
    colon = _post(owner, "/folders", {"name": "A:B"})
    star = _post(owner, "/folders", {"name": "A*B"})
    _post(owner, "/", {"title": "One", "content": "one", "folder_id": colon["id"]})
    _post(owner, "/", {"title": "Two", "content": "two", "folder_id": star["id"]})

    assert {"A-B/One.md", "A-B (2)/Two.md"} <= set(_export(owner))


def test_front_matter_aliases_are_ignored_not_expanded() -> None:
    # Each level merges the previous one twice: parsing it would take exponential time
    lines = ["a0: &a0 {k: v}"] + [f"a{i}: &a{i} {{<<: [*a{i - 1}, *a{i - 1}]}}" for i in range(1, 60)]
    meta, body = markdown_vault._split_front_matter("---\n" + "\n".join(lines) + "\ntitle: T\n---\nBody\n")
    assert meta == {}
    assert body.endswith("Body\n")
    assert markdown_vault._split_front_matter("---\ntitle: Kept\ntags: [a, b]\n---\nText")[0] == {
        "title": "Kept",
        "tags": ["a", "b"],
    }
