"""The phomemo_t02.print_text and print_image actions."""

from __future__ import annotations

from pathlib import Path

import voluptuous as vol
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from . import imaging
from .const import DOMAIN, MAX_COPIES

MAX_DOWNLOAD = 15 * 1024 * 1024

COMMON = {
    vol.Optional("config_entry_id"): cv.string,
    vol.Optional("copies", default=1): vol.All(
        vol.Coerce(int), vol.Range(1, MAX_COPIES)
    ),
    vol.Optional("density"): vol.All(vol.Coerce(int), vol.Range(1, 5)),
    vol.Optional("feed_mm"): vol.All(vol.Coerce(int), vol.Range(0, 50)),
    vol.Optional("pre_feed_mm"): vol.All(vol.Coerce(int), vol.Range(0, 50)),
}

PRINT_TEXT = vol.Schema(
    {
        **COMMON,
        vol.Required("text"): cv.string,
        vol.Optional("font_size", default=32): vol.All(
            vol.Coerce(int), vol.Range(12, 160)
        ),
        vol.Optional("align", default="left"): vol.In(["left", "center", "right"]),
    }
)

PRINT_IMAGE = vol.All(
    vol.Schema(
        {
            **COMMON,
            vol.Exclusive("path", "source"): cv.string,
            vol.Exclusive("url", "source"): cv.url,
            vol.Optional("dither", default=True): cv.boolean,
            vol.Optional("rotate", default="none"): vol.All(
                vol.Coerce(str), vol.In(imaging.ROTATIONS)
            ),
        }
    ),
    cv.has_at_least_one_key("path", "url"),
)


def _error(key: str, **placeholders: str) -> ServiceValidationError:
    return ServiceValidationError(
        translation_domain=DOMAIN,
        translation_key=key,
        translation_placeholders=placeholders or None,
    )


def _printer(hass: HomeAssistant, call: ServiceCall):
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if wanted := call.data.get("config_entry_id"):
        entries = [e for e in entries if e.entry_id == wanted]
    if not entries:
        raise _error("no_printer")
    if len(entries) > 1:
        raise _error("choose_printer")
    return entries[0].runtime_data.printer


async def _print(printer, call: ServiceCall, image) -> None:
    await printer.async_print(
        image,
        copies=call.data["copies"],
        density=call.data.get("density"),
        feed_mm=call.data.get("feed_mm"),
        pre_feed_mm=call.data.get("pre_feed_mm"),
    )


async def _async_download(hass: HomeAssistant, url: str) -> bytes:
    if not hass.config.is_allowed_external_url(url):
        raise _error("url_not_allowed", url=url)
    session = async_get_clientsession(hass)
    # Redirects could leave the allowed list, so they are not followed.
    async with session.get(url, allow_redirects=False, timeout=30) as response:
        if response.status != 200:
            raise _error("download_failed", status=str(response.status))
        data = bytearray()
        async for chunk in response.content.iter_chunked(65536):
            data += chunk
            if len(data) > MAX_DOWNLOAD:
                raise _error("bad_image", error="file is too large")
    return bytes(data)


@callback
def async_register(hass: HomeAssistant) -> None:
    async def print_text(call: ServiceCall) -> None:
        printer = _printer(hass, call)

        def render():
            image = imaging.render_text(
                call.data["text"],
                size=call.data["font_size"],
                align=call.data["align"],
            )
            return imaging.prepare(image, dither=False)

        try:
            image = await hass.async_add_executor_job(render)
        except ValueError as err:
            raise _error("bad_image", error=str(err)) from err
        await _print(printer, call, image)

    async def print_image(call: ServiceCall) -> None:
        printer = _printer(hass, call)
        path = call.data.get("path")
        data = None if path else await _async_download(hass, call.data["url"])

        def render():
            raw = data
            if path:
                if not hass.config.is_allowed_path(path):
                    raise _error("path_not_allowed", path=path)
                file = Path(path)
                if file.stat().st_size > MAX_DOWNLOAD:
                    raise ValueError("file is too large")
                raw = file.read_bytes()
            return imaging.prepare(
                imaging.load_image(raw),
                dither=call.data["dither"],
                rotate=call.data["rotate"],
            )

        try:
            image = await hass.async_add_executor_job(render)
        except (OSError, ValueError) as err:
            if isinstance(err, ServiceValidationError):
                raise
            raise _error("bad_image", error=str(err)) from err
        await _print(printer, call, image)

    hass.services.async_register(DOMAIN, "print_text", print_text, PRINT_TEXT)
    hass.services.async_register(DOMAIN, "print_image", print_image, PRINT_IMAGE)
