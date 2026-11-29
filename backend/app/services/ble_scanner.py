"""BLE Scanner Service for Chef iQ probes.

Refactored from chefiq_logger.py to integrate with database, WebSocket, and cook tracking.
"""
import asyncio
import time
from types import SimpleNamespace
from datetime import datetime
from typing import Optional

from bleak import BleakScanner
from chefiq_ble import ChefIqBluetoothDeviceData
from home_assistant_bluetooth import BluetoothServiceInfo
from sqlalchemy.orm import Session

from app.models import Probe, Reading
from app.services import live_cache
from app.services.cook_service import active_cook_probe
from app.services.core import CORE, CORE_POSITION, TIP_KEYS, core_from_readings
from app.database import SessionLocal

CHEFIQ_COMPANY_ID = 0x05CD


class BLEScannerService:
    def __init__(self, ws_manager=None, cook_service=None):
        """
        Initialize BLE scanner service.

        Args:
            ws_manager: WebSocket manager for broadcasting updates
            cook_service: Cook service for target-temperature notifications
        """
        self.parsers: dict[str, ChefIqBluetoothDeviceData] = {}  # one parser per probe MAC
        self.ws_manager = ws_manager
        self.cook_service = cook_service
        self.is_running = False

    def _get_or_create_probe(self, db: Session, mac_address: str, device_name: str) -> Probe:
        """Get existing probe or create new one."""
        probe = db.query(Probe).filter(Probe.mac_address == mac_address).first()

        if not probe:
            probe = Probe(
                mac_address=mac_address,
                model="CQ60",  # Default model
                is_active=True,
                first_seen=datetime.utcnow(),
                last_seen=datetime.utcnow()
            )
            db.add(probe)
            db.commit()
            db.refresh(probe)
            print(f"New probe discovered: {mac_address}")

            # Notify via WebSocket if available
            if self.ws_manager:
                asyncio.create_task(self.ws_manager.broadcast({
                    "type": "probe_discovered",
                    "probe_id": probe.id,
                    "mac_address": mac_address,
                    "name": probe.name,
                    "timestamp": datetime.utcnow().isoformat()
                }))
        else:
            # Update last_seen timestamp
            probe.last_seen = datetime.utcnow()
            db.commit()

        return probe

    def on_advert(self, device, adv):
        """
        Callback for BLE advertisements.

        This is the core logic from chefiq_logger.py, refactored to:
        1. Store readings to the database while the probe is in a running cook
        2. Broadcast updates via WebSocket
        3. Check the active cook
        """
        # Filter for Chef iQ devices only
        if CHEFIQ_COMPANY_ID not in adv.manufacturer_data:
            return

        # Create BluetoothServiceInfo (same as original)
        info = BluetoothServiceInfo(
            name=adv.local_name or device.name or "",
            address=device.address,
            rssi=adv.rssi,
            manufacturer_data=adv.manufacturer_data,
            service_data=adv.service_data,
            service_uuids=adv.service_uuids,
            source="local",
        )

        # Get or create parser for this probe (same as original)
        parser = self.parsers.setdefault(device.address, ChefIqBluetoothDeviceData())
        if not parser.supported(info):  # rejects non-probe devices sharing the company ID
            return

        # Parse the advertisement
        update = parser.update(info)

        # Create database session
        db = SessionLocal()
        try:
            # Get or create probe in database
            probe = self._get_or_create_probe(db, device.address, info.name)

            readings_data = []
            values: dict[str, Optional[float]] = {}
            # One timestamp per packet, so a packet's readings group together
            packet_time = datetime.utcnow()

            for key, value in update.entity_values.items():
                v = value.native_value

                # Convert temperatures from Celsius to Fahrenheit (same as original)
                if "temperature" in key.key and v is not None:
                    v = round(v * 9 / 5 + 32, 1)

                values[key.key] = v
                readings_data.append({"sensor": key.key, "value": v})

                # Print to console (same as original)
                print(f"{time.strftime('%H:%M:%S')} {device.address} {key.key}: {v}")

            # Derived "true core" estimate from the tip sensors (temperature packets only)
            if any(k in values for k in TIP_KEYS):
                core = core_from_readings(values)
                if core is not None:
                    for sensor, v in ((CORE, core.value), (CORE_POSITION, core.position)):
                        values[sensor] = v
                        readings_data.append({"sensor": sensor, "value": v})
                    print(f"{time.strftime('%H:%M:%S')} {device.address} core: {core.value} "
                          f"(pos {core.position}, {core.sensors_in_meat} in meat, {core.method})")

            if not values:
                return

            probe_id = probe.id
            live_cache.update(probe_id, values, packet_time)

            # Readings are only stored while the probe is in a running cook
            recording = active_cook_probe(db, probe_id) is not None
            if recording:
                db.add_all([
                    Reading(probe_id=probe_id, sensor_type=sensor, value=v, timestamp=packet_time)
                    for sensor, v in values.items()
                ])
                db.commit()

            # Live updates go out whether or not anything was stored
            if self.ws_manager:
                asyncio.create_task(self.ws_manager.broadcast({
                    "type": "reading_update",
                    "probe_id": probe_id,
                    "mac_address": device.address,
                    "readings": readings_data,
                    "recording": recording,
                    "timestamp": packet_time.isoformat() + "Z"
                }))

            # Check the probe's cook against its pull temp (plain values: the
            # task runs after this session is closed)
            if recording and self.cook_service:
                snapshot = [
                    SimpleNamespace(id=None, sensor_type=sensor, value=v) for sensor, v in values.items()
                ]
                asyncio.create_task(self.cook_service.on_readings(probe_id, snapshot, packet_time))

        except Exception as e:
            print(f"Error processing advertisement from {device.address}: {e}")
            db.rollback()
        finally:
            db.close()

    async def run(self):
        """
        Run the BLE scanner continuously.

        This is the main event loop from chefiq_logger.py, adapted to run
        as a background task in FastAPI.
        """
        scanner = BleakScanner(self.on_advert)
        await scanner.start()
        self.is_running = True
        print("BLE scanner started. Listening for Chef iQ probes...")

        try:
            while self.is_running:
                await asyncio.sleep(1)
        finally:
            await scanner.stop()
            print("BLE scanner stopped.")

    def stop(self):
        """Stop the BLE scanner."""
        self.is_running = False
