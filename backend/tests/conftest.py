"""
Tests never use real credentials or the network.

Without this, load_dotenv() walks up the directory tree, finds a developer's
.env and lets unmocked calls reach the real database, AI providers and email
service. Unmocked `requests` calls fail immediately instead of retrying against
a dead localhost for several seconds each.
"""
import asyncio
import os

import dotenv
import pytest
import requests

dotenv.load_dotenv = lambda *args, **kwargs: False


def _no_network(self, request, *args, **kwargs):
    raise requests.exceptions.ConnectionError("Network access is disabled in tests")


requests.adapters.HTTPAdapter.send = _no_network


# Test-only signing secret, set before any module reads it at import time.
os.environ.setdefault("JWT_SECRET", "test-only-jwt-secret-not-for-any-deployment")


@pytest.fixture(autouse=True)
def _event_loop_for_sync_tests():
    """asyncio.run() in one test unsets the current loop, which broke later
    tests that call asyncio.get_event_loop()."""
    try:
        loop = asyncio.get_event_loop_policy().get_event_loop()
        if loop.is_closed():
            raise RuntimeError
    except RuntimeError:
        asyncio.set_event_loop(asyncio.new_event_loop())
    yield
