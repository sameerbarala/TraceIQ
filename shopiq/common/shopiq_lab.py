"""Token-guarded, test-only fault controls shared by ShopIQ services. Only predefined knobs; no arbitrary input."""
from __future__ import annotations

from fastapi import Depends, FastAPI
from pydantic import BaseModel, Field

from shopiq_common import FaultState, require_lab_token


class LabIn(BaseModel):
    latency_ms: int | None = Field(default=None, ge=0, le=15000)
    error_rate: float | None = Field(default=None, ge=0, le=1)
    db_sleep_ms: int | None = Field(default=None, ge=0, le=10000)
    db_host_override: str | None = Field(default=None, pattern=r"^[a-z0-9.-]{0,63}$")
    db_bad_password: bool | None = None
    hold_connections: int | None = Field(default=None, ge=0, le=50)


def install_lab(app: FastAPI, faults: FaultState, db=None) -> None:
    @app.get("/internal/lab/state", dependencies=[Depends(require_lab_token)], include_in_schema=False)
    async def lab_state():
        return faults.as_dict()

    @app.post("/internal/lab/apply", dependencies=[Depends(require_lab_token)], include_in_schema=False)
    async def lab_apply(body: LabIn):
        reconnect = False
        if body.latency_ms is not None:
            faults.latency_ms = body.latency_ms
        if body.error_rate is not None:
            faults.error_rate = body.error_rate
        if body.db_sleep_ms is not None:
            faults.db_sleep_ms = body.db_sleep_ms
        if body.db_host_override is not None:
            faults.db_host_override = body.db_host_override or None
            reconnect = True
        if body.db_bad_password is not None:
            faults.db_password_override = "wrong-password-lab" if body.db_bad_password else None
            reconnect = True
        if reconnect and db is not None:
            await db.connect()
        held = None
        if body.hold_connections and db is not None:
            held = await db.hold(body.hold_connections)
            faults.hold_connections = held
        return {"applied": True, "held": held, "state": faults.as_dict()}

    @app.post("/internal/lab/reset", dependencies=[Depends(require_lab_token)], include_in_schema=False)
    async def lab_reset():
        faults.__init__()
        if db is not None:
            await db.connect()
        return {"reset": True, "state": faults.as_dict()}
