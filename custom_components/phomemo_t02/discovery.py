"""mDNS advertisement of the IPP printer."""

from __future__ import annotations

from collections.abc import Callable

from homeassistant.components import network, zeroconf
from homeassistant.core import HomeAssistant
from zeroconf.asyncio import AsyncServiceInfo

from .ipp_server import IppPrinter, txt_record

IPP_TYPE = "_ipp._tcp.local."
AIRPRINT_TYPE = f"_universal._sub.{IPP_TYPE}"


def service_infos(
    server: IppPrinter, address: str, addresses: list[str]
) -> list[AsyncServiceInfo]:
    """One record for IPP clients and one for AirPrint.

    iOS only browses the "_universal" subtype, and python-zeroconf cannot list
    one instance name under two types, so AirPrint gets its own instance.
    """
    suffix = address.replace(":", "")[-4:].lower()
    label = server.name.replace(".", " ")[:40]
    return [
        AsyncServiceInfo(
            type_,
            f"{label} {suffix}{extra}.{IPP_TYPE}",
            port=server.port,
            properties=txt_record(server.name, server.uuid),
            server=f"phomemo-t02-{suffix}.local.",
            parsed_addresses=addresses,
        )
        for type_, extra in ((IPP_TYPE, ""), (AIRPRINT_TYPE, " AirPrint"))
    ]


async def async_advertise(
    hass: HomeAssistant, server: IppPrinter, address: str
) -> Callable:
    """Register the printer and return a coroutine function that removes it."""
    aiozc = await zeroconf.async_get_async_instance(hass)
    addresses = await network.async_get_announce_addresses(hass)
    registered: list[AsyncServiceInfo] = []

    async def remove() -> None:
        for info in registered:
            await (await aiozc.async_unregister_service(info))

    try:
        for info in service_infos(server, address, addresses):
            await (await aiozc.async_register_service(info, allow_name_change=True))
            registered.append(info)
    except Exception:
        await remove()
        raise
    return remove
