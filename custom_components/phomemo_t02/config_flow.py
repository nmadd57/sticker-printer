"""Set up a T02 found over Bluetooth, and edit its options."""

from __future__ import annotations

import re
from typing import Any

import voluptuous as vol
from homeassistant.components.bluetooth import (
    BluetoothServiceInfoBleak,
    async_discovered_service_info,
)
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlowWithReload,
)
from homeassistant.const import CONF_ADDRESS
from homeassistant.core import callback
from homeassistant.helpers import selector
from homeassistant.helpers.device_registry import format_mac

from .const import (
    CONF_DENSITY,
    CONF_FEED_MM,
    CONF_IPP_ENABLED,
    CONF_IPP_PORT,
    CONF_PRE_FEED_MM,
    DEFAULT_DENSITY,
    DEFAULT_FEED_MM,
    DEFAULT_IPP_ENABLED,
    DEFAULT_IPP_PORT,
    DEFAULT_PRE_FEED_MM,
    DOMAIN,
)

NAME_PREFIXES = ("T02", "Mr.in_T02")
ADDRESS = re.compile(r"^([0-9A-F]{2}:){5}[0-9A-F]{2}$")


def _number(low: int, high: int):
    return vol.All(
        selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=low, max=high, step=1, mode=selector.NumberSelectorMode.BOX
            )
        ),
        vol.Coerce(int),
    )


def _options_schema(options: dict[str, Any], full: bool) -> dict:
    schema = {
        vol.Required(
            CONF_IPP_ENABLED,
            default=options.get(CONF_IPP_ENABLED, DEFAULT_IPP_ENABLED),
        ): selector.BooleanSelector(),
        vol.Required(
            CONF_IPP_PORT, default=options.get(CONF_IPP_PORT, DEFAULT_IPP_PORT)
        ): _number(1024, 65535),
    }
    if full:
        schema[
            vol.Required(
                CONF_DENSITY, default=options.get(CONF_DENSITY, DEFAULT_DENSITY)
            )
        ] = _number(1, 5)
        schema[
            vol.Required(
                CONF_PRE_FEED_MM,
                default=options.get(CONF_PRE_FEED_MM, DEFAULT_PRE_FEED_MM),
            )
        ] = _number(0, 50)
        schema[
            vol.Required(
                CONF_FEED_MM, default=options.get(CONF_FEED_MM, DEFAULT_FEED_MM)
            )
        ] = _number(0, 50)
    return schema


class T02ConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    def __init__(self) -> None:
        self._address: str | None = None
        self._name = "Phomemo T02"

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> T02OptionsFlow:
        return T02OptionsFlow()

    async def async_step_bluetooth(
        self, discovery_info: BluetoothServiceInfoBleak
    ) -> ConfigFlowResult:
        await self.async_set_unique_id(format_mac(discovery_info.address))
        self._abort_if_unique_id_configured()
        self._address = discovery_info.address
        self.context["title_placeholders"] = {"name": discovery_info.name}
        return await self.async_step_confirm()

    async def async_step_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(
                title=self._name,
                data={CONF_ADDRESS: self._address},
                options=user_input,
            )
        return self.async_show_form(
            step_id="confirm",
            data_schema=vol.Schema(_options_schema({}, full=False)),
            description_placeholders={"address": self._address},
        )

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        errors = {}
        if user_input is not None:
            address = user_input[CONF_ADDRESS].strip().upper().replace("-", ":")
            if ADDRESS.match(address):
                await self.async_set_unique_id(
                    format_mac(address), raise_on_progress=False
                )
                self._abort_if_unique_id_configured()
                self._address = address
                return await self.async_step_confirm()
            errors[CONF_ADDRESS] = "invalid_address"

        configured = self._async_current_ids()
        found = [
            selector.SelectOptionDict(
                value=info.address, label=f"{info.name} ({info.address})"
            )
            for info in async_discovered_service_info(self.hass, connectable=True)
            if info.name.startswith(NAME_PREFIXES)
            and format_mac(info.address) not in configured
        ]
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_ADDRESS): selector.SelectSelector(
                        selector.SelectSelectorConfig(
                            options=found, custom_value=True
                        )
                    )
                }
            ),
            errors=errors,
        )


class T02OptionsFlow(OptionsFlowWithReload):
    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(data=user_input)
        options = dict(self.config_entry.options)
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(_options_schema(options, full=True)),
        )
