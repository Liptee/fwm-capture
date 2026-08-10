from __future__ import annotations

import asyncio

import pytest

import services.slider.service as slider_service_module
from services.slider.service import YcOnionSliderService, device_id_from_manufacturer_data
from services.slider.yc_onion_protocol import (
    CMD_JOG,
    CMD_STATUS,
    Frame,
    FragmentAssembler,
    ProtocolError,
    crc16_yc,
    decode_frame,
    encode_frame,
    fragment_frame,
    captured_b_to_a_start_frame,
    jog_frame,
    jog_stop_frame,
    pass_config_frame,
    pass_pause_frame,
    parse_normal_status,
    speed_command_for_percent,
    status_frame,
)


DEVICE_ID = bytes.fromhex("CE5FB902E1A4F7")


def test_crc_matches_captured_status_request():
    body = bytes.fromhex("5A0202CE5FB902E1A4F700000002")
    assert crc16_yc(body) == 0x30F0


def test_encode_captured_commands():
    assert encode_frame(status_frame(DEVICE_ID)).hex().upper() == (
        "5A0202CE5FB902E1A4F70000000230F0"
    )
    assert encode_frame(jog_frame(DEVICE_ID, -74800)).hex().upper() == (
        "5A0202CE5FB902E1A4F700040101FFFEDBD0145F"
    )
    assert encode_frame(jog_frame(DEVICE_ID, 74800)).hex().upper() == (
        "5A0202CE5FB902E1A4F700040101000124306E4E"
    )
    assert encode_frame(jog_stop_frame(DEVICE_ID)).hex().upper() == (
        "5A0202CE5FB902E1A4F70000010203C1"
    )


@pytest.mark.parametrize(
    ("percent", "speed", "expected_crc"),
    [
        (20, 167, "BB4F"),
        (50, 964, "18A2"),
        (100, 74800, "A1AF"),
    ],
)
def test_encode_captured_b_to_a_pass_configurations(percent, speed, expected_crc):
    del percent  # Documents which app setting produced each captured speed.
    encoded = encode_frame(pass_config_frame(DEVICE_ID, 0x2776, 0x7590, speed))
    assert encoded.hex().upper() == (
        "5A0202CE5FB902E1A4F700150205"
        "0001010000277600007590"
        f"{speed:08X}"
        "020000460200"
        f"{expected_crc}"
    )


def test_encode_captured_b_to_a_start_and_pause():
    assert encode_frame(captured_b_to_a_start_frame(DEVICE_ID)).hex().upper() == (
        "5A0202CE5FB902E1A4F7000602010201000000003C67"
    )
    assert encode_frame(pass_pause_frame(DEVICE_ID)).hex().upper() == (
        "5A0202CE5FB902E1A4F7000002025692"
    )


def test_speed_percentage_mapping_preserves_captures_and_defaults_to_90_percent():
    assert speed_command_for_percent(20) == 167
    assert speed_command_for_percent(50) == 964
    assert speed_command_for_percent(90) == 60033
    assert speed_command_for_percent(100) == 74800
    assert slider_service_module.SETUP_JOG_SPEED == 60033

    with pytest.raises(ProtocolError, match="between 20 and 100"):
        speed_command_for_percent(19)


def test_fragmentation_matches_captured_left_jog():
    packets = fragment_frame(encode_frame(jog_frame(DEVICE_ID, -74800)))
    assert [packet.hex().upper() for packet in packets] == [
        "405A0202CE5FB902E1A4F700040101FFFEDBD014",
        "C05F",
    ]


def test_reassembles_captured_status_response():
    packets = [
        bytes.fromhex("405A0202CE5FB902E1A4F7001680020000010000"),
        bytes.fromhex("C0000000007590130000269C00070B140000BAE5"),
    ]
    frame = FragmentAssembler().feed_all(packets)[0]
    assert frame.command == 0x8002
    assert frame.payload[3:7] == bytes.fromhex("00000000")
    assert frame.payload[7:11] == bytes.fromhex("00007590")


def test_parses_directly_captured_normal_status_and_low_battery_value():
    packets = [
        bytes.fromhex("405A0202CE5FB902E1A4F7001680020000010000"),
        bytes.fromhex("C00000000027761300002776000075900000A227"),
    ]
    frame = FragmentAssembler().feed_all(packets)[0]
    status = parse_normal_status(frame)
    assert status.velocity == 0
    assert status.coordinate == 0x2776
    assert status.battery_percent == 19
    assert status.stored_point_a == 0x2776
    assert status.stored_point_b == 0x7590


