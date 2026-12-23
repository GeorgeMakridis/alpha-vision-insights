"""US equity session dates, independent of the container's local time zone."""
from datetime import datetime, timezone, timedelta
from functools import lru_cache

import exchange_calendars as xc


@lru_cache(maxsize=4)
def _closes(year):
    return xc.get_calendar("XNYS", start=f"{year-1}-12-01",
                           end=f"{year+1}-01-31").schedule["close"]


def latest_close(now=None):
    """Allow 15 minutes after the exchange close for daily bars to settle."""
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(minutes=15)
    closes = _closes(cutoff.year)
    return closes.index[closes <= cutoff][-1].date()


def previous_session(session):
    sessions = _closes(session.year).index
    if session.isoformat() not in sessions:
        return None
    return sessions[sessions.get_loc(session.isoformat()) - 1].date()


def sessions_after(last, target):
    if last >= target:
        return []
    calendar = xc.get_calendar("XNYS", start=(last - timedelta(days=7)).isoformat(),
                               end=(target + timedelta(days=7)).isoformat())
    return [day.date().isoformat() for day in calendar.sessions
            if last < day.date() <= target]
