"""Inline and reply keyboard builders for OrbitCycleBot.

Designed for frictionless UX: minimal typing, clear button states,
visual checkmarks, back navigation, and responsive calendars.
"""

from __future__ import annotations

import calendar
from datetime import date, timedelta
from typing import Any

from telegram import InlineKeyboardButton, InlineKeyboardMarkup

from bot.i18n.strings import get_str

COMMON_TIMEZONES = [
    "UTC",
    "Europe/London",
    "Europe/Berlin",
    "Europe/Paris",
    "America/New_York",
    "America/Chicago",
    "America/Los_Angeles",
    "Asia/Tehran",
    "Asia/Dubai",
    "Asia/Tokyo",
]


def main_menu_keyboard(lang: str = "en") -> InlineKeyboardMarkup:
    """Main dashboard keyboard."""
    buttons = [
        [
            InlineKeyboardButton(get_str("btn_log_period", lang=lang), callback_data="menu_period"),
            InlineKeyboardButton(
                get_str("btn_daily_log", lang=lang), callback_data="menu_daily_log"
            ),
        ],
        [
            InlineKeyboardButton(get_str("btn_my_cycle", lang=lang), callback_data="menu_status"),
            InlineKeyboardButton(get_str("btn_stats", lang=lang), callback_data="menu_stats"),
        ],
        [
            InlineKeyboardButton(get_str("btn_history", lang=lang), callback_data="menu_history"),
            InlineKeyboardButton(get_str("btn_settings", lang=lang), callback_data="menu_settings"),
        ],
        [
            InlineKeyboardButton(get_str("btn_help", lang=lang), callback_data="menu_help"),
        ],
    ]
    return InlineKeyboardMarkup(buttons)


def back_to_menu_keyboard(lang: str = "en") -> InlineKeyboardMarkup:
    """Single button returning to main menu."""
    return InlineKeyboardMarkup(
        [[InlineKeyboardButton(get_str("btn_back_to_menu", lang=lang), callback_data="menu_home")]]
    )


def consent_keyboard() -> InlineKeyboardMarkup:
    """Consent decision keyboard."""
    buttons = [
        [
            InlineKeyboardButton("✅ I Agree & Consent", callback_data="consent_agree"),
            InlineKeyboardButton("❌ Decline", callback_data="consent_decline"),
        ]
    ]
    return InlineKeyboardMarkup(buttons)


def timezone_keyboard() -> InlineKeyboardMarkup:
    """Common timezones grid."""
    rows = []
    for i in range(0, len(COMMON_TIMEZONES), 2):
        row = [InlineKeyboardButton(COMMON_TIMEZONES[i], callback_data=f"tz_{COMMON_TIMEZONES[i]}")]
        if i + 1 < len(COMMON_TIMEZONES):
            row.append(
                InlineKeyboardButton(
                    COMMON_TIMEZONES[i + 1], callback_data=f"tz_{COMMON_TIMEZONES[i + 1]}"
                )
            )
        rows.append(row)
    rows.append([InlineKeyboardButton("✍️ Type other timezone", callback_data="tz_custom")])
    rows.append([InlineKeyboardButton("« Back to Settings", callback_data="menu_settings")])
    return InlineKeyboardMarkup(rows)


def calendar_keyboard(
    year: int, month: int, today: date, prefix: str = "cal"
) -> InlineKeyboardMarkup:
    """Interactive monthly calendar grid for choosing dates."""
    cal = calendar.monthcalendar(year, month)
    month_name = calendar.month_name[month]

    rows: list[list[InlineKeyboardButton]] = [
        [
            InlineKeyboardButton(f"{month_name} {year}", callback_data=f"{prefix}_noop"),
        ],
        [
            InlineKeyboardButton(day, callback_data=f"{prefix}_noop")
            for day in ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
        ],
    ]

    for week in cal:
        week_row = []
        for day in week:
            if day == 0:
                week_row.append(InlineKeyboardButton(" ", callback_data=f"{prefix}_noop"))
            else:
                d = date(year, month, day)
                if d > today:
                    week_row.append(InlineKeyboardButton("·", callback_data=f"{prefix}_noop"))
                else:
                    week_row.append(
                        InlineKeyboardButton(
                            str(day), callback_data=f"{prefix}_pick_{d.isoformat()}"
                        )
                    )
        rows.append(week_row)

    # Navigation buttons
    prev_month = month - 1 if month > 1 else 12
    prev_year = year if month > 1 else year - 1
    next_month = month + 1 if month < 12 else 1
    next_year = year if month < 12 else year + 1

    nav_row = [
        InlineKeyboardButton("<", callback_data=f"{prefix}_nav_{prev_year}_{prev_month}"),
    ]
    if date(next_year, next_month, 1) <= today:
        nav_row.append(
            InlineKeyboardButton(">", callback_data=f"{prefix}_nav_{next_year}_{next_month}")
        )
    nav_row.append(InlineKeyboardButton("« Cancel", callback_data=f"{prefix}_cancel"))
    rows.append(nav_row)

    return InlineKeyboardMarkup(rows)


