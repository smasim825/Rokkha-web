from pydantic_settings import BaseSettings, SettingsConfigDict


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
    PUBLIC_READ_ONLY: bool = False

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
    SOS_AI_SUMMARY: bool = False

    # The Command centre's simulated people in need and moving demo teams.
    # A real moderator can also switch them off at run time (PUT /ops/demo-world).
    DEMO_WORLD_ENABLED: bool = True
    # Demo teams dispatch themselves to demo people (old behaviour); off: only moderator assignments move them.
    DEMO_TEAMS_SELF_DISPATCH: bool = False
    # Road distances for rescue recommendations (OSRM table API); off in tests.
    OPS_ROAD_ROUTING: bool = True
    OPS_ROUTER_URL: str = "https://router.project-osrm.org"

    model_config = SettingsConfigDict(
        env_file=".env",
        extra="ignore",
        # A missing or invalid setting must never print the other values (API keys) in the error message.
        hide_input_in_errors=True,
    )


settings = Settings()
