"""Phomemo T02 thermal printer: Bluetooth printing, web panel and IPP server."""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_ADDRESS, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from . import ai, discovery, panel, services, websocket
from .const import (
    CONF_DENSITY,
    CONF_FEED_MM,
    CONF_IPP_ENABLED,
    CONF_IPP_PORT,
    CONF_PRE_FEED_MM,
    DEFAULT_DENSITY,
    DEFAULT_FEED_MM,
    DEFAULT_IPP_ENABLED,
    DEFAULT_IPP_PORT,
    DEFAULT_PRE_FEED_MM,
    DOMAIN,
)
from .ipp_server import IppPrinter
from .printer import T02Printer

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [Platform.BINARY_SENSOR, Platform.BUTTON, Platform.NOTIFY, Platform.SENSOR]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


@dataclass
class RuntimeData:
    printer: T02Printer
    ipp: IppPrinter | None = None


type T02ConfigEntry = ConfigEntry[RuntimeData]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    services.async_register(hass)
    websocket.async_register(hass)
    await panel.async_register_static(hass)
    await ai.async_register_static(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: T02ConfigEntry) -> bool:
    options = entry.options
    printer = T02Printer(
        hass,
        entry.data[CONF_ADDRESS],
        entry.title,
        density=int(options.get(CONF_DENSITY, DEFAULT_DENSITY)),
        feed_mm=int(options.get(CONF_FEED_MM, DEFAULT_FEED_MM)),
        pre_feed_mm=int(options.get(CONF_PRE_FEED_MM, DEFAULT_PRE_FEED_MM)),
    )
    entry.runtime_data = RuntimeData(printer)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    await panel.async_add(hass)

    if options.get(CONF_IPP_ENABLED, DEFAULT_IPP_ENABLED):
        port = int(options.get(CONF_IPP_PORT, DEFAULT_IPP_PORT))
        await _async_start_ipp(hass, entry, port)
    return True


async def _async_start_ipp(
    hass: HomeAssistant, entry: T02ConfigEntry, port: int
) -> None:
    printer = entry.runtime_data.printer

    async def print_strip(strip, copies: int) -> None:
        await printer.async_print(strip, copies=copies)

    server = IppPrinter(
        name=entry.title,
        uuid=str(uuid.uuid5(uuid.NAMESPACE_URL, f"{DOMAIN}:{printer.address}")),
        print_strip=print_strip,
        get_status=lambda: printer.status,
    )
    try:
        await server.start(port)
    except OSError as err:
        # The panel and actions still work without the network printer.
        _LOGGER.error("Cannot start the IPP printer on port %s: %s", port, err)
        return
    entry.runtime_data.ipp = server
    entry.async_on_unload(server.stop)
    try:
        entry.async_on_unload(
            await discovery.async_advertise(hass, server, printer.address)
        )
    except Exception:  # discovery is a convenience, the URL still works
        _LOGGER.exception("Cannot advertise the printer over mDNS")


async def async_unload_entry(hass: HomeAssistant, entry: T02ConfigEntry) -> bool:
    if not await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        return False
    if not [
        other
        for other in hass.config_entries.async_loaded_entries(DOMAIN)
        if other.entry_id != entry.entry_id
    ]:
        panel.async_remove(hass)
    return True
