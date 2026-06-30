from __future__ import annotations

import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()


@router.websocket("/stream")
async def stream_preview(websocket: WebSocket):
    await websocket.accept()
    service = websocket.app.state.capture_service
    last_frame_number = -1

    try:
        while True:
            try:
                message = await asyncio.wait_for(websocket.receive_text(), timeout=0.05)
                if message:
                    pass
            except asyncio.TimeoutError:
                pass
            except WebSocketDisconnect:
                raise

            frame, frame_number = service.get_preview_frame()
            if frame and frame_number != last_frame_number:
                await websocket.send_bytes(frame)
                last_frame_number = frame_number
            else:
                await asyncio.sleep(1 / 120)
    except WebSocketDisconnect:
        return
