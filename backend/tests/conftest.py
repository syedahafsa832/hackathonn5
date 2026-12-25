"""
Tests never use real credentials or the network.

Without this, load_dotenv() walks up the directory tree, finds a developer's
.env and lets unmocked calls reach the real database, AI providers and email
service. Unmocked `requests` calls fail immediately instead of retrying against
a dead localhost for several seconds each.
"""
import dotenv
import requests

dotenv.load_dotenv = lambda *args, **kwargs: False


def _no_network(self, request, *args, **kwargs):
    raise requests.exceptions.ConnectionError("Network access is disabled in tests")


requests.adapters.HTTPAdapter.send = _no_network
