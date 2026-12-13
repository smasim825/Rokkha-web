"""
The one demo/live switch and the day every screen starts on.

Demo: the simulated monsoon week, anchored on today's date in Bangladesh, so judges and NGOs always
see a week of rising water around the real date. Live: today in Bangladesh, from the real model's
stored predictions.
The switch is the same one moderators already use for the demo world in the rescue panel.
"""

from datetime import date, datetime, timedelta, timezone

from app.core.config import settings
from app.modules.operations import repository as ops_repository

DHAKA = timezone(timedelta(hours=6))
DEMO, LIVE = "demo", "live"


async def demo_on() -> bool:

    return settings.DEMO_WORLD_ENABLED and await ops_repository.demo_enabled()


async def mode() -> str:

    return DEMO if await demo_on() else LIVE


def dhaka_today(now: datetime | None = None) -> date:

    return (now or datetime.now(timezone.utc)).astimezone(DHAKA).date()


def today_for(current_mode: str, now: datetime | None = None) -> date:

    return dhaka_today(now)


# The rescue demo world (people, teams, areas) is generated once, for the day the server started.
DEMO_DAY = dhaka_today()
