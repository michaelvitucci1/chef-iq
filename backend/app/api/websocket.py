"""WebSocket endpoint for real-time updates."""
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

# This will be injected from main.py
ws_manager = None

router = APIRouter()


def set_ws_manager(manager):
    """Set the WebSocket manager instance (called from main.py)."""
    global ws_manager
    ws_manager = manager


@router.websocket("/live")
async def websocket_live(websocket: WebSocket):
    """
    WebSocket endpoint for real-time probe updates.

    Clients connect to this endpoint to receive:
    - Real-time sensor readings
    - Cook notifications (approaching / done)
    - Probe discovery events

    Usage:
        ws = new WebSocket('ws://localhost:8000/ws/live');
        ws.onmessage = (event) => {
            const data = JSON.parse(event.data);
            console.log(data.type, data);
        };
    """
    if ws_manager is None:
        await websocket.close(code=1011, reason="WebSocket manager not initialized")
        return

    await ws_manager.connect(websocket)
    try:
        # Keep connection alive and handle client messages
        while True:
            data = await websocket.receive_text()

            # Handle ping/pong keepalive
            if data == "ping":
                await websocket.send_text("pong")

    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception as e:
        print(f"WebSocket error: {e}")
        ws_manager.disconnect(websocket)
