"""Ensure the legacy polling scheduler never falls back to any Gmail inbox."""
import asyncio
import inspect
import pytest
from unittest.mock import AsyncMock, patch

from src.channels.email_poller import EmailPoller


def test_background_email_poller_never_queries_gmail_or_connected_brands():
    poller = EmailPoller()
    with patch(
        "src.services.brand_gmail_service.brand_gmail_service"
    ) as gmail_service, patch.object(
        poller, "_poll_global_inbox", new=AsyncMock()
    ) as global_poll:
        result = asyncio.run(poller._poll_all_inboxes())

    assert result == 0
    gmail_service.get_connected_brands.assert_not_called()
    gmail_service.get_new_emails.assert_not_called()
    global_poll.assert_not_awaited()
    assert not hasattr(poller, "_poll_brand_inbox")
    assert not hasattr(poller, "_get_required_interval")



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

def test_send_only_service_has_no_gmail_inbox_read_or_modify_api_calls():
    from pathlib import Path
    from src.services.brand_gmail_service import BrandGmailService

    service_source = inspect.getsource(BrandGmailService)
    assert "get_new_emails" not in service_source
    assert "_get_new_emails_sync" not in service_source
    assert "_decode_body" not in service_source
    assert "batchModify" not in service_source
    assert ".users().messages().list(" not in service_source
    assert ".users().messages().get(" not in service_source
    assert ".users().messages().modify(" not in service_source

    service_path = Path(__file__).resolve().parents[1] / "src" / "services" / "brand_gmail_service.py"
    module_source = service_path.read_text(encoding="utf-8")
    assert "batchModify" not in module_source
    assert ".users().messages().list(" not in module_source
    assert ".users().messages().get(" not in module_source
    assert ".users().messages().modify(" not in module_source