def quick_date_keyboard(prefix: str, today: date, lang: str = "en") -> InlineKeyboardMarkup:
    """Quick date selector (Today, Yesterday, 2 days ago, pick custom)."""
    yesterday = today - timedelta(days=1)
    two_days_ago = today - timedelta(days=2)

    buttons = [
        [
            InlineKeyboardButton(
                get_str("btn_today", lang=lang), callback_data=f"{prefix}_{today.isoformat()}"
            ),
            InlineKeyboardButton(
                get_str("btn_yesterday", lang=lang),
                callback_data=f"{prefix}_{yesterday.isoformat()}",
            ),
        ],
        [
            InlineKeyboardButton(
                "2 days ago", callback_data=f"{prefix}_{two_days_ago.isoformat()}"
            ),
            InlineKeyboardButton(
                get_str("btn_pick_date", lang=lang), callback_data=f"{prefix}_custom"
            ),
        ],
        [InlineKeyboardButton(get_str("btn_back_to_menu", lang=lang), callback_data="menu_home")],
    ]
    return InlineKeyboardMarkup(buttons)


def recent_dates_keyboard(prefix: str, today: date, days_back: int = 7) -> InlineKeyboardMarkup:
    """Inline keyboard with recent dates."""
    buttons = []
    for i in range(days_back):
        d = today - timedelta(days=i)
        buttons.append(
            [
                InlineKeyboardButton(
                    d.strftime("%a, %b %d"), callback_data=f"{prefix}_{d.isoformat()}"
                )
            ]
        )
    return InlineKeyboardMarkup(buttons)


def period_menu_keyboard(has_ongoing: bool = False, lang: str = "en") -> InlineKeyboardMarkup:
    """Period options hub."""
    buttons = [
        [
            InlineKeyboardButton("🩸 Log Period Start", callback_data="pstart_menu"),
            InlineKeyboardButton(
                "🛑 Log Period End" + (" (Ongoing)" if has_ongoing else ""),
                callback_data="pend_menu",
            ),
        ],
        [
            InlineKeyboardButton("✏️ Manage Past Periods", callback_data="period_manage"),
        ],
        [InlineKeyboardButton(get_str("btn_back_to_menu", lang=lang), callback_data="menu_home")],
    ]
    return InlineKeyboardMarkup(buttons)


def confirmation_keyboard(action_prefix: str) -> InlineKeyboardMarkup:
    """Generic confirmation keyboard."""
    buttons = [
        [
            InlineKeyboardButton("⚠️ Yes, Confirm", callback_data=f"{action_prefix}_yes"),
            InlineKeyboardButton("Cancel", callback_data=f"{action_prefix}_no"),
        ]
    ]
    return InlineKeyboardMarkup(buttons)


def status_action_keyboard(lang: str = "en") -> InlineKeyboardMarkup:
    """Action buttons for /status view."""
    buttons = [
        [
            InlineKeyboardButton(get_str("btn_log_period", lang=lang), callback_data="menu_period"),
            InlineKeyboardButton(
                get_str("btn_daily_log", lang=lang), callback_data="menu_daily_log"
            ),
        ],
        [
            InlineKeyboardButton(get_str("btn_stats", lang=lang), callback_data="menu_stats"),
            InlineKeyboardButton(get_str("btn_back_to_menu", lang=lang), callback_data="menu_home"),
        ],
    ]
    return InlineKeyboardMarkup(buttons)


def stats_action_keyboard(lang: str = "en") -> InlineKeyboardMarkup:
    """Action buttons for /stats view."""
    buttons = [
        [
            InlineKeyboardButton(get_str("btn_history", lang=lang), callback_data="menu_history"),
            InlineKeyboardButton(get_str("btn_my_cycle", lang=lang), callback_data="menu_status"),
        ],
        [InlineKeyboardButton(get_str("btn_back_to_menu", lang=lang), callback_data="menu_home")],
    ]
    return InlineKeyboardMarkup(buttons)


