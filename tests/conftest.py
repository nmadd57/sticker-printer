from unittest.mock import patch

import pytest


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    yield


@pytest.fixture(autouse=True)
def own_ai_cache(tmp_path):
    """The test configuration folder is shared, so keep downloads out of it."""
    with patch(
        "custom_components.phomemo_t02.ai._folder",
        return_value=tmp_path / "ai",
    ):
        yield
