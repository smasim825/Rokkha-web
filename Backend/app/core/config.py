import os
import re

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_TRUE = {"true", "1", "yes", "on"}
_FALSE = {"false", "0", "no", "off"}
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def _database_is_local(uri: str) -> bool:

    # mongodb://[user:pass@]host[:port][,host...]/... with every host on this machine. mongodb+srv:// is
    # always a remote cluster (Atlas). Anything unreadable counts as not local.
    match = re.match(r"^mongodb://(?:[^@/]*@)?([^/?]+)", uri or "")
    if not match:
        return False
    hosts = [h.strip() for h in match.group(1).split(",")]
    names = [h[1:h.index("]")] if h.startswith("[") and "]" in h else h.rsplit(":", 1)[0] for h in hosts]
    return bool(names) and all(name in _LOCAL_HOSTS for name in names)


class Settings(BaseSettings):

    PROJECT_NAME: str = "Climate Shield"

    API_V1_PREFIX: str = "/api/v1"

    MONGODB_URI: str

    MONGODB_DATABASE: str = "climate_shield"

    DEBUG: bool = True

    # Open-Meteo free tier: < 5,000 calls per hour and < 10,000 per day
    # (they block IPs that exceed it). The ingestion module stays below
    # these safety limits and pauses a run when the next request would
    # cross them; re-running later resumes where it stopped.
    INGESTION_MAX_CALLS_PER_HOUR: float = 4000
    INGESTION_MAX_CALLS_PER_DAY: float = 8000

    # Web addresses allowed to call this API from a browser (CORS).
    # Defaults cover common frontend dev servers (React/Next.js, Vite).
    # Override in .env as a JSON list, e.g.
    # CORS_ORIGINS=["https://climate-shield.example.org"]
    CORS_ORIGINS: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    # Set to true on a server the public can reach. Requests that change
    # shared data (assets, ingestion runs, predictions, weather, locations)
    # are then refused with 403; reading, the point checks and user
    # accounts keep working. Until admin logins exist, this is what stops a
    # stranger from deleting assets or using up the Open-Meteo call budget.
    #
    # Secure by default (M07.6 F-12): when the setting is missing it is ON, unless this is clearly a developer's
    # machine (every database host is localhost and the RENDER variable that Render sets is absent). A value
    # that cannot be read as true/false also turns it ON. Only an explicit "false" opens writes elsewhere.
    # PUBLIC_READ_ONLY_SOURCE says which rule decided (shown in the admin overview and the startup log).
    PUBLIC_READ_ONLY: bool | None = None
    PUBLIC_READ_ONLY_SOURCE: str = ""

    # River and basin geometry from HydroSHEDS may only be served publicly once the licence question in
    # data/hydro/LICENSE_REVIEW.md is settled. Off by default; attributes and topology are not affected.
    HYDRO_GEOMETRY_PUBLIC: bool = False

    # Groq writes plain-language answers from facts the page already holds (never forecasts or
    # places). Leave the key empty to switch it off; the pages keep their own answers.
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "llama-3.1-8b-instant"

    # Off by default. When on, each new help request is sent (without name, phone or
    # coordinates) to Groq AFTER it has been saved, to write a short summary for
    # moderators. It never decides anything. Turning it on shares emergency text with
    # a third party, so it needs an explicit decision.
    SOS_AI_SUMMARY: bool = True
    # Official data read at runtime from public government pages. Set either to false to switch it off.
    FFWC_PUBLIC_TABLES: bool = True
    DDM_SHELTERS_ENABLED: bool = True

    # The Command centre's simulated people in need and moving demo teams.
    # A real moderator can also switch them off at run time (PUT /ops/demo-world).
    DEMO_WORLD_ENABLED: bool = True
    # Demo teams dispatch themselves to demo people (old behaviour); off: only moderator assignments move them.
    DEMO_TEAMS_SELF_DISPATCH: bool = False
    # Road distances for rescue recommendations (OSRM table API); off in tests.
    OPS_ROAD_ROUTING: bool = True
    OPS_ROUTER_URL: str = "https://router.project-osrm.org"

    @field_validator("PUBLIC_READ_ONLY", mode="before")
    @classmethod
    def _read_only_value(cls, value):

        if value is None or isinstance(value, bool):
            return value
        text = str(value).strip().lower()
        if text in _TRUE:
            return True
        if text in _FALSE:
            return False
        if text == "":
            return None
        return None  # unreadable: _keep_invalid_marker already recorded it, and _resolve_read_only fails closed

    @model_validator(mode="before")
    @classmethod
    def _keep_invalid_marker(cls, data):

        # Let the "invalid" marker through the bool | None type check; it is resolved in _resolve_read_only.
        if isinstance(data, dict):
            for key in list(data):
                if key.upper() == "PUBLIC_READ_ONLY":
                    raw = data[key]
                    text = str(raw).strip().lower() if raw is not None and not isinstance(raw, bool) else None
                    if text is not None and text not in _TRUE | _FALSE | {""}:
                        data[key] = None
                        data["PUBLIC_READ_ONLY_SOURCE"] = "invalid value: read-only"
        return data

    @model_validator(mode="after")
    def _resolve_read_only(self):

        if self.PUBLIC_READ_ONLY_SOURCE.startswith("invalid"):
            self.PUBLIC_READ_ONLY = True
        elif self.PUBLIC_READ_ONLY is not None:
            self.PUBLIC_READ_ONLY_SOURCE = "set explicitly"
        elif _database_is_local(self.MONGODB_URI) and not os.environ.get("RENDER"):
            self.PUBLIC_READ_ONLY = False
            self.PUBLIC_READ_ONLY_SOURCE = "not set; local database: writes open"
        else:
            self.PUBLIC_READ_ONLY = True
            self.PUBLIC_READ_ONLY_SOURCE = "not set; not a local server: read-only"
        return self

    model_config = SettingsConfigDict(
        env_file=".env",
        extra="ignore",
        # A missing or invalid setting must never print the other values (API keys) in the error message.
        hide_input_in_errors=True,
    )


settings = Settings()
