"""FastAPI application for Chef iQ temperature monitoring."""
import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database import init_database
from app.services.ble_scanner import BLEScannerService
from app.services.websocket_manager import WebSocketManager
from app.services.cook_service import CookService
from app.api import probes, readings, cooks, safety, websocket as ws_api


# Global instances
ws_manager = WebSocketManager()
cook_service = CookService(ws_manager=ws_manager)
ble_scanner = BLEScannerService(ws_manager=ws_manager, cook_service=cook_service)
ble_task = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Lifespan context manager for startup and shutdown events.

    Startup:
    - Initialize database (create tables if they don't exist)
    - Start BLE scanner as background task
    - Inject WebSocket manager into router

    Shutdown:
    - Stop BLE scanner
    """
    global ble_task

    # Startup
    print("Starting Chef iQ Monitor API...")

    # Initialize database
    init_database()

    # Inject WebSocket manager into router
    ws_api.set_ws_manager(ws_manager)

    # Start BLE scanner in background
    ble_task = asyncio.create_task(ble_scanner.run())
    print("BLE scanner started")

    yield

    # Shutdown
    print("Shutting down Chef iQ Monitor API...")

    # Stop BLE scanner
    if ble_task:
        ble_scanner.stop()
        ble_task.cancel()
        try:
            await ble_task
        except asyncio.CancelledError:
            pass

    print("BLE scanner stopped")


# Create FastAPI app
app = FastAPI(
    title="Chef iQ Monitor API",
    description="Real-time temperature monitoring for Chef iQ probes",
    version="1.0.0",
    lifespan=lifespan
)

# Configure CORS
origins = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://localhost").split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Include API routers
app.include_router(probes.router, prefix="/api/v1/probes", tags=["probes"])
app.include_router(readings.router, prefix="/api/v1/readings", tags=["readings"])
app.include_router(cooks.router, prefix="/api/v1/cooks", tags=["cooks"])
app.include_router(safety.router, prefix="/api/v1/safety", tags=["safety"])
app.include_router(ws_api.router, prefix="/ws", tags=["websocket"])


# Health check endpoint
@app.get("/health")
def health_check():
    """Health check endpoint for monitoring."""
    return {
        "status": "healthy",
        "ble_scanner_running": ble_scanner.is_running,
        "active_websocket_connections": len(ws_manager.active_connections)
    }


# Root endpoint
@app.get("/")
def root():
    """Root endpoint with API information."""
    return {
        "name": "Chef iQ Monitor API",
        "version": "1.0.0",
        "docs_url": "/docs",
        "health_url": "/health"
    }
