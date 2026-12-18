"""Inline and reply keyboard builders for Orbit onboarding flow."""

import calendar
from datetime import date

from telegram import (
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    ReplyKeyboardMarkup,
    ReplyKeyboardRemove,
)

COMMON_CITIES = [
    ("London", "Europe/London"),
    ("Berlin", "Europe/Berlin"),
    ("Paris", "Europe/Paris"),
    ("New York", "America/New_York"),
    ("Mexico City", "America/Mexico_City"),
    ("Los Angeles", "America/Los_Angeles"),
    ("Tehran", "Asia/Tehran"),
    ("Tokyo", "Asia/Tokyo"),
]


def welcome_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [[InlineKeyboardButton("Continue", callback_data="ob:welcome:next")]]
    )


def privacy_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [InlineKeyboardButton("I agree and continue", callback_data="ob:consent:agree")],
            [InlineKeyboardButton("Not now", callback_data="ob:consent:decline")],
            [InlineKeyboardButton("Back", callback_data="ob:back:welcome")],
        ]
    )


def language_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("Yes", callback_data="ob:lang:yes"),
                InlineKeyboardButton("Choose another", callback_data="ob:lang:choose"),
            ],
            [InlineKeyboardButton("Back", callback_data="ob:back:privacy")],
        ]
    )


def language_choices_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("English", callback_data="ob:lang_set:en"),
                InlineKeyboardButton("Deutsch", callback_data="ob:lang_set:de"),
            ],
            [
                InlineKeyboardButton("Español", callback_data="ob:lang_set:es"),
                InlineKeyboardButton("Français", callback_data="ob:lang_set:fr"),
            ],
            [InlineKeyboardButton("Back", callback_data="ob:back:language")],
        ]
    )


def timezone_location_reply_keyboard() -> ReplyKeyboardMarkup:
    """One-time reply keyboard requesting native location."""
    button = KeyboardButton(text="📍 Share my location", request_location=True)
    return ReplyKeyboardMarkup([[button]], one_time_keyboard=True, resize_keyboard=True)


def remove_reply_keyboard() -> ReplyKeyboardRemove:
    return ReplyKeyboardRemove()


def timezone_options_inline_keyboard(can_skip_lang: bool = False) -> InlineKeyboardMarkup:
    back_target = "privacy" if can_skip_lang else "language"
    return InlineKeyboardMarkup(
        [
            [InlineKeyboardButton("Or choose a city", callback_data="ob:tz:choose_city")],
            [InlineKeyboardButton("Back", callback_data=f"ob:back:{back_target}")],
        ]
    )


def city_selection_keyboard() -> InlineKeyboardMarkup:
    rows = []
    for i in range(0, len(COMMON_CITIES), 2):
        row = [
            InlineKeyboardButton(
                COMMON_CITIES[i][0], callback_data=f"ob:tz_set:{COMMON_CITIES[i][1]}"
            )
        ]
        if i + 1 < len(COMMON_CITIES):
            row.append(
                InlineKeyboardButton(
                    COMMON_CITIES[i + 1][0],
                    callback_data=f"ob:tz_set:{COMMON_CITIES[i + 1][1]}",
                )
            )
        rows.append(row)
    rows.append([InlineKeyboardButton("Type your city", callback_data="ob:tz:type_city")])
    rows.append([InlineKeyboardButton("Back", callback_data="ob:back:timezone")])
    return InlineKeyboardMarkup(rows)


def timezone_confirm_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("Yes", callback_data="ob:tz_confirm:yes"),
                InlineKeyboardButton("Choose another", callback_data="ob:tz_confirm:no"),
            ]
        ]
    )


def period_date_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("Today", callback_data="ob:pdate:today"),
                InlineKeyboardButton("Yesterday", callback_data="ob:pdate:yesterday"),
            ],
            [
                InlineKeyboardButton("Pick a date", callback_data="ob:pdate:calendar"),
                InlineKeyboardButton("I do not remember", callback_data="ob:pdate:unknown"),
            ],
            [InlineKeyboardButton("Not tracking right now", callback_data="ob:pdate:not_tracking")],
            [InlineKeyboardButton("Back", callback_data="ob:back:timezone")],
        ]
    )