def history_action_keyboard(lang: str = "en") -> InlineKeyboardMarkup:
    """Action buttons for /history view."""
    buttons = [
        [
            InlineKeyboardButton("✏️ Manage Entries", callback_data="period_manage"),
            InlineKeyboardButton(get_str("btn_stats", lang=lang), callback_data="menu_stats"),
        ],
        [InlineKeyboardButton(get_str("btn_back_to_menu", lang=lang), callback_data="menu_home")],
    ]
    return InlineKeyboardMarkup(buttons)


def daily_log_menu_keyboard(
    entry: Any = None, log_date: date | None = None, lang: str = "en"
) -> InlineKeyboardMarkup:
    """Daily log hub showing current values directly on buttons."""
    d_str = log_date.isoformat() if log_date else "today"

    flow_label = entry.flow.title() if (entry and entry.flow) else "Not set"
    symptoms_count = len(entry.symptoms) if (entry and entry.symptoms) else 0
    symptoms_label = f"{symptoms_count} logged" if symptoms_count > 0 else "None"
    mood_label = entry.mood.title() if (entry and entry.mood) else "Not set"
    note_label = "Edit Note" if (entry and entry.note) else "Add Note"

    buttons = [
        [
            InlineKeyboardButton(f"🩸 Flow: {flow_label}", callback_data=f"logmenu_flow_{d_str}"),
            InlineKeyboardButton(
                f"🩹 Symptoms: {symptoms_label}", callback_data=f"logmenu_symptoms_{d_str}"
            ),
        ],
        [
            InlineKeyboardButton(f"🧠 Mood: {mood_label}", callback_data=f"logmenu_mood_{d_str}"),
            InlineKeyboardButton(f"✍️ Note: {note_label}", callback_data=f"logmenu_note_{d_str}"),
        ],
        [
            InlineKeyboardButton("📅 Change Date", callback_data="logmenu_pick_date"),
            InlineKeyboardButton("👁 View Summary", callback_data=f"logmenu_view_{d_str}"),
        ],
        [InlineKeyboardButton(get_str("btn_back_to_menu", lang=lang), callback_data="menu_home")],
    ]
    return InlineKeyboardMarkup(buttons)


def flow_keyboard(current_flow: str | None = None, d_str: str = "today") -> InlineKeyboardMarkup:
    """Bleeding flow selection with active checkmark."""
    flows = [
        ("none", "None"),
        ("spotting", "Spotting"),
        ("light", "Light"),
        ("medium", "Medium"),
        ("heavy", "Heavy"),
    ]
    rows = []
    r1 = []
    for val, name in flows[:2]:
        mark = "✓ " if current_flow == val else ""
        r1.append(InlineKeyboardButton(f"{mark}{name}", callback_data=f"logflow_{d_str}_{val}"))
    rows.append(r1)

    r2 = []
    for val, name in flows[2:]:
        mark = "✓ " if current_flow == val else ""
        r2.append(InlineKeyboardButton(f"{mark}{name}", callback_data=f"logflow_{d_str}_{val}"))
    rows.append(r2)

    rows.append(
        [InlineKeyboardButton("« Back to Daily Log", callback_data=f"logmenu_return_{d_str}")]
    )
    return InlineKeyboardMarkup(rows)


def symptom_keyboard(
    current_symptoms: list[str] | None = None,
    symptoms_list: list[str] | None = None,
    d_str: str = "today",
) -> InlineKeyboardMarkup:
    """Symptom multi-toggle with active checkmarks."""
    from bot.services.daily_log import COMMON_SYMPTOMS

    symptoms = symptoms_list or COMMON_SYMPTOMS
    cur = set(current_symptoms or [])

    buttons = []
    for i in range(0, len(symptoms), 2):
        row = []
        sym1 = symptoms[i]
        mark1 = "✓ " if sym1 in cur else ""
        row.append(
            InlineKeyboardButton(
                f"{mark1}{sym1.title()}", callback_data=f"logsymptom_{d_str}_{sym1}"
            )
        )
        if i + 1 < len(symptoms):
            sym2 = symptoms[i + 1]
            mark2 = "✓ " if sym2 in cur else ""
            row.append(
                InlineKeyboardButton(
                    f"{mark2}{sym2.title()}", callback_data=f"logsymptom_{d_str}_{sym2}"
                )
            )
        buttons.append(row)

    buttons.append(
        [
            InlineKeyboardButton("✅ Done", callback_data=f"logmenu_return_{d_str}"),
            InlineKeyboardButton("« Back", callback_data=f"logmenu_return_{d_str}"),
        ]
    )
    return InlineKeyboardMarkup(buttons)


