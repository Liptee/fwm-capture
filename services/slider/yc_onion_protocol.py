"""Codec for the BLE protocol used by the tested YC Onion motor slider.

The protocol was recovered from YC Onion 7.7.1 while it controlled a slider
over the FFE0/FFE1 BLE UART-style service.  This module deliberately contains
no Bluetooth I/O; it only builds, validates, fragments, and reassembles frames.
"""

from __future__ import annotations

from dataclasses import dataclass
from struct import pack, unpack
from typing import Iterable


MAGIC = 0x5A
PROTOCOL_VERSION = 0x02
DEVICE_TYPE_MOTOR = 0x02
DEVICE_ID_LENGTH = 7
BLE_PACKET_SIZE = 20
BLE_FRAGMENT_PAYLOAD_SIZE = BLE_PACKET_SIZE - 1

FRAGMENT_SINGLE = 0x00
FRAGMENT_FIRST = 0x40
FRAGMENT_MIDDLE = 0x80
FRAGMENT_LAST = 0xC0

CMD_STATUS = 0x0002
CMD_JOG = 0x0101
CMD_JOG_STOP = 0x0102
CMD_GOTO = 0x0103
CMD_PASS_START = 0x0201
CMD_PASS_PAUSE = 0x0202
CMD_PASS_CONFIGURE = 0x0205

# Stable across the captured 20%, 50%, and 100% B->A configurations.  Their
# meanings have not been decoded yet, so keep them visibly separate from the
# known A coordinate, B coordinate, and speed fields.
PASS_CONFIG_PREFIX = bytes.fromhex("000101")
PASS_CONFIG_SUFFIX = bytes.fromhex("020000460200")
CAPTURED_B_TO_A_START_PAYLOAD = bytes.fromhex("020100000000")

# Confirmed points from the YC Onion percentage control.  The firmware curve is
# strongly nonlinear, so values between captures are interpolated piecewise
# instead of treating the percentage as a fraction of 74800.
SPEED_PERCENT_ANCHORS = ((20, 167), (50, 964), (100, 74800))
MIN_SPEED_PERCENT = SPEED_PERCENT_ANCHORS[0][0]
MAX_SPEED_PERCENT = SPEED_PERCENT_ANCHORS[-1][0]
DEFAULT_SPEED_PERCENT = 90


class ProtocolError(ValueError):
    """Raised when a YC Onion frame is malformed."""


