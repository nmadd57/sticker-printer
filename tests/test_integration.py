"""The integration inside a real Home Assistant, with a fake printer."""

import asyncio
import base64
import io
import socket
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from PIL import Image
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.phomemo_t02 import ipp, ipp_server, protocol

DOMAIN = "phomemo_t02"
ADDRESS = "AA:BB:CC:DD:EE:FF"
MODULE = "custom_components.phomemo_t02.printer"


class FakeClient:
    def __init__(self):
        self.written = bytearray()
        self.replies = {protocol.QUERY_BATTERY: b"\x1a\x04\x50"}
        self.disconnect = AsyncMock()
        notify = MagicMock(properties=["notify"])
        self.char = MagicMock(
            properties=["write-without-response"], max_write_without_response_size=182
        )
        self.services = MagicMock()
        self.services.get_service.return_value.characteristics = [notify]
        self.services.get_characteristic.return_value = self.char

    async def start_notify(self, char, handler):
        self.handler = handler

    async def write_gatt_char(self, char, data, response):
        assert len(data) <= 128 and response is False
        self.written += data
        if reply := self.replies.get(bytes(data)):
            self.handler(None, bytearray(reply))
        if data.endswith(b"\x1b\x64\x02"):
            self.handler(None, bytearray(b"\x1a\x0f\x0c"))


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("0.0.0.0", 0))
        return sock.getsockname()[1]


@pytest.fixture
def client():
    fake = FakeClient()
    with (
        patch(f"{MODULE}.establish_connection", AsyncMock(return_value=fake)),
        patch(f"{MODULE}.bluetooth.async_ble_device_from_address", MagicMock()),
        patch(f"{MODULE}.STATUS_WAIT", 0),
        patch(f"{MODULE}.CHUNK_DELAY", 0),
    ):
        yield fake


@pytest.fixture
async def entry(hass, client, mock_bluetooth, mock_async_zeroconf, socket_enabled):
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="T02",
        data={"address": ADDRESS},
        options={"ipp_enabled": True, "ipp_port": free_port()},
        unique_id=ADDRESS.lower(),
    )
    entry.add_to_hass(hass)
    # mDNS has its own test against a real zeroconf instance.
    with patch(
        "custom_components.phomemo_t02.discovery.async_advertise",
        AsyncMock(return_value=AsyncMock()),
    ):
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
        yield entry
        if entry.state is ConfigEntryState.LOADED:
            await hass.config_entries.async_unload(entry.entry_id)


async def test_setup_entities_and_unload(hass, entry, mock_async_zeroconf):
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data.ipp.port
    assert "sticker-printer" in hass.data["frontend_panels"]
    ids = hass.states.async_entity_ids()
    for expected in (
        "notify.t02",
        "sensor.t02_battery",
        "binary_sensor.t02_paper_out",
        "binary_sensor.t02_lid",
        "button.t02_test_print",
        "button.t02_refresh_status",
    ):
        assert expected in ids
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert "sticker-printer" not in hass.data["frontend_panels"]


async def test_actions_print(hass, entry, client):
    await hass.services.async_call(
        DOMAIN, "print_text", {"text": "hi", "copies": 2}, blocking=True
    )
    assert b"\x1d\x76\x30\x00\x30\x00" in client.written
    client.disconnect.assert_awaited()
    assert hass.states.get("sensor.t02_battery").state == "80"

    client.written.clear()
    await hass.services.async_call(
        "notify",
        "send_message",
        {"entity_id": "notify.t02", "message": "door open"},
        blocking=True,
    )
    await hass.services.async_call(
        "button", "press", {"entity_id": "button.t02_test_print"}, blocking=True
    )
    assert client.written.count(b"\x1b\x40\x1b\x61") == 2


async def test_paper_out_blocks_printing(hass, entry, client):
    client.replies[protocol.QUERY_PAPER] = b"\x1a\x06\x88"
    with pytest.raises(HomeAssistantError) as error:
        await hass.services.async_call(
            DOMAIN, "print_text", {"text": "hi"}, blocking=True
        )
    assert error.value.translation_key == "paper_out"
    assert b"\x1d\x76\x30" not in client.written
    assert hass.states.get("binary_sensor.t02_paper_out").state == "on"


