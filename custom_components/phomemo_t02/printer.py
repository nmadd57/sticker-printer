"""Bluetooth connection to one T02."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable

from bleak.exc import BleakError
from bleak_retry_connector import BleakClientWithServiceCache, establish_connection
from homeassistant.components import bluetooth
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from PIL import Image

from . import imaging, protocol
from .const import DOMAIN, MAX_COPIES

_LOGGER = logging.getLogger(__name__)

MAX_CHUNK = 128
CHUNK_DELAY = 0.02
STATUS_WAIT = 1.0
# How long to wait for the "finished" reply. Dense prints are slow: a T02 took
# about 36 rows a second, so allow for less.
SLOWEST_ROWS_PER_SECOND = 25
FINISH_MARGIN = 5.0


class PrinterError(HomeAssistantError):
    """Printing failed."""

    def __init__(self, key: str, **placeholders: str) -> None:
        super().__init__(
            translation_domain=DOMAIN,
            translation_key=key,
            translation_placeholders=placeholders or None,
        )


class T02Printer:
    """The T02 accepts one connection at a time, so connect only while needed."""

    def __init__(
        self,
        hass: HomeAssistant,
        address: str,
        name: str,
        *,
        density: int,
        feed_mm: int,
        pre_feed_mm: int,
    ) -> None:
        self.hass = hass
        self.address = address
        self.name = name
        self.density = density
        self.feed_mm = feed_mm
        self.pre_feed_mm = pre_feed_mm
        self.status = protocol.PrinterStatus()
        self._lock = asyncio.Lock()
        self._listeners: list[Callable[[], None]] = []
        self._complete = asyncio.Event()

    @callback
    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)
        return lambda: self._listeners.remove(listener)

    @callback
    def _notification(self, _sender, data: bytearray) -> None:
        payload = bytes(data)
        _LOGGER.debug("%s notification: %s", self.address, payload.hex(" "))
        if protocol.is_print_complete(payload):
            self._complete.set()
        status = protocol.apply_notification(self.status, payload)
        if status != self.status:
            self.status = status
            for listener in list(self._listeners):
                listener()

    def _ble_device(self):
        return bluetooth.async_ble_device_from_address(
            self.hass, self.address, connectable=True
        )

    async def _connect(self) -> BleakClientWithServiceCache:
        if (device := self._ble_device()) is None:
            raise PrinterError("not_found", name=self.name)
        client = await establish_connection(
            BleakClientWithServiceCache,
            device,
            self.name,
            ble_device_callback=lambda: self._ble_device() or device,
        )
        try:
            service = client.services.get_service(protocol.SERVICE_UUID)
            if service is None:
                raise PrinterError("unsupported", name=self.name)
            for char in service.characteristics:
                if "notify" in char.properties or "indicate" in char.properties:
                    await client.start_notify(char, self._notification)
        except BaseException:
            await client.disconnect()
            raise
        return client

    async def _write(self, client, data: bytes) -> None:
        char = client.services.get_characteristic(protocol.WRITE_UUID)
        if char is None:
            raise PrinterError("unsupported", name=self.name)
        response = "write-without-response" not in char.properties
        size = max(20, min(MAX_CHUNK, char.max_write_without_response_size))
        for start in range(0, len(data), size):
            await client.write_gatt_char(
                char, data[start : start + size], response=response
            )
            await asyncio.sleep(CHUNK_DELAY)

    async def _query_status(self, client) -> None:
        self.status = protocol.forget_faults(self.status)
        for query in protocol.STATUS_QUERIES:
            await self._write(client, query)
            await asyncio.sleep(0.05)
        await asyncio.sleep(STATUS_WAIT)
        for listener in list(self._listeners):
            listener()

    async def async_refresh_status(self) -> None:
        async with self._lock:
            try:
                client = await self._connect()
                try:
                    await self._query_status(client)
                finally:
                    await client.disconnect()
            except (BleakError, TimeoutError, OSError) as err:
                raise PrinterError("connection", error=str(err)) from err

    async def async_print(
        self,
        image: Image.Image,
        *,
        copies: int = 1,
        density: int | None = None,
        feed_mm: int | None = None,
        pre_feed_mm: int | None = None,
    ) -> None:
        """Print a prepared (384 wide, mode "1") image."""
        copies = max(1, min(MAX_COPIES, copies))
        feed = self.feed_mm if feed_mm is None else feed_mm
        lead = self.pre_feed_mm if pre_feed_mm is None else pre_feed_mm

        def encode() -> tuple[bytes, int]:
            rows = imaging.to_rows(image, feed, lead) * copies
            job = protocol.build_job(rows, density or self.density)
            return job, len(rows) // protocol.BYTES_PER_ROW

        job, row_count = await self.hass.async_add_executor_job(encode)
        async with self._lock:
            try:
                client = await self._connect()
                try:
                    await self._query_status(client)
                    if self.status.paper_out:
                        raise PrinterError("paper_out", name=self.name)
                    if self.status.lid_open:
                        raise PrinterError("lid_open", name=self.name)
                    self._complete.clear()
                    await self._write(client, job)
                    # The printer is still printing, and dropping the link
                    # cuts it short.
                    longest = row_count / SLOWEST_ROWS_PER_SECOND
                    try:
                        async with asyncio.timeout(longest + FINISH_MARGIN):
                            await self._complete.wait()
                    except TimeoutError:
                        pass
                finally:
                    await client.disconnect()
            except (BleakError, TimeoutError, OSError) as err:
                raise PrinterError("connection", error=str(err)) from err
