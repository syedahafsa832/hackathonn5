"""The only accepted form of a Shopify shop host. Anything else is rejected
before it can be put into a URL that carries a secret or access token."""
import re

_SHOP_HOST = re.compile(r"[a-z0-9][a-z0-9-]{0,59}\.myshopify\.com")


def normalize_shop_domain(domain: str) -> str:
    """'mybrand' / 'https://mybrand.myshopify.com/' -> 'mybrand.myshopify.com'.
    Raises ValueError for anything that is not a single myshopify.com label."""
    host = (domain or "").strip().lower()
    host = re.sub(r"^https?://", "", host).rstrip("/")
    if not host.endswith(".myshopify.com"):
        host = f"{host}.myshopify.com"
    if not _SHOP_HOST.fullmatch(host):
        raise ValueError("Enter your store's myshopify.com address, for example mybrand.myshopify.com")
    return host