async def test_disallowed_sources(hass, entry):
    for data, key in (
        ({"path": "/etc/passwd"}, "path_not_allowed"),
        ({"url": "http://example.com/a.png"}, "url_not_allowed"),
    ):
        with pytest.raises(ServiceValidationError) as error:
            await hass.services.async_call(DOMAIN, "print_image", data, blocking=True)
        assert error.value.translation_key == key


async def test_print_image_file(hass, entry, client, tmp_path):
    file = tmp_path / "a.png"
    Image.new("L", (100, 50), 0).save(file)
    hass.config.allowlist_external_dirs = {str(tmp_path)}
    await hass.services.async_call(
        DOMAIN, "print_image", {"path": str(file)}, blocking=True
    )
    assert b"\xff" * 48 in client.written


async def test_websocket(hass, entry, client, hass_ws_client):
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": f"{DOMAIN}/printers"})
    [printer] = (await ws.receive_json())["result"]
    assert printer["ipp_url"].endswith("/ipp/print")

    buffer = io.BytesIO()
    Image.new("L", (384, 8), 0).save(buffer, "PNG")
    image = base64.b64encode(buffer.getvalue()).decode()
    message = {"type": f"{DOMAIN}/print", "entry_id": entry.entry_id, "image": image}
    await ws.send_json_auto_id(message)
    assert (await ws.receive_json())["success"]

    await ws.send_json_auto_id({**message, "image": "bm9wZQ=="})
    assert (await ws.receive_json())["error"]["code"] == "invalid_image"

    client.replies[protocol.QUERY_LID] = b"\x1a\x05\x99"
    await ws.send_json_auto_id(message)
    error = (await ws.receive_json())["error"]
    assert "lid" in error["message"].lower(), error


async def ipp_call(session, port, operation, attributes=(), document=b""):
    base = [
        ipp.attr(ipp.Tag.CHARSET, "attributes-charset", "utf-8"),
        ipp.attr(ipp.Tag.LANGUAGE, "attributes-natural-language", "en"),
    ]
    body = ipp.encode_message(
        (2, 0), operation, 1, [(ipp.Tag.OPERATION, [*base, *attributes])]
    )
    async with session.post(
        f"http://127.0.0.1:{port}/ipp/print",
        data=body + document,
        headers={"Content-Type": "application/ipp"},
    ) as response:
        assert response.status == 200
        return ipp.parse_request(await response.read())


async def test_ipp_print(hass, entry, client):
    import aiohttp

    port = entry.runtime_data.ipp.port
    buffer = io.BytesIO()
    Image.new("L", (300, 100), 0).save(buffer, "PNG")
    async with aiohttp.ClientSession() as session:
        reply = await ipp_call(session, port, ipp.Op.GET_PRINTER_ATTRIBUTES)
        assert reply.operation == 0 and reply.first("printer-state") == 3

        reply = await ipp_call(
            session, port, ipp.Op.PRINT_JOB, document=buffer.getvalue()
        )
        job_id = reply.first("job-id")
        for _ in range(200):
            reply = await ipp_call(
                session,
                port,
                ipp.Op.GET_JOB_ATTRIBUTES,
                [ipp.attr(ipp.Tag.INTEGER, "job-id", job_id)],
            )
            if reply.first("job-state") >= 7:
                break
            await asyncio.sleep(0.05)
        assert reply.first("job-state") == ipp_server.COMPLETED
        assert b"\xff" * 48 in client.written

        # A web page cannot post a job: the content type is required.
        async with session.post(f"http://127.0.0.1:{port}/", data=b"x") as response:
            assert response.status == 415


async def test_user_flow(hass, mock_bluetooth, mock_async_zeroconf):
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "user"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"address": "bad"}
    )
    assert result["errors"] == {"address": "invalid_address"}
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"address": "aa-bb-cc-dd-ee-ff"}
    )
    with patch(
        "custom_components.phomemo_t02.async_setup_entry", return_value=True
    ):
        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], {"ipp_enabled": False, "ipp_port": 8631}
        )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {"address": ADDRESS}


async def test_options_flow(hass, entry):
    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"],
        {"ipp_enabled": False, "ipp_port": 8631, "density": 2, "feed_mm": 3},
    )
    await hass.async_block_till_done()
    assert entry.runtime_data.ipp is None
    assert entry.runtime_data.printer.density == 2