def mood_keyboard(current_mood: str | None = None, d_str: str = "today") -> InlineKeyboardMarkup:
    """Mood selector with active checkmark."""
    from bot.services.daily_log import COMMON_MOODS

    buttons = []
    for i in range(0, len(COMMON_MOODS), 2):
        row = []
        m1 = COMMON_MOODS[i]
        mark1 = "✓ " if current_mood == m1 else ""
        row.append(
            InlineKeyboardButton(f"{mark1}{m1.title()}", callback_data=f"logmood_{d_str}_{m1}")
        )
        if i + 1 < len(COMMON_MOODS):
            m2 = COMMON_MOODS[i + 1]
            mark2 = "✓ " if current_mood == m2 else ""
            row.append(
                InlineKeyboardButton(f"{mark2}{m2.title()}", callback_data=f"logmood_{d_str}_{m2}")
            )
        buttons.append(row)

    buttons.append(
        [InlineKeyboardButton("« Back to Daily Log", callback_data=f"logmenu_return_{d_str}")]
    )
    return InlineKeyboardMarkup(buttons)


def settings_keyboard(user: Any) -> InlineKeyboardMarkup:
    """Settings and preferences keyboard with direct statuses."""
    remind_icon = "🔔 On" if user.reminders_on else "🔕 Off"
    fertile_icon = "🌸 On" if user.fertile_msgs_on else "⚪ Off"
    teen_icon = "👧 Teen" if user.is_teen else "👩 Adult"
    preg_icon = "🤰 Active" if user.is_pregnant else "⚪ Inactive"
    pred_icon = "⏸ Paused" if user.predictions_paused else "▶️ Active"
    lang_label = user.lang.upper() if user.lang else "EN"

    remind_time_str = (
        user.remind_time.strftime("%H:%M")
        if hasattr(user.remind_time, "strftime")
        else str(user.remind_time)[:5]
    )

    buttons = [
        [
            InlineKeyboardButton(f"🌍 Timezone: {user.tz}", callback_data="set_tz"),
            InlineKeyboardButton(f"🌐 Language: {lang_label}", callback_data="set_lang"),
        ],
        [
            InlineKeyboardButton(f"Reminders: {remind_icon}", callback_data="toggle_reminders"),
            InlineKeyboardButton(f"⏰ Time: {remind_time_str}", callback_data="set_remind_time"),
        ],
        [
            InlineKeyboardButton(
                f"📅 Notice: {user.remind_days_before}d before", callback_data="set_remind_days"
            ),
            InlineKeyboardButton(f"Fertile Alerts: {fertile_icon}", callback_data="toggle_fertile"),
        ],
        [
            InlineKeyboardButton(f"Mode: {teen_icon}", callback_data="toggle_teen"),
            InlineKeyboardButton(f"Pregnancy: {preg_icon}", callback_data="toggle_pregnancy"),
        ],
        [
            InlineKeyboardButton(f"Predictions: {pred_icon}", callback_data="toggle_pause_pred"),
        ],
        [
            InlineKeyboardButton("🔒 Privacy & Rights", callback_data="menu_privacy"),
            InlineKeyboardButton(
                get_str("btn_back_to_menu", lang=user.lang), callback_data="menu_home"
            ),
        ],
    ]
    return InlineKeyboardMarkup(buttons)


def language_selection_keyboard() -> InlineKeyboardMarkup:
    """Language selection keyboard."""
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("English", callback_data="lang_en"),
                InlineKeyboardButton("Deutsch", callback_data="lang_de"),
            ],
            [
                InlineKeyboardButton("Español", callback_data="lang_es"),
                InlineKeyboardButton("Français", callback_data="lang_fr"),
            ],
            [InlineKeyboardButton("« Back to Settings", callback_data="menu_settings")],
        ]
    )


def reminder_time_keyboard() -> InlineKeyboardMarkup:
    """Common reminder times (local time)."""
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("08:00 (Morning)", callback_data="remtime_08:00"),
                InlineKeyboardButton("09:00 (Default)", callback_data="remtime_09:00"),
            ],
            [
                InlineKeyboardButton("10:00 (Late morning)", callback_data="remtime_10:00"),
                InlineKeyboardButton("20:00 (Evening)", callback_data="remtime_20:00"),
            ],
            [InlineKeyboardButton("« Back to Settings", callback_data="menu_settings")],
        ]
    )


def reminder_days_keyboard() -> InlineKeyboardMarkup:
    """Notice days ahead of expected period."""
    return InlineKeyboardMarkup(
        [
            [
                InlineKeyboardButton("1 day before", callback_data="remdays_1"),
                InlineKeyboardButton("2 days before", callback_data="remdays_2"),
                InlineKeyboardButton("3 days before", callback_data="remdays_3"),
            ],
            [InlineKeyboardButton("« Back to Settings", callback_data="menu_settings")],
        ]
    )
