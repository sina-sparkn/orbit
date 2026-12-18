"""Offline timezone lookup from geographic coordinates and city names."""

import logging
from zoneinfo import ZoneInfo

logger = logging.getLogger(__name__)

_tf_instance = None


def get_timezone_finder():
    """Lazy initialize TimezoneFinder singleton."""
    global _tf_instance
    if _tf_instance is None:
        try:
            from timezonefinder import TimezoneFinder

            _tf_instance = TimezoneFinder()
        except ImportError:
            logger.warning("timezonefinder is not installed.")
            return None
    return _tf_instance


def lookup_timezone_from_coords(latitude: float, longitude: float) -> str | None:
    """Resolve coordinates to an IANA timezone offline using timezonefinder.

    Privacy rule: Never store, log, or include coordinates in exception messages.
    Coordinates are kept in memory only for the duration of this call, then discarded.
    """
    tf = get_timezone_finder()
    if tf is None:
        return None

    try:
        # Prefer land timezone; nautical ocean coordinates (Etc/GMT offsets) return None
        finder_func = getattr(tf, "timezone_at_land", tf.timezone_at)
        tz_name = finder_func(lat=latitude, lng=longitude)
        if tz_name and not tz_name.startswith("Etc/"):
            # Validate against zoneinfo
            ZoneInfo(tz_name)
            return str(tz_name)
        return None
    except Exception as exc:
        logger.error(
            "Timezone coordinate lookup encountered error: %s",
            type(exc).__name__,
        )
        return None


# Common city alias lookup to IANA names
CITY_TO_IANA: dict[str, str] = {
    "london": "Europe/London",
    "berlin": "Europe/Berlin",
    "paris": "Europe/Paris",
    "madrid": "Europe/Madrid",
    "rome": "Europe/Rome",
    "new york": "America/New_York",
    "nyc": "America/New_York",
    "chicago": "America/Chicago",
    "los angeles": "America/Los_Angeles",
    "la": "America/Los_Angeles",
    "san francisco": "America/Los_Angeles",
    "mexico city": "America/Mexico_City",
    "toronto": "America/Toronto",
    "tehran": "Asia/Tehran",
    "dubai": "Asia/Dubai",
    "tokyo": "Asia/Tokyo",
    "sydney": "Australia/Sydney",
    "auckland": "Pacific/Auckland",
    "utc": "UTC",
}


def resolve_city_to_timezone(input_text: str) -> str | None:
    """Resolve typed city name or direct IANA timezone name."""
    cleaned = input_text.strip()
    lower = cleaned.lower()

    if lower in CITY_TO_IANA:
        return CITY_TO_IANA[lower]

    try:
        ZoneInfo(cleaned)
        return cleaned
    except Exception:
        # Check if replacing spaces with underscores matches (e.g. America/New_York)
        normalized = cleaned.replace(" ", "_")
        try:
            ZoneInfo(normalized)
            return normalized
        except Exception:
            return None
