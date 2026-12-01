"""Print notification messages."""

from homeassistant.components.notify import NotifyEntity, NotifyEntityFeature
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import T02ConfigEntry, imaging
from .entity import T02Entity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: T02ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    async_add_entities([T02Notify(entry.runtime_data.printer, "notify")])


class T02Notify(T02Entity, NotifyEntity):
    _attr_name = None
    _attr_supported_features = NotifyEntityFeature.TITLE

    async def async_send_message(self, message: str, title: str | None = None) -> None:
        text = f"{title}\n\n{message}" if title else message

        def render():
            return imaging.prepare(imaging.render_text(text), dither=False)

        try:
            image = await self.hass.async_add_executor_job(render)
        except ValueError as err:
            raise HomeAssistantError(str(err)) from err
        await self.printer.async_print(image)
