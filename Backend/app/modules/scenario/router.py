from datetime import date

from fastapi import APIRouter

from app.modules.scenario import service

router = APIRouter(prefix="/scenario", tags=["Scenario"])


@router.get("")
async def get_window():

    """The demo/live mode, the scenario's today, and every day of the week with levels and counts."""

    return await service.window()


@router.get("/day")
async def get_day(day: date):

    """One day: levels, counts, alerts and (demo) satellite, rain and facility estimates."""

    return await service.day_view(day)


@router.get("/rivers")
async def get_rivers():

    """Daily river flow for the followed river sites (demo only; empty in live mode)."""

    return await service.rivers()


@router.get("/shelters")
async def get_shelters():

    """Simulated shelters near every demo area, each marked `demo` (demo only; empty in live mode)."""

    return await service.shelters()
