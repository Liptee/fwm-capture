from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from time import monotonic
from typing import Any

from bleak import BleakClient, BleakScanner

from shared.schemas.slider import SliderDevice, SliderStatus

from .yc_onion_protocol import (
    DEFAULT_SPEED_PERCENT,
    FragmentAssembler,
    ProtocolError,
    encode_frame,
    fragment_frame,
    jog_frame,
    jog_stop_frame,
    parse_normal_status,
    speed_command_for_percent,
    status_frame,
)


LOGGER = logging.getLogger("uvicorn.error")


SERVICE_UUID = "0000ffe0-0000-1000-8000-00805f9b34fb"
WRITE_UUID = "0000ffe1-0000-1000-8000-00805f9b34fb"
NOTIFY_UUID = "0000ffe2-0000-1000-8000-00805f9b34fb"
DEFAULT_JOG_SPEED = 74800
SETUP_JOG_SPEED = speed_command_for_percent(DEFAULT_SPEED_PERCENT)
LOW_BATTERY_PERCENT = 20
JOG_WATCHDOG_SECONDS = 1.5
SHORT_STATUS_LENGTH = 3

DEVICE_INFO_UUIDS = {
    "model": "00002a24-0000-1000-8000-00805f9b34fb",
    "firmware": "00002a26-0000-1000-8000-00805f9b34fb",
    "manufacturer": "00002a29-0000-1000-8000-00805f9b34fb",
}


@dataclass(slots=True)
class _DiscoveredDevice:
    device: Any
    public: SliderDevice


def device_id_from_manufacturer_data(data: dict[int, bytes]) -> bytes | None:
    """Extract the seven-byte motor ID from a YC Onion advertisement."""

    for value in data.values():
        if len(value) >= 10 and value[:3] == bytes.fromhex("100A02"):
            return bytes(value[3:10])
    return None


