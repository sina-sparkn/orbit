---
name: ux-copy-tone
description: Use when writing or editing any user-facing text for the Orbit bot: messages, button labels, reminders, error messages, onboarding copy, and translations.
---

# Voice and copy for Orbit

Goal: calm, private, effortless, like a well-designed Apple setup.

## Tone
- Warm, plain, supportive, never clinical or alarming. No jargon.
- No assumptions about the user (gender, relationship, goals). Use neutral wording.
- Honest about uncertainty: "expected between Tue and Thu", never an exact promise.

## Format
- At most about 4 short lines per message. One idea per message.
- One question per screen. Buttons for choices, typing only when needed.
- Use clear, supportive emojis (`ce()` / `eBtn()`) on every message, section line, and button label; neutral discreet reminders carry neutral icons only and never leak health details (`health-data-privacy` rule 9). Keep required honesty, medical disclaimer, and privacy wording intact.
- Button labels are short verbs or clear options: "Continue", "Not now", "Today", "Yesterday", "Not sure".
- Every step offers a default or a way to skip, and a Back button after the first step.

## Errors
Never show a raw error. Say what happened in friendly words and show an example. Example: "I could not find that city. Try something like Berlin or Mexico City."

## Required wording
- Predictions: "an estimate, not medical advice or contraception".
- Privacy: say what is saved, what is not, that bot chats are not end-to-end encrypted, and how to delete everything.
- Late period: neutral, never imply pregnancy.
- Reminders: neutral text, for example "Cycle reminder", no health details in previews.

## Process
- All strings live in `i18n/` catalogs. No hardcoded copy in handlers.
- Write English first with placeholders for dates and names, and keep sentences easy to translate.
