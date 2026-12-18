"""Localized strings and message catalogs for OrbitCycleBot.

No user-facing text is hardcoded in handlers.
Tone: calm, supportive, non-judgmental, privacy-respecting.
"""

from typing import Any

DISCLAIMER_SHORT = "⚠️ *Estimate only, not medical advice or contraception.*"

MESSAGES: dict[str, dict[str, str]] = {
    "en": {
        # Main Dashboard & Menu
        "main_menu_title": (
            "🌸 *Orbit Dashboard*\n\n"
            "• Today: *{today}*\n"
            "• Cycle day: *{cycle_day}*\n"
            "• Next period estimate: *{next_period}*\n\n"
            "What would you like to do?"
        ),
        "main_menu_not_tracking": (
            "🌸 *Orbit Dashboard*\n\n"
            "• Today: *{today}*\n"
            "• Cycle tracking: *Paused / Not started*\n\n"
            "Tap below to log a period or adjust your settings:"
        ),
        "help_title": (
            "💡 *How Orbit Works*\n\n"
            "Orbit helps you track your menstrual cycle and symptoms with complete privacy and scientific honesty.\n\n"
            "🔮 *Predictions*\n"
            "• Cycles naturally vary. Orbit shows ranges, never exact days.\n"
            "• Ovulation is counted backwards from the expected next period, because the luteal phase is more stable.\n"
            "• Cold start: with fewer than 3 logged cycles, estimates have low confidence and improve over time.\n\n"
            "🔒 *Privacy Guarantee*\n"
            "• All health entries (dates, flow, symptoms, notes) are encrypted at rest.\n"
            "• No third-party trackers, analytics, or ads. Your data is yours.\n"
            "• Hard delete anytime with /delete_my_data or export with /export.\n\n"
            "⚠️ *Clinical Disclaimer*\n"
            "Orbit is an estimator for personal rhythm awareness. It is not medical advice, diagnosis, or contraception."
        ),
        # Onboarding flow
        "onboarding_welcome": (
            "Hi, I'm Orbit.\n"
            "I help you track your cycle and understand your rhythm in complete privacy.\n"
            "Setup takes about a minute."
        ),
        "onboarding_privacy": (
            "Privacy comes first.\n\n"
            "I only save dates and optional notes. No name, phone number, or stored location. "
            "If you share your location to set your timezone, it is used once and never saved.\n\n"
            "Normal Telegram bot chats are not end-to-end encrypted. "
            "You can delete all your data anytime with /delete_my_data.\n\n"
            "Predictions are estimates, not medical advice or contraception."
        ),
        "onboarding_consent_declined": "No problem. Nothing is saved. Tap Start anytime.",
        "onboarding_resume": "Welcome back, let's continue.",
        "onboarding_language": "Use English?",
        "onboarding_timezone_location": (
            "I only use your location once to find your timezone. I do not save it.\n\n"
            "Tap below to share, or choose a city."
        ),
        "onboarding_timezone_confirm": "Looks like {zone}. Is that right?",
        "onboarding_timezone_ocean": (
            "I could not find a timezone for that location. Please choose a city below."
        ),
        "onboarding_timezone_select_city": "Choose your city or type it below:",
        "onboarding_timezone_type_prompt": (
            "Type your city name (for example, Berlin or Mexico City):"
        ),
        "onboarding_timezone_invalid_city": (
            "I could not find that city. Try something like Berlin or Mexico City."
        ),
        "onboarding_location_deleted": (
            "I removed your location message. You can also delete it from your chat history."
        ),
        "onboarding_period_prompt": "When did your last period start?",
        "onboarding_approx_prompt": "About when was it?",
        "onboarding_future_date_error": (
            "Period start date cannot be in the future. Please pick today or an earlier date."
        ),
        "onboarding_cycle_length_prompt": (
            "How long is your usual cycle?\nThis is the days from one period start to the next."
        ),
        "onboarding_reminders_prompt": (
            "Would you like gentle reminders before your period is expected?\n"
            "I can remind you at 09:00, 2 days before."
        ),
        "onboarding_all_set": (
            "All set.\n\n"
            "Your next period is expected {range}.\n"
            "{confidence_text}\n\n"
            "⚠️ Estimate only, not medical advice or contraception."
        ),
        "onboarding_not_tracking": (
            "No problem. You can start tracking your period anytime with /period_start."
        ),
        # Period logging
        "period_menu_prompt": "🩸 *Period Management*\n\nRecord a period start, log when bleeding ends, or review past entries:",
        "period_start_prompt": "When did your period start?",
        "period_end_prompt": "When did your period end?",
        "period_end_prompt_ongoing": "Your current period started on *{start_date}* ({days_ago} days ago).\nWhen did bleeding end?",
        "period_saved": "✅ Period start recorded for *{date}*.",
        "period_end_saved": "✅ Period end recorded for *{date}*.",
        "gap_prompt": "ℹ️ You recorded a start {gap} days after the previous entry. Bleeding gaps under 3 days are typically part of the same period.",
        "period_select_to_edit": "Select an entry to set its end date or delete:",
        # Status, History, Stats
        "status_header": "🔮 *Cycle Status & Forecast*\n\n",
        "status_current_cycle": "• *Day {day}* of cycle (started {last_start})\n\n",
        "status_next_period": (
            "• *Next period:* {range}\n"
            "• *Variability:* ±{spread} days\n"
            "• *Confidence:* {confidence}\n\n"
        ),
        "status_ovulation": "• *Estimated ovulation:* {range}\n",
        "status_fertile": "• *Fertile window:* {range}\n",
        "status_late": (
            "⚠️ Your period was expected around *{end}* ({days} days late).\n"
            "Cycles naturally vary from month to month. If you're experiencing unusual pain or prolonged delay, consider consulting a healthcare professional.\n\n"
        ),
        "status_pregnant": (
            "🤰 *Pregnancy Mode Active*\n\n"
            "Cycle predictions and period reminders are currently paused.\n"
            "You can turn off pregnancy mode anytime in /settings."
        ),
        "status_paused": (
            "⏸ *Predictions Paused*\n\n"
            "Predictions are currently paused. You can resume them anytime with /resume_predictions or in /settings."
        ),
        "history_header": "📜 *Cycle History*\n\n",
        "history_empty": "No completed cycles recorded yet. Log your periods to see past cycle lengths.",
        "stats_header": "📊 *Cycle Statistics*\n\n",
        "sparkline_label": "Cycle trend: `{sparkline}`\n\n",
        "stats_details": (
            "• *Typical length:* {typical} days\n"
            "• *Average:* {mean:.1f} days | *Median:* {median:.1f} days\n"
            "• *Cycles analyzed:* {count} (variability ±{spread:.1f} days)\n"
        ),
        "stats_regular": "• *Pattern:* Regular (typical variation)\n",
        "stats_irregular": "• *Pattern:* Noticeable variation ({note})\n",
        # Daily logging
        "daily_log_menu": "📝 *Daily Log — {date}*\n\nLog bleeding flow, physical symptoms, mood, or personal notes:",
        "log_flow_prompt": "Select bleeding flow intensity for today:",
        "log_symptoms_prompt": "Select symptoms (tap to toggle):",
        "log_mood_prompt": "Select your mood for today:",
        "log_note_prompt": (
            "✍️ *Daily Note — {date}*\n\n"
            "Type and send your note in a message below (e.g. 'mild cramps in morning, energy picked up after lunch'):"
        ),
        "log_note_saved": "✅ Note saved for *{date}*.",
        # Reminders
        "reminder_upcoming": (
            "Cycle reminder:\nYour next period is estimated to begin between {start} and {end}."
        ),
        "reminder_late": (
            "Cycle reminder:\nYour period was expected around {end} and has not been logged yet."
        ),
        "reminder_fertile": (
            "Cycle reminder:\n"
            "Your estimated fertile window begins around {start} to {end}.\n"
            "⚠️ Estimates only, not medical advice or contraception."
        ),
        # Buttons
        "btn_continue": "Continue",
        "btn_agree_continue": "I agree and continue",
        "btn_not_now": "Not now",
        "btn_back": "Back",
        "btn_back_to_menu": "« Main Menu",
        "btn_back_to_log": "« Back to Daily Log",
        "btn_back_to_periods": "« Back to Periods",
        "btn_yes": "Yes",
        "btn_choose_another": "Choose another",
        "btn_share_location": "📍 Share my location",
        "btn_or_choose_city": "Or choose a city",
        "btn_type_city": "Type your city",
        "btn_today": "Today",
        "btn_yesterday": "Yesterday",
        "btn_pick_date": "📅 Pick a date",
        "btn_dont_remember": "I do not remember",
        "btn_not_tracking": "Not tracking right now",
        "btn_2_weeks_ago": "About 2 weeks ago",
        "btn_3_weeks_ago": "About 3 weeks ago",
        "btn_4_weeks_ago": "About 4 weeks ago",
        "btn_more_than_month_ago": "More than a month ago",
        "btn_not_sure": "Not sure",
        "btn_log_period": "🩸 Log Period",
        "btn_daily_log": "📝 Daily Log",
        "btn_my_cycle": "🔮 Cycle Status",
        "btn_stats": "📊 Statistics",
        "btn_history": "📜 History",
        "btn_settings": "⚙️ Settings",
        "btn_help": "💡 Help & Info",
        "btn_done": "✅ Done",
        "btn_privacy_settings": "Privacy and settings",
        # Settings & Privacy
        "select_timezone": "Select your timezone from common cities below, or type your city:",
        "select_language": "Choose your preferred language:",
        "select_remind_time": "Choose your preferred reminder time (local time):",
        "select_remind_days": "How many days before your period should we remind you?",
        "settings_menu": "⚙️ *Settings & Preferences*\n\nCustomize your notification schedule, privacy mode, and cycle options:",
        "privacy_policy": (
            "🔒 *Privacy Policy & Data Transparency*\n\n"
            "• *Consent Version:* {version}\n"
            "• *What we collect:* Period start/end dates, optional symptom/flow/mood logs, timezone, and reminder preferences.\n"
            "• *Location:* Optional one-time location use to detect timezone; coordinates are never saved or logged.\n"
            "• *Encryption:* All sensitive health entries are encrypted at rest with Fernet symmetric keys.\n"
            "• *Retention:* Data is retained until you choose to delete it.\n"
            "• *Third Parties:* No ads, no third-party trackers, no analytics sharing.\n"
            "• *Telegram Notice:* Telegram servers handle message transport. Bot chats are not end-to-end encrypted.\n"
            "• *Your Rights:* Run /export to download your data or /delete_my_data to permanently wipe everything."
        ),
        "delete_confirm_prompt": (
            "Are you sure you want to delete all your data?\n\n"
            "This will permanently and irreversibly delete your account, all period logs, "
            "symptom records, and reminders.\n"
            "Zero residual data will remain."
        ),
        "delete_confirmed": "All your data has been permanently deleted. Goodbye.",
        "delete_cancelled": "Deletion cancelled.",
        "export_caption": "Here is your complete decrypted health export in JSON format.",
        "paused_msg": "Reminders have been paused. Send /settings to resume.",
        "predictions_paused_msg": "Predictions have been paused. Use /resume_predictions to resume.",
        "predictions_resumed_msg": "Predictions have been resumed.",
        "welcome_consent": (
            "Welcome to *Orbit*.\n\n"
            "Orbit helps you track your cycle and understand your rhythm in complete privacy.\n"
            "Before we begin, please review our privacy notice."
        ),
        "consent_declined_msg": "Consent was declined. No health data is stored. Tap /start anytime to begin.",
        "consent_accepted_msg": "Thank you. Consent recorded.",
        "invalid_timezone": "Invalid timezone. Please select from the list.",
        "timezone_saved": "Timezone updated to *{tz}*.",
        "error_generic": "An error occurred while processing your request. Please try again later.",
        "forbidden_error": "Bot was blocked by user.",
    },
}

