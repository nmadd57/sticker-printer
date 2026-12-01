"""Paper and lid problems, as last reported by the printer."""

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import T02ConfigEntry
from .entity import T02Entity

SENSORS = {
    "paper_out": BinarySensorDeviceClass.PROBLEM,
    "lid_open": BinarySensorDeviceClass.OPENING,
}


async def async_setup_entry(
    hass: HomeAssistant,
    entry: T02ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    printer = entry.runtime_data.printer
    async_add_entities(T02BinarySensor(printer, key) for key in SENSORS)


class T02BinarySensor(T02Entity, BinarySensorEntity):
    def __init__(self, printer, key: str) -> None:
        super().__init__(printer, key)
        self._key = key
        self._attr_translation_key = key
        self._attr_device_class = SENSORS[key]

    @property
    def is_on(self) -> bool | None:
        return getattr(self.printer.status, self._key)
