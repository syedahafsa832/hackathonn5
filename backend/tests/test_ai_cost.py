from src.services.ai_provider_manager import estimate_cost_usd


def test_known_cloudflare_model_cost():
    assert estimate_cost_usd("@cf/meta/llama-3.3-70b-instruct-fp8-fast", 1_000_000, 1_000_000) == 2.546


def test_unknown_model_or_missing_tokens_is_not_guessed():
    assert estimate_cost_usd("mystery-model", 100, 100) is None
    assert estimate_cost_usd("@cf/meta/llama-3.3-70b-instruct-fp8-fast", None, 5) is None


def test_price_override(monkeypatch):
    monkeypatch.setenv("AI_PRICES", "mystery-model=1/2, broken")
    assert estimate_cost_usd("mystery-model", 1_000_000, 500_000) == 2.0
