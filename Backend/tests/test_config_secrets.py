"""A configuration error must name the bad setting, never print the values of the others (API keys)."""

import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_missing_setting_error_does_not_echo_secret_values(monkeypatch):
    monkeypatch.delenv("MONGODB_URI", raising=False)
    monkeypatch.setenv("GROQ_API_KEY", "sentinel-secret-value-1234")
    with pytest.raises(ValidationError) as caught:
        Settings(_env_file=None)
    message = str(caught.value)
    assert "MONGODB_URI" in message
    assert "sentinel-secret-value-1234" not in message
    assert "sentinel" not in message