class YcOnionSliderService:
    """Own the single BLE connection used by the local web application."""

    def __init__(self) -> None:
        self._client: BleakClient | None = None
        self._device_id: bytes | None = None
        self._identifier: str | None = None
        self._name: str | None = None
        self._device_info: dict[str, str] = {}
        self._discovered: dict[str, _DiscoveredDevice] = {}
        self._assembler = FragmentAssembler()
        self._status_event = asyncio.Event()
        self._io_lock = asyncio.Lock()
        self._status_lock = asyncio.Lock()
        self._control_lock = asyncio.Lock()
        self._latest_control_sequence = -1
        self._last_refresh = 0.0
        self._last_status_attempt = 0.0
        self._coordinate: int | None = None
        self._velocity: int | None = None
        self._battery_percent: int | None = None
        self._point_a: int | None = None
        self._point_b: int | None = None
        self._jogging = False
        self._jog_watchdog_task: asyncio.Task[None] | None = None
        self._disconnecting = False
        self._status_warning: str | None = None
        self._error: str | None = None

    @property
    def connected(self) -> bool:
        return bool(self._client and self._client.is_connected)

    async def scan(self, timeout_s: float = 6.0) -> list[SliderDevice]:
        timeout_s = min(max(timeout_s, 1.0), 15.0)
        found = await BleakScanner.discover(timeout=timeout_s, return_adv=True)
        discovered: dict[str, _DiscoveredDevice] = {}

        for device, advertisement in found.values():
            service_uuids = {uuid.lower() for uuid in advertisement.service_uuids or []}
            if SERVICE_UUID not in service_uuids:
                continue
            device_id = device_id_from_manufacturer_data(advertisement.manufacturer_data)
            if device_id is None:
                continue
            identifier = str(device.address)
            public = SliderDevice(
                identifier=identifier,
                name=device.name or advertisement.local_name or "YC Onion slider",
                local_name=advertisement.local_name,
                rssi=advertisement.rssi,
                device_id=device_id.hex().upper(),
            )
            discovered[identifier] = _DiscoveredDevice(device=device, public=public)

        self._discovered = discovered
        return sorted(
            (item.public for item in discovered.values()),
            key=lambda item: item.rssi if item.rssi is not None else -999,
            reverse=True,
        )

    async def connect(self, identifier: str) -> SliderStatus:
        if self.connected and self._identifier == identifier:
            return await self.get_status(refresh=True)
        if self.connected:
            await self.disconnect()

        discovered = self._discovered.get(identifier)
        if discovered is None:
            await self.scan()
            discovered = self._discovered.get(identifier)
        if discovered is None:
            raise RuntimeError("Слайдер больше не найден. Запустите поиск ещё раз.")

        self._error = None
        self._status_warning = None
        self._point_a = None
        self._point_b = None
        self._coordinate = None
        self._velocity = 0
        self._battery_percent = None
        self._last_refresh = 0.0
        self._last_status_attempt = 0.0
        self._latest_control_sequence = -1
        self._assembler.reset()
        self._device_id = bytes.fromhex(discovered.public.device_id)
        self._identifier = identifier
        self._name = discovered.public.name
        client = BleakClient(discovered.device, disconnected_callback=self._on_disconnect)
        self._client = client

        try:
            await client.connect(timeout=15.0)
            if client.services.get_characteristic(WRITE_UUID) is None:
                raise RuntimeError("У слайдера отсутствует характеристика команд FFE1")
            if client.services.get_characteristic(NOTIFY_UUID) is None:
                raise RuntimeError("У слайдера отсутствует характеристика уведомлений FFE2")
            await client.start_notify(NOTIFY_UUID, self._on_notification)
            self._device_info = await self._read_device_info(client)
            # A continuous jog survives BLE/client failures on this firmware.
            # Always make a newly established connection safe before status IO.
            await self._write_frame(jog_stop_frame(self._device_id))
        except Exception:
            if client.is_connected:
                await client.disconnect()
            self._client = None
            self._discovered.pop(identifier, None)
            raise

        # Some firmware revisions need time after enabling FFE2 notifications.
        # Status is auxiliary: a timeout must not tear down a valid BLE link.
        await asyncio.sleep(0.25)
        try:
            await self._request_status(timeout_s=2.0)
        except TimeoutError:
            self._error = "Bluetooth подключён; ожидаем ответ статуса"

        return self._status_model()

    async def disconnect(self) -> None:
        client = self._client
        if client is None:
            return
        self._cancel_jog_watchdog()
        self._disconnecting = True
        try:
            if client.is_connected:
                if self._jogging and self._device_id is not None:
                    try:
                        await self._write_frame(jog_stop_frame(self._device_id))
                    except Exception:
                        pass
                try:
                    await client.stop_notify(NOTIFY_UUID)
                except Exception:
                    pass
                await client.disconnect()
        finally:
            self._client = None
            self._jogging = False
            self._disconnecting = False
            self._status_warning = None
            self._error = None

    async def get_status(self, refresh: bool = True) -> SliderStatus:
        if (
            self.connected
            and refresh
            and monotonic() - self._last_status_attempt >= 2.0
        ):
            try:
                await self._request_status(timeout_s=2.0)
            except TimeoutError:
                if self._last_refresh == 0.0:
                    self._error = "Bluetooth подключён; ожидаем ответ статуса"
                else:
                    self._status_warning = (
                        "Нет свежего ответа статуса. Управление доступно; "
                        "координата, скорость и заряд показаны по последним данным."
                    )
            except Exception as exc:
                self._error = str(exc)
        return self._status_model()

    async def jog(
        self,
        direction: str,
        speed: int = SETUP_JOG_SPEED,
        sequence: int | None = None,
    ) -> SliderStatus:
        requested_at = monotonic()
        LOGGER.debug(
            "YC_ONION_TRACE jog_requested direction=%s speed=%d sequence=%s",
            direction,
            speed,
            sequence,
        )
        self._ensure_connected()
        if direction not in {"left", "right"}:
            raise ValueError("direction must be 'left' or 'right'")
        if not 1 <= speed <= DEFAULT_JOG_SPEED:
            raise ValueError(f"speed must be between 1 and {DEFAULT_JOG_SPEED}")
        assert self._device_id is not None
        signed_speed = -speed if direction == "left" else speed
        async with self._control_lock:
            LOGGER.debug(
                "YC_ONION_TRACE jog_lock_acquired sequence=%s wait_ms=%.1f latest=%d",
                sequence,
                (monotonic() - requested_at) * 1000,
                self._latest_control_sequence,
            )
            if sequence is not None and sequence <= self._latest_control_sequence:
                LOGGER.debug("YC_ONION_TRACE jog_rejected_stale sequence=%s", sequence)
                return self._status_model()
            if sequence is not None:
                self._latest_control_sequence = sequence
            await self._write_frame(jog_frame(self._device_id, signed_speed))
            self._jogging = True
            self._velocity = signed_speed
            self._arm_jog_watchdog()
            LOGGER.debug(
                "YC_ONION_TRACE jog_applied sequence=%s elapsed_ms=%.1f",
                sequence,
                (monotonic() - requested_at) * 1000,
            )
        return self._status_model()

    async def stop(self, sequence: int | None = None) -> SliderStatus:
        requested_at = monotonic()
        LOGGER.debug("YC_ONION_TRACE stop_requested sequence=%s", sequence)
        self._ensure_connected()
        self._cancel_jog_watchdog()
        assert self._device_id is not None
        async with self._control_lock:
            LOGGER.debug(
                "YC_ONION_TRACE stop_lock_acquired sequence=%s wait_ms=%.1f latest=%d",
                sequence,
                (monotonic() - requested_at) * 1000,
                self._latest_control_sequence,
            )
            if sequence is not None and sequence < self._latest_control_sequence:
                LOGGER.debug("YC_ONION_TRACE stop_rejected_stale sequence=%s", sequence)
                return self._status_model()
            if sequence is not None:
                self._latest_control_sequence = sequence
            await self._write_frame(jog_stop_frame(self._device_id))
            self._jogging = False
            self._velocity = 0
            LOGGER.debug(
                "YC_ONION_TRACE stop_written sequence=%s elapsed_ms=%.1f",
                sequence,
                (monotonic() - requested_at) * 1000,
            )
        try:
            await self._request_status(timeout_s=2.0)
        except TimeoutError:
            pass
        LOGGER.debug(
            "YC_ONION_TRACE stop_completed sequence=%s elapsed_ms=%.1f",
            sequence,
            (monotonic() - requested_at) * 1000,
        )
        return self._status_model()

    async def emergency_stop(self, sequence: int | None = None) -> SliderStatus:
        """Stop even when the managed connection has already been lost."""

        if self.connected:
            return await self.stop(sequence=sequence)

        devices = await self.scan(timeout_s=4.0)
        if self._device_id is not None:
            device_id_hex = self._device_id.hex().upper()
            target = next((item for item in devices if item.device_id == device_id_hex), None)
        else:
            target = devices[0] if devices else None
        if target is None:
            raise RuntimeError("YC Onion не найден для аварийной остановки")

        discovered = self._discovered[target.identifier]
        device_id = bytes.fromhex(target.device_id)
        client = BleakClient(discovered.device)
        try:
            await client.connect(timeout=12.0)
            for packet in fragment_frame(encode_frame(jog_stop_frame(device_id))):
                await client.write_gatt_char(WRITE_UUID, packet, response=False)
            await asyncio.sleep(0.2)
        finally:
            if client.is_connected:
                await client.disconnect()
        self._jogging = False
        self._velocity = 0
        self._error = None
        return self._status_model()

    async def set_point(self, point: str) -> SliderStatus:
        self._ensure_connected()
        if self._jogging:
            raise RuntimeError("Сначала остановите слайдер")
        await self._request_status(timeout_s=2.0)
        if self._coordinate is None:
            raise RuntimeError("Не получена текущая координата слайдера")

        if point == "a":
            self._point_a = self._coordinate
            self._point_b = None
        elif point == "b":
            if self._point_a is None:
                raise RuntimeError("Сначала установите точку A")
            if self._coordinate <= self._point_a:
                raise RuntimeError("Точка B должна находиться правее точки A")
            self._point_b = self._coordinate
        else:
            raise ValueError("point must be 'a' or 'b'")
        return self._status_model()

    async def _request_status(self, timeout_s: float) -> None:
        self._ensure_connected()
        assert self._device_id is not None
        self._last_status_attempt = monotonic()
        requested_at = monotonic()
        LOGGER.debug("YC_ONION_TRACE status_requested timeout_s=%.1f", timeout_s)
        async with self._status_lock:
            self._status_event.clear()
            # Do not hold the BLE write lock while waiting up to two seconds
            # for a status notification. STOP must always be able to write.
            await self._write_frame(status_frame(self._device_id))
            try:
                await asyncio.wait_for(self._status_event.wait(), timeout=timeout_s)
                LOGGER.debug(
                    "YC_ONION_TRACE status_completed elapsed_ms=%.1f",
                    (monotonic() - requested_at) * 1000,
                )
            except asyncio.TimeoutError as exc:
                LOGGER.debug(
                    "YC_ONION_TRACE status_timeout elapsed_ms=%.1f",
                    (monotonic() - requested_at) * 1000,
                )
                raise TimeoutError("Слайдер не ответил на запрос статуса") from exc

    async def _write_frame(self, frame: Any) -> None:
        async with self._io_lock:
            await self._write_frame_unlocked(frame)

    async def _write_frame_unlocked(self, frame: Any) -> None:
        self._ensure_connected()
        assert self._client is not None
        encoded = encode_frame(frame)
        LOGGER.debug(
            "YC_ONION_TRACE tx_start command=0x%04X bytes=%s",
            frame.command,
            encoded.hex().upper(),
        )
        for packet in fragment_frame(encoded):
            await self._client.write_gatt_char(WRITE_UUID, packet, response=False)
        LOGGER.debug("YC_ONION_TRACE tx_done command=0x%04X", frame.command)

    def _on_notification(self, _characteristic: Any, data: bytearray) -> None:
        LOGGER.debug("YC_ONION_TRACE rx_chunk bytes=%s", bytes(data).hex().upper())
        try:
            frame = self._assembler.feed(bytes(data))
            if frame is None or frame.command != 0x8002:
                return
            if len(frame.payload) == SHORT_STATUS_LENGTH:
                # The BLE module can answer a status request before the motor
                # controller has supplied its coordinate/battery block.  This
                # is a valid response, not a timeout or a broken connection.
                # Wake the waiter and keep movement disabled until a later
                # 22-byte status arrives.
                message = (
                    "контроллер мотора пока не передаёт свежую координату, "
                    "скорость и заряд."
                )
                if self._last_refresh == 0.0:
                    self._error = f"Bluetooth подключён; {message}"
                else:
                    self._status_warning = message
                self._status_event.set()
                return
            status = parse_normal_status(frame)
        except ProtocolError as exc:
            self._error = str(exc)
            self._status_event.set()
            return

        self._velocity = status.velocity
        self._coordinate = status.coordinate
        self._battery_percent = status.battery_percent
        self._last_refresh = monotonic()
        self._status_warning = None
        self._error = None
        self._status_event.set()

    def _on_disconnect(self, _client: BleakClient) -> None:
        self._cancel_jog_watchdog()
        self._jogging = False
        if self._identifier is not None:
            self._discovered.pop(self._identifier, None)
        if not self._disconnecting:
            self._status_warning = None
            self._error = "Bluetooth-соединение со слайдером потеряно"

    async def _read_device_info(self, client: BleakClient) -> dict[str, str]:
        result: dict[str, str] = {}
        for name, uuid in DEVICE_INFO_UUIDS.items():
            try:
                value = await client.read_gatt_char(uuid)
            except Exception:
                continue
            result[name] = bytes(value).rstrip(b"\x00").decode(errors="replace")
        return result

    def _ensure_connected(self) -> None:
        if not self.connected:
            raise RuntimeError("Слайдер не подключён")

    def _arm_jog_watchdog(self) -> None:
        self._cancel_jog_watchdog()
        self._jog_watchdog_task = asyncio.create_task(self._jog_watchdog())

    def _cancel_jog_watchdog(self) -> None:
        task = self._jog_watchdog_task
        self._jog_watchdog_task = None
        if task is not None and task is not asyncio.current_task():
            task.cancel()

    async def _jog_watchdog(self) -> None:
        try:
            await asyncio.sleep(JOG_WATCHDOG_SECONDS)
            if self._jogging and self.connected:
                await self.stop()
        except (asyncio.CancelledError, RuntimeError):
            return
        except Exception as exc:
            self._jogging = False
            self._error = f"Не удалось автоматически остановить слайдер: {exc}"

    def _status_model(self) -> SliderStatus:
        battery = self._battery_percent
        return SliderStatus(
            connected=self.connected,
            identifier=self._identifier,
            name=self._name,
            model=self._device_info.get("model"),
            firmware=self._device_info.get("firmware"),
            manufacturer=self._device_info.get("manufacturer"),
            device_id=self._device_id.hex().upper() if self._device_id else None,
            battery_percent=battery,
            low_battery=battery is not None and battery <= LOW_BATTERY_PERCENT,
            status_ready=self.connected and self._last_refresh > 0.0,
            coordinate=self._coordinate,
            velocity=self._velocity,
            point_a=self._point_a,
            point_b=self._point_b,
            points_ready=(
                self._point_a is not None
                and self._point_b is not None
                and self._point_a < self._point_b
            ),
            jogging=self._jogging,
            status_warning=self._status_warning,
            error=self._error,
        )