OTHER_LANGUAGES: dict[str, dict[str, str]] = {
    "de": {
        "main_menu_title": (
            "🌸 *Orbit Übersicht*\n\n"
            "• Heute: *{today}*\n"
            "• Zyklustag: *{cycle_day}*\n"
            "• Nächste Periode: *{next_period}*\n\n"
            "Was möchtest du tun?"
        ),
        "main_menu_not_tracking": (
            "🌸 *Orbit Übersicht*\n\n"
            "• Heute: *{today}*\n"
            "• Tracking: *Pausiert / Noch nicht gestartet*\n\n"
            "Tippe unten, um eine Periode einzutragen:"
        ),
        "onboarding_welcome": "Hallo, ich bin Orbit.\nIch helfe dir, deinen Zyklus privat und verlässlich zu begleiten.",
        "status_header": "🔮 *Zyklusstatus & Prognose*\n\n",
        "btn_log_period": "🩸 Periode eintragen",
        "btn_daily_log": "📝 Tagestagebuch",
        "btn_my_cycle": "🔮 Mein Zyklus",
        "btn_stats": "📊 Statistiken",
        "btn_history": "📜 Verlauf",
        "btn_settings": "⚙️ Einstellungen",
        "btn_help": "💡 Hilfe",
        "btn_back_to_menu": "« Hauptmenü",
        "btn_continue": "Weiter",
        "btn_today": "Heute",
        "btn_yesterday": "Gestern",
    },
    "es": {
        "main_menu_title": (
            "🌸 *Panel de Orbit*\n\n"
            "• Hoy: *{today}*\n"
            "• Día del ciclo: *{cycle_day}*\n"
            "• Próxima regla estimada: *{next_period}*\n\n"
            "¿Qué deseas hacer?"
        ),
        "status_header": "🔮 *Estado del Ciclo & Pronóstico*\n\n",
        "btn_log_period": "🩸 Registrar periodo",
        "btn_daily_log": "📝 Registro diario",
        "btn_my_cycle": "🔮 Mi ciclo",
        "btn_stats": "📊 Estadísticas",
        "btn_history": "📜 Historial",
        "btn_settings": "⚙️ Ajustes",
        "btn_help": "💡 Ayuda",
        "btn_back_to_menu": "« Menú principal",
        "btn_continue": "Continuar",
        "btn_today": "Hoy",
        "btn_yesterday": "Ayer",
    },
    "fr": {
        "main_menu_title": (
            "🌸 *Tableau de bord Orbit*\n\n"
            "• Aujourd'hui: *{today}*\n"
            "• Jour du cycle: *{cycle_day}*\n"
            "• Prochaines règles: *{next_period}*\n\n"
            "Que souhaitez-vous faire ?"
        ),
        "status_header": "🔮 *Statut du cycle & Prévisions*\n\n",
        "btn_log_period": "🩸 Enregistrer règles",
        "btn_daily_log": "📝 Journal quotidien",
        "btn_my_cycle": "🔮 Mon cycle",
        "btn_stats": "📊 Statistiques",
        "btn_history": "📜 Historique",
        "btn_settings": "⚙️ Paramètres",
        "btn_help": "💡 Aide",
        "btn_back_to_menu": "« Menu principal",
        "btn_continue": "Continuer",
        "btn_today": "Aujourd'hui",
        "btn_yesterday": "Hier",
    },
}


def get_str(key: str, lang: str = "en", **kwargs: Any) -> str:
    """Retrieve localized string with formatting."""
    lang_dict = MESSAGES.get(lang) or OTHER_LANGUAGES.get(lang) or MESSAGES["en"]
    template = lang_dict.get(key, MESSAGES["en"].get(key, key))
    if kwargs:
        try:
            return template.format(**kwargs)
        except KeyError:
            return template
    return template
