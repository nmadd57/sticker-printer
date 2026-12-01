"""Battery level, as last reported by the printer."""

from homeassistant.components.sensor import (
    RestoreSensor,
    SensorDeviceClass,
    SensorStateClass,
)
from homeassistant.const import PERCENTAGE, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import T02ConfigEntry
from .entity import T02Entity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: T02ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    async_add_entities([T02Battery(entry.runtime_data.printer, "battery")])


class T02Battery(T02Entity, RestoreSensor):
    _attr_device_class = SensorDeviceClass.BATTERY
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _restored: int | None = None

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if last := await self.async_get_last_sensor_data():
            self._restored = last.native_value

    @property
    def native_value(self) -> int | None:
        current = self.printer.status.battery
        return self._restored if current is None else current
