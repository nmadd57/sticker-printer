"""Websocket commands used by the panel."""

from __future__ import annotations

import base64
import binascii
from dataclasses import asdict

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.components.network import async_get_source_ip
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError

from . import ai, imaging
from .const import DOMAIN, MAX_COPIES
from .ipp_server import PATH

MAX_IMAGE_CHARS = 3_000_000


@callback
def async_register(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_printers)
    websocket_api.async_register_command(hass, ws_refresh)
    websocket_api.async_register_command(hass, ws_print)
    websocket_api.async_register_command(hass, ws_ai)


def _entry(hass: HomeAssistant, entry_id: str):
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        if entry.entry_id == entry_id:
            return entry
    raise HomeAssistantError("That printer is not loaded")


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/printers"})
@websocket_api.async_response
async def ws_printers(hass: HomeAssistant, connection, msg) -> None:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    ip = await async_get_source_ip(hass) if entries else None
    result = []
    for entry in entries:
        data = entry.runtime_data
        result.append(
            {
                "entry_id": entry.entry_id,
                "name": entry.title,
                "status": asdict(data.printer.status),
                "density": data.printer.density,
                "feed_mm": data.printer.feed_mm,
                "pre_feed_mm": data.printer.pre_feed_mm,
                "ipp_url": f"ipp://{ip}:{data.ipp.port}{PATH}" if data.ipp else None,
            }
        )
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/refresh", vol.Required("entry_id"): str}
)
@websocket_api.async_response
async def ws_refresh(hass: HomeAssistant, connection, msg) -> None:
    printer = _entry(hass, msg["entry_id"]).runtime_data.printer
    await printer.async_refresh_status()
    connection.send_result(msg["id"], asdict(printer.status))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/print",
        vol.Required("entry_id"): str,
        vol.Required("image"): vol.All(str, vol.Length(max=MAX_IMAGE_CHARS)),
        vol.Optional("copies", default=1): vol.All(int, vol.Range(1, MAX_COPIES)),
        vol.Optional("density"): vol.All(int, vol.Range(1, 5)),
        vol.Optional("feed_mm"): vol.All(int, vol.Range(0, 50)),
        vol.Optional("pre_feed_mm"): vol.All(int, vol.Range(0, 50)),
    }
)
@websocket_api.async_response
async def ws_print(hass: HomeAssistant, connection, msg) -> None:
    printer = _entry(hass, msg["entry_id"]).runtime_data.printer

    def decode():
        data = base64.b64decode(msg["image"], validate=True)
        # The panel has already dithered, so only threshold here.
        return imaging.prepare(imaging.load_image(data), dither=False)

    try:
        image = await hass.async_add_executor_job(decode)
    except (ValueError, binascii.Error) as err:
        connection.send_error(msg["id"], "invalid_image", str(err))
        return
    await printer.async_print(
        image,
        copies=msg["copies"],
        density=msg.get("density"),
        feed_mm=msg.get("feed_mm"),
        pre_feed_mm=msg.get("pre_feed_mm"),
    )
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/ai"})
@websocket_api.async_response
async def ws_ai(hass: HomeAssistant, connection, msg) -> None:
    """Fetch the AI files if needed; the first time takes a while."""
    connection.send_result(msg["id"], await ai.async_prepare(hass))
