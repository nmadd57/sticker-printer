"""Test print and status refresh buttons."""

from homeassistant.components.button import ButtonEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import T02ConfigEntry, imaging
from .entity import T02Entity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: T02ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    printer = entry.runtime_data.printer
    async_add_entities(
        [
            T02TestPrint(printer, "test_print"),
            T02Refresh(printer, "refresh_status"),
        ]
    )


class T02TestPrint(T02Entity, ButtonEntity):
    _attr_translation_key = "test_print"

    async def async_press(self) -> None:
        def render():
            text = f"{self.printer.name}\nPhomemo T02 test print"
            return imaging.prepare(
                imaging.render_text(text, align="center"), dither=False
            )

        await self.printer.async_print(
            await self.hass.async_add_executor_job(render)
        )


class T02Refresh(T02Entity, ButtonEntity):
    _attr_translation_key = "refresh_status"

    async def async_press(self) -> None:
        await self.printer.async_refresh_status()
