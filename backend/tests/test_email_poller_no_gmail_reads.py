"""Ensure the legacy polling scheduler never falls back to any Gmail inbox."""
import asyncio
import pytest
from unittest.mock import AsyncMock, patch

from src.channels.email_poller import EmailPoller


def test_poller_does_not_use_global_gmail_inbox_when_no_brands_connected():
    poller = EmailPoller()
    with patch(
        "src.services.brand_gmail_service.brand_gmail_service.get_connected_brands",
        return_value=[],
    ), patch.object(poller, "_poll_global_inbox", new=AsyncMock()) as global_poll:
        result = asyncio.run(poller._poll_all_inboxes())

    assert result == 0
    global_poll.assert_not_awaited()



def test_global_gmail_fallback_cannot_import_or_call_legacy_mailbox_reader():
    import inspect
    source = inspect.getsource(EmailPoller._poll_global_inbox)
    assert "production.channels.gmail_handler" not in source
    assert "gmail_handler" not in source
    assert "get_new_emails" not in source


def test_gmail_service_oauth_scope_is_send_only():
    from src.services.brand_gmail_service import BrandGmailService, SEND_ONLY_SCOPES

    assert SEND_ONLY_SCOPES == [
        "https://www.googleapis.com/auth/gmail.send",
        "openid",
        "email",
    ]
    with pytest.raises(ValueError, match="inbox access is retired"):
        BrandGmailService().get_auth_url("test-brand")


def test_backend_images_do_not_package_the_legacy_global_gmail_reader():
    from pathlib import Path

    repository_root = Path(__file__).resolve().parents[2]
    for dockerfile in (repository_root / "Dockerfile", repository_root / "backend" / "Dockerfile"):
        assert dockerfile.exists()
        assert "COPY production /app/production" not in dockerfile.read_text(encoding="utf-8")

def test_legacy_gmail_modify_oauth_router_is_not_registered_or_packaged():
    from pathlib import Path

    backend_root = Path(__file__).resolve().parents[1]
    main_source = (backend_root / "main.py").read_text(encoding="utf-8")
    assert "src.api.routes.auth" not in main_source
    assert "register_router(auth_router)" not in main_source
    # The retired route requested gmail.modify and wrote a global GMAIL_TOKEN.
    # Delete the module so it cannot be imported and mounted accidentally later.
    assert not (backend_root / "src" / "api" / "routes" / "auth.py").exists()