def test_short_status_response_keeps_connection_pending_instead_of_timing_out():
    service = YcOnionSliderService()
    service._client = type("ConnectedClient", (), {"is_connected": True})()

    service._on_notification(
        None,
        bytearray.fromhex("005A0202CE5FB902E1A4F7000380020000003A54"),
    )

    status = service._status_model()
    assert service._status_event.is_set()
    assert status.connected is True
    assert status.status_ready is False
    assert status.coordinate is None
    assert status.error is not None
    assert "контроллер мотора" in status.error


def test_status_timeout_keeps_cached_telemetry_without_blocking_control():
    async def scenario():
        service = YcOnionSliderService()
        service._client = type("ConnectedClient", (), {"is_connected": True})()
        service._last_refresh = 1.0
        service._coordinate = 123

        async def timeout_status(timeout_s):
            del timeout_s
            raise TimeoutError("Слайдер не ответил на запрос статуса")

        service._request_status = timeout_status  # type: ignore[method-assign]
        status = await service.get_status(refresh=True)

        assert status.status_ready is True
        assert status.coordinate == 123
        assert status.status_warning is not None
        assert status.error is None

    asyncio.run(scenario())


def test_extracts_device_id_from_captured_advertisement():
    manufacturer_data = {1284: bytes.fromhex("100A02CE5FB902E1A4F700")}
    assert device_id_from_manufacturer_data(manufacturer_data) == DEVICE_ID


def test_jog_watchdog_calls_stop(monkeypatch):
    async def scenario():
        service = YcOnionSliderService()
        service._jogging = True
        service._client = type("ConnectedClient", (), {"is_connected": True})()
        stopped = asyncio.Event()

        async def fake_stop():
            service._jogging = False
            stopped.set()
            return service._status_model()

        service.stop = fake_stop  # type: ignore[method-assign]
        monkeypatch.setattr(slider_service_module, "JOG_WATCHDOG_SECONDS", 0.01)
        service._arm_jog_watchdog()
        await asyncio.wait_for(stopped.wait(), timeout=0.5)
        assert service._jogging is False

    asyncio.run(scenario())


def test_status_timeout_does_not_block_stop_write():
    async def scenario():
        service = YcOnionSliderService()
        service._client = type("ConnectedClient", (), {"is_connected": True})()
        service._device_id = DEVICE_ID
        status_written = asyncio.Event()
        stop_written = asyncio.Event()

        async def fake_write(frame):
            if frame == status_frame(DEVICE_ID):
                status_written.set()
            if frame == jog_stop_frame(DEVICE_ID):
                stop_written.set()

        service._write_frame_unlocked = fake_write  # type: ignore[method-assign]
        status_task = asyncio.create_task(service._request_status(timeout_s=1.0))
        await asyncio.wait_for(status_written.wait(), timeout=0.1)
        stop_task = asyncio.create_task(service.stop())

        await asyncio.wait_for(stop_written.wait(), timeout=0.1)
        status_task.cancel()
        stop_task.cancel()
        await asyncio.gather(status_task, stop_task, return_exceptions=True)

    asyncio.run(scenario())


def test_stop_sequence_rejects_late_jog():
    async def scenario():
        service = YcOnionSliderService()
        service._client = type("ConnectedClient", (), {"is_connected": True})()
        service._device_id = DEVICE_ID
        writes = []

        async def fake_write(frame):
            writes.append(frame)

        async def fake_status(timeout_s):
            del timeout_s

        service._write_frame = fake_write  # type: ignore[method-assign]
        service._request_status = fake_status  # type: ignore[method-assign]

        await service.jog("right", 964, sequence=10)
        await service.stop(sequence=11)
        status = await service.jog("right", 964, sequence=10)

        assert writes == [
            jog_frame(DEVICE_ID, 964),
            jog_stop_frame(DEVICE_ID),
        ]
        assert status.jogging is False
        assert status.velocity == 0

    asyncio.run(scenario())


def test_decodes_single_fragment_response():
    packet = bytes.fromhex("005A0202CE5FB902E1A4F7000382030000011842")
    frame = FragmentAssembler().feed(packet)
    assert frame is not None
    assert frame.command == 0x8203
    assert frame.payload == bytes.fromhex("000001")


def test_rejects_bad_crc():
    data = bytearray(encode_frame(Frame(DEVICE_ID, CMD_STATUS)))
    data[-1] ^= 0x01
    with pytest.raises(ProtocolError, match="CRC mismatch"):
        decode_frame(bytes(data))


def test_roundtrip():
    original = Frame(DEVICE_ID, CMD_JOG, bytes.fromhex("000000A7"))
    assert decode_frame(encode_frame(original)) == original
