"""mDNS records, checked with a real zeroconf instance on loopback."""

from types import SimpleNamespace

from zeroconf import IPVersion, Zeroconf
from zeroconf.asyncio import AsyncServiceBrowser, AsyncZeroconf

from custom_components.phomemo_t02 import discovery


async def test_both_types_are_browsable(socket_enabled):
    import asyncio

    server = SimpleNamespace(name="T02", port=8631, uuid="abc")
    publisher = AsyncZeroconf(interfaces=["127.0.0.1"], ip_version=IPVersion.V4Only)
    listener = AsyncZeroconf(interfaces=["127.0.0.1"], ip_version=IPVersion.V4Only)
    found: dict[str, set] = {}

    def changed(zeroconf: Zeroconf, service_type, name, state_change):
        found.setdefault(service_type, set()).add(name)

    try:
        for info in discovery.service_infos(server, "AA:BB:CC:DD:EE:FF", ["127.0.0.1"]):
            await (await publisher.async_register_service(info, allow_name_change=True))
        browser = AsyncServiceBrowser(
            listener.zeroconf,
            [discovery.IPP_TYPE, discovery.AIRPRINT_TYPE],
            handlers=[changed],
        )
        await asyncio.sleep(3)
        await browser.async_cancel()
    finally:
        await publisher.async_close()
        await listener.async_close()
    assert found[discovery.IPP_TYPE] == {"T02 eeff._ipp._tcp.local."}
    assert "T02 eeff AirPrint._ipp._tcp.local." in found[discovery.AIRPRINT_TYPE]