def calendar_keyboard(year: int, month: int, today: date) -> InlineKeyboardMarkup:
    """Inline calendar for picking past dates."""
    cal = calendar.monthcalendar(year, month)
    month_name = calendar.month_name[month]

    rows = [
        [
            InlineKeyboardButton(f"{month_name} {year}", callback_data="ob:cal:noop"),
        ],
        [
            InlineKeyboardButton(day, callback_data="ob:cal:noop")
            for day in ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
        ],
    ]

    for week in cal:
        week_row = []
        for day in week:
            if day == 0:
                week_row.append(InlineKeyboardButton(" ", callback_data="ob:cal:noop"))
            else:
                d = date(year, month, day)
                if d > today:
                    week_row.append(InlineKeyboardButton("·", callback_data="ob:cal:noop"))
                else:
                    week_row.append(
                        InlineKeyboardButton(
                            str(day), callback_data=f"ob:pdate_pick:{d.isoformat()}"
                        )
                    )
        rows.append(week_row)

    # Navigation buttons
    prev_month = month - 1 if month > 1 else 12
    prev_year = year if month > 1 else year - 1
    next_month = month + 1 if month < 12 else 1
    next_year = year if month < 12 else year + 1

    nav_row = [
        InlineKeyboardButton("<", callback_data=f"ob:cal_nav:{prev_year}:{prev_month}"),
    ]
    # Only allow next month if not in the future
    if date(next_year, next_month, 1) <= today:
        nav_row.append(
            InlineKeyboardButton(">", callback_data=f"ob:cal_nav:{next_year}:{next_month}")
        )
    nav_row.append(InlineKeyboardButton("Back", callback_data="ob:back:period_date"))
    rows.append(nav_row)

    return InlineKeyboardMarkup(rows)


def approx_date_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("About 2 weeks ago", callback_data="ob:approx:14"),
                InlineKeyboardButton("About 3 weeks ago", callback_data="ob:approx:21"),
            ],
            [
                InlineKeyboardButton("About 4 weeks ago", callback_data="ob:approx:28"),
                InlineKeyboardButton("More than a month ago", callback_data="ob:approx:35"),
            ],
            [
                InlineKeyboardButton("Not sure", callback_data="ob:approx:placeholder"),
            ],
            [InlineKeyboardButton("Back", callback_data="ob:back:period_date")],
        ]
    )


def cycle_length_keyboard() -> InlineKeyboardMarkup:
    rows = [
        [
            InlineKeyboardButton("25", callback_data="ob:clen:25"),
            InlineKeyboardButton("26", callback_data="ob:clen:26"),
            InlineKeyboardButton("27", callback_data="ob:clen:27"),
        ],
        [
            InlineKeyboardButton("28", callback_data="ob:clen:28"),
            InlineKeyboardButton("29", callback_data="ob:clen:29"),
            InlineKeyboardButton("30", callback_data="ob:clen:30"),
        ],
        [
            InlineKeyboardButton("31", callback_data="ob:clen:31"),
            InlineKeyboardButton("32", callback_data="ob:clen:32"),
            InlineKeyboardButton("33", callback_data="ob:clen:33"),
        ],
        [
            InlineKeyboardButton("34", callback_data="ob:clen:34"),
            InlineKeyboardButton("35", callback_data="ob:clen:35"),
            InlineKeyboardButton("Not sure", callback_data="ob:clen:28_placeholder"),
        ],
        [InlineKeyboardButton("Back", callback_data="ob:back:period_date")],
    ]
    return InlineKeyboardMarkup(rows)


def reminders_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("Yes", callback_data="ob:rem:yes"),
                InlineKeyboardButton("Not now", callback_data="ob:rem:no"),
            ],
            [InlineKeyboardButton("Back", callback_data="ob:back:cycle_length")],
        ]
    )


def all_set_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("Log period", callback_data="ob:done:log"),
                InlineKeyboardButton("My cycle", callback_data="ob:done:status"),
            ],
            [
                InlineKeyboardButton("Privacy and settings", callback_data="ob:done:settings"),
                InlineKeyboardButton("« Main Menu", callback_data="ob:done:menu"),
            ],
        ]
    )
