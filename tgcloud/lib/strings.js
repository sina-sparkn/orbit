// tgcloud/lib/strings.js — Localized user-facing copy, HTML formatting, and clinical disclaimers.

export function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export const DISCLAIMER_SHORT = '⚠️ <i>Estimate only, not medical advice or contraception.</i>';

export const MESSAGES = {
  // Onboarding screens
  onboarding_welcome:
    "Hi, I'm Orbit.\n" +
    "I help you track your cycle and understand your rhythm in complete privacy.\n" +
    "Setup takes about a minute.",

  onboarding_privacy:
    "<b>Privacy comes first.</b>\n\n" +
    "• I only save dates and optional symptoms or notes.\n" +
    "• No name, phone number, contacts, or location.\n" +
    "• Normal Telegram bot chats are not end-to-end encrypted.\n" +
    "• You can export or permanently delete all your data anytime with /delete_my_data.\n\n" +
    "<i>Predictions are estimates, not medical advice or contraception.</i>",

  onboarding_consent_declined: "No problem. Nothing has been saved. Tap Start anytime.",
  consent_declined: "No problem. Nothing has been saved. Tap Start anytime.",
  onboarding_resume: "Welcome back, let's continue setup.",

  onboarding_age_band_prompt:
    "<b>Age & Cycle Rhythm</b>\n\n" +
    "Cycles naturally vary by life stage. Which range describes you?\n" +
    "• <b>Under 18:</b> typical cycles range 21–45 days.\n" +
    "• <b>18 and older:</b> typical cycles range 24–38 days.",

  onboarding_timezone_select_city:
    "<b>Timezone Setup</b>\n\n" +
    "Orbit uses your timezone to calculate cycle days and dates accurately.\n" +
    "Select your city or tap <i>Type city name</i> below:",

  onboarding_timezone_type_prompt:
    "Type your city name or country (for example: Berlin, London, New York, Tokyo, Tehran, Mexico City):",

  onboarding_timezone_invalid_city:
    "I could not find that city. Try typing another nearby major city, or pick from the list below.",

  onboarding_timezone_time_prompt:
    "What time is it for you right now? Pick your current hour:",

  onboarding_period_prompt: "When did your last period start?",
  onboarding_approx_prompt: "About when was it?",
  onboarding_future_date_error: "Period start date cannot be in the future. Please pick today or an earlier date.",

  onboarding_cycle_length_prompt:
    "How long is your usual cycle?\n" +
    "This is the count of days from one period start to the next.\n" +
    "If you are not sure or cycles are irregular, tap below:",

  onboarding_cycle_length_other_prompt:
    "Type your usual cycle length in days (between 20 and 60):",

  onboarding_reminders_prompt:
    "<b>Cycle Heads-up</b>\n\n" +
    "Would you like gentle heads-up banners displayed when you open Orbit before your period is expected?\n" +
    "Orbit will show a calm notice starting 2 days before.",

  onboarding_not_tracking: "No problem. You can start tracking your period anytime with /period_start.",

  // General & Privacy Policy
  privacy_policy:
    "🔒 <b>Privacy Policy & Data Transparency</b>\n\n" +
    "• <b>What we collect:</b> Period start/end dates, optional daily logs (flow, symptoms, mood, notes), timezone, and cycle preferences.\n" +
    "• <b>Zero Location Data:</b> Orbit does not request, collect, or store your GPS location.\n" +
    "• <b>Data Retention:</b> Your data lives in the platform database and is retained until you choose to delete it.\n" +
    "• <b>No Third Parties:</b> No advertising networks, trackers, or commercial data sharing.\n" +
    "• <b>Telegram Notice:</b> Telegram servers transport bot messages. Standard bot chats are not end-to-end encrypted.\n" +
    "• <b>Your Rights:</b> Run /export to download your complete data as JSON, or /delete_my_data to wipe everything permanently.",

  delete_confirm:
    "<b>⚠️ Delete all your data?</b>\n\n" +
    "This will permanently and irreversibly erase your account, all period logs, " +
    "daily symptoms, notes, and preferences.\n\n" +
    "Zero residual data will remain. This action cannot be undone.",

  delete_done: "All your data has been permanently deleted. Goodbye.",
  delete_cancelled: "Deletion cancelled.",

  history_empty: "No completed cycles recorded yet. Log your periods with /period_start.",
  settings_menu: "⚙️ <b>Settings & Preferences</b>",
  error_generic: "An error occurred while processing your request. Please try again in a moment.",
};