def speed_command_for_percent(percent: int) -> int:
    """Map the replacement UI percentage onto captured YC Onion speeds."""

    if not isinstance(percent, int) or isinstance(percent, bool):
        raise ProtocolError("speed percent must be an integer")
    if not MIN_SPEED_PERCENT <= percent <= MAX_SPEED_PERCENT:
        raise ProtocolError(
            f"speed percent must be between {MIN_SPEED_PERCENT} and {MAX_SPEED_PERCENT}"
        )

    for (low_percent, low_speed), (high_percent, high_speed) in zip(
        SPEED_PERCENT_ANCHORS, SPEED_PERCENT_ANCHORS[1:]
    ):
        if percent <= high_percent:
            percent_offset = percent - low_percent
            percent_span = high_percent - low_percent
            speed_delta = high_speed - low_speed
            # Positive integer half-up rounding, matching Math.round in the UI.
            interpolated = (speed_delta * percent_offset + percent_span // 2) // percent_span
            return low_speed + interpolated

    return SPEED_PERCENT_ANCHORS[-1][1]


@dataclass(frozen=True, slots=True)
class Frame:
    device_id: bytes
    command: int
    payload: bytes = b""
    version: int = PROTOCOL_VERSION
    device_type: int = DEVICE_TYPE_MOTOR


@dataclass(frozen=True, slots=True)
class MotorStatus:
    velocity: int
    coordinate: int
    battery_percent: int | None
    stored_point_a: int | None
    stored_point_b: int | None


def crc16_yc(data: bytes) -> int:
    """Return the slider's CRC-16.

    Parameters recovered from captured requests and responses:
    polynomial=0x1021, init=0xACE1, refin=false, refout=false, xorout=0.
    """

    crc = 0xACE1
    for value in data:
        crc ^= value << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc


def encode_frame(frame: Frame) -> bytes:
    """Encode one logical frame, without the BLE fragmentation byte."""

    if len(frame.device_id) != DEVICE_ID_LENGTH:
        raise ProtocolError(
            f"device_id must contain {DEVICE_ID_LENGTH} bytes, got {len(frame.device_id)}"
        )
    if not 0 <= frame.command <= 0xFFFF:
        raise ProtocolError(f"command does not fit uint16: {frame.command}")
    if len(frame.payload) > 0xFFFF:
        raise ProtocolError(f"payload is too large: {len(frame.payload)} bytes")

    body = b"".join(
        (
            bytes((MAGIC, frame.version, frame.device_type)),
            frame.device_id,
            pack(">H", len(frame.payload)),
            pack(">H", frame.command),
            frame.payload,
        )
    )
    return body + pack(">H", crc16_yc(body))


def decode_frame(data: bytes) -> Frame:
    """Validate and decode one reassembled logical frame."""

    minimum_length = 3 + DEVICE_ID_LENGTH + 2 + 2 + 2
    if len(data) < minimum_length:
        raise ProtocolError(f"frame is too short: {len(data)} bytes")
    if data[0] != MAGIC:
        raise ProtocolError(f"unexpected magic byte: 0x{data[0]:02X}")

    payload_length = unpack(">H", data[10:12])[0]
    expected_length = minimum_length + payload_length
    if len(data) != expected_length:
        raise ProtocolError(
            f"frame length mismatch: header says {expected_length}, got {len(data)}"
        )

    expected_crc = unpack(">H", data[-2:])[0]
    actual_crc = crc16_yc(data[:-2])
    if actual_crc != expected_crc:
        raise ProtocolError(
            f"CRC mismatch: expected 0x{expected_crc:04X}, calculated 0x{actual_crc:04X}"
        )

    return Frame(
        version=data[1],
        device_type=data[2],
        device_id=data[3:10],
        command=unpack(">H", data[12:14])[0],
        payload=data[14:-2],
    )


def fragment_frame(data: bytes) -> list[bytes]:
    """Split a logical frame into 20-byte BLE writes.

    The leading transport byte is 0x00 for an unfragmented frame, or 0x40,
    0x80, and 0xC0 for the first, intermediate, and final fragments.
    """

    if not data:
        raise ProtocolError("cannot fragment an empty frame")
    if len(data) <= BLE_FRAGMENT_PAYLOAD_SIZE:
        return [bytes((FRAGMENT_SINGLE,)) + data]

    chunks = [
        data[offset : offset + BLE_FRAGMENT_PAYLOAD_SIZE]
        for offset in range(0, len(data), BLE_FRAGMENT_PAYLOAD_SIZE)
    ]
    result: list[bytes] = []
    for index, chunk in enumerate(chunks):
        if index == 0:
            marker = FRAGMENT_FIRST
        elif index == len(chunks) - 1:
            marker = FRAGMENT_LAST
        else:
            marker = FRAGMENT_MIDDLE
        result.append(bytes((marker,)) + chunk)
    return result


class FragmentAssembler:
    """Reassemble BLE notifications into validated logical frames."""

    def __init__(self) -> None:
        self._buffer = bytearray()

    def reset(self) -> None:
        self._buffer.clear()

    def feed(self, packet: bytes) -> Frame | None:
        if not packet:
            raise ProtocolError("empty BLE packet")

        marker, fragment = packet[0], packet[1:]
        if marker == FRAGMENT_SINGLE:
            self.reset()
            return decode_frame(fragment)
        if marker == FRAGMENT_FIRST:
            self._buffer = bytearray(fragment)
            return None
        if marker == FRAGMENT_MIDDLE:
            if not self._buffer:
                raise ProtocolError("middle fragment received without a first fragment")
            self._buffer.extend(fragment)
            return None
        if marker == FRAGMENT_LAST:
            if not self._buffer:
                raise ProtocolError("last fragment received without a first fragment")
            self._buffer.extend(fragment)
            data = bytes(self._buffer)
            self.reset()
            return decode_frame(data)

        raise ProtocolError(f"unknown BLE fragment marker: 0x{marker:02X}")

    def feed_all(self, packets: Iterable[bytes]) -> list[Frame]:
        frames: list[Frame] = []
        for packet in packets:
            frame = self.feed(packet)
            if frame is not None:
                frames.append(frame)
        return frames


def status_frame(device_id: bytes) -> Frame:
    return Frame(device_id=device_id, command=CMD_STATUS)


def jog_frame(device_id: bytes, speed: int) -> Frame:
    if not -(2**31) <= speed < 2**31:
        raise ProtocolError(f"jog speed does not fit int32: {speed}")
    return Frame(device_id=device_id, command=CMD_JOG, payload=pack(">i", speed))


def jog_stop_frame(device_id: bytes) -> Frame:
    return Frame(device_id=device_id, command=CMD_JOG_STOP)


def pass_config_frame(
    device_id: bytes, point_a: int, point_b: int, speed: int
) -> Frame:
    """Build the captured 21-byte A/B pass configuration.

    The three int32 fields are confirmed.  The fixed prefix and suffix are
    preserved verbatim until captures from other firmware/models establish
    their meanings.
    """

    values = {"point_a": point_a, "point_b": point_b, "speed": speed}
    for name, value in values.items():
        if not -(2**31) <= value < 2**31:
            raise ProtocolError(f"{name} does not fit int32: {value}")

    payload = b"".join(
        (
            PASS_CONFIG_PREFIX,
            pack(">iii", point_a, point_b, speed),
            PASS_CONFIG_SUFFIX,
        )
    )
    return Frame(device_id=device_id, command=CMD_PASS_CONFIGURE, payload=payload)


def captured_b_to_a_start_frame(device_id: bytes) -> Frame:
    """Build the start command captured for a B-to-A video pass."""

    return Frame(
        device_id=device_id,
        command=CMD_PASS_START,
        payload=CAPTURED_B_TO_A_START_PAYLOAD,
    )


def pass_pause_frame(device_id: bytes) -> Frame:
    return Frame(device_id=device_id, command=CMD_PASS_PAUSE)


def parse_normal_status(frame: Frame) -> MotorStatus:
    """Decode the 22-byte payload returned by command ``8002``.

    Battery is inferred from the observed value (19) and the companion app's
    low-battery warning.  The coordinate and speed offsets are confirmed by
    controlled movement captures.  The two stored point fields match the last
    configured A/B pass and are exposed separately from session-selected
    points in the web controller.
    """

    if frame.command != (CMD_STATUS | 0x8000):
        raise ProtocolError(f"expected status response 0x8002, got 0x{frame.command:04X}")
    if len(frame.payload) != 22:
        raise ProtocolError(
            f"expected 22-byte normal status payload, got {len(frame.payload)}"
        )

    battery = frame.payload[11]
    return MotorStatus(
        velocity=unpack(">i", frame.payload[3:7])[0],
        coordinate=unpack(">i", frame.payload[7:11])[0],
        battery_percent=battery if battery <= 100 else None,
        stored_point_a=unpack(">i", frame.payload[12:16])[0],
        stored_point_b=unpack(">i", frame.payload[16:20])[0],
    )
