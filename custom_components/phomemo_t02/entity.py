"""Base entity."""

from __future__ import annotations

from homeassistant.helpers.device_registry import CONNECTION_BLUETOOTH, DeviceInfo
from homeassistant.helpers.entity import Entity

from .printer import T02Printer


class T02Entity(Entity):
    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, printer: T02Printer, key: str) -> None:
        self.printer = printer
        self._attr_unique_id = f"{printer.address}_{key}"
        self._attr_device_info = DeviceInfo(
            connections={(CONNECTION_BLUETOOTH, printer.address)},
            manufacturer="Phomemo",
            model="T02",
            name=printer.name,
        )

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.printer.add_listener(self.async_write_ha_state))
