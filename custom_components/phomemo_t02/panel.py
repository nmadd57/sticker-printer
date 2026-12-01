"""The "Sticker Printer" sidebar panel."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant, callback
from homeassistant.loader import async_get_integration

from .const import DOMAIN

PANEL_URL = "sticker-printer"
STATIC_URL = f"/{DOMAIN}_static"


async def async_register_static(hass: HomeAssistant) -> None:
    folder = Path(__file__).parent / "frontend"
    await hass.http.async_register_static_paths(
        [StaticPathConfig(STATIC_URL, str(folder), False)]
    )


async def async_add(hass: HomeAssistant) -> None:
    integration = await async_get_integration(hass, DOMAIN)
    if PANEL_URL in hass.data.get(frontend.DATA_PANELS, {}):
        return
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL,
        webcomponent_name="phomemo-t02-panel",
        module_url=f"{STATIC_URL}/panel.js?v={integration.version}",
        sidebar_title="Sticker Printer",
        sidebar_icon="mdi:printer-pos",
        require_admin=False,
    )


@callback
def async_remove(hass: HomeAssistant) -> None:
    frontend.async_remove_panel(hass, PANEL_URL, warn_if_unknown=False)
