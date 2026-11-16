import { table, integer, text, boolean, json, index } from 'sdk/db';

export const users = table('users', {
  id:                 integer('id').primaryKey({ autoIncrement: true }),
  tgId:               integer('tg_id').unique().notNull(),
  tz:                 text('tz').default('UTC'),
  isApproximateTz:    boolean('is_approx_tz').default(false),
  lang:               text('lang').default('en'),
  consentAt:          text('consent_at'),
  consentVersion:     text('consent_version'),
  remindersOn:        boolean('reminders_on').default(true),
  remindTime:         text('remind_time').default('09:00'),
  remindDaysBefore:   integer('remind_days_before').default(2),
  fertileMsgsOn:      boolean('fertile_msgs_on').default(false),
  isTeen:             boolean('is_teen').default(false),
  isPregnant:         boolean('is_pregnant').default(false),
  predictionsPaused:  boolean('predictions_paused').default(false),
  isActive:           boolean('is_active').default(true),
  onboardingStep:     text('onboarding_step').default('welcome'),
  typicalCycleLength: integer('typical_cycle_length'),
  isApproximatePeriod: boolean('is_approximate_period').default(false),
  // --- Phase 2: Modes & Cycle Personalization ---
  mode:               text('mode').default('tracking'),
  contraceptionType:  text('contraception_type'),
  pregnancyDueDate:   text('pregnancy_due_date'),
  postpartumDate:     text('postpartum_date'),
  lutealPhaseLength:  integer('luteal_phase_length').default(14),
  // --- Phase 3: Proactive Notifications & Cloudflare Relay ---
  pushOn:              boolean('push_on').default(false),
  discreet:            boolean('discreet').default(true),
  relayDirty:          boolean('relay_dirty').default(false),
  quietStart:          text('quiet_start').default('22:00'),
  quietEnd:            text('quiet_end').default('08:00'),
  pushConsentAt:       text('push_consent_at'),
  pushConsentVersion:  text('push_consent_version'),
  createdAt:          text('created_at').notNull(),
}, (t) => ({
  tgIdIdx: index('idx_users_tg_id').on(t.tgId),
}));

export const periods = table('periods', {
  id:             integer('id').primaryKey({ autoIncrement: true }),
  userId:         integer('user_id').notNull(),
  startDate:      text('start_date').notNull(),
  endDate:        text('end_date'),
  isApproximate:  boolean('is_approximate').default(false),
  // --- Phase 2: Historical Wizard & Edits ---
  source:         text('source').default('manual'),
  note:           text('note'),
  updatedAt:      text('updated_at'),
  startDateToken: text('start_date_token'),
}, (t) => ({
  userIdIdx: index('idx_periods_user_id').on(t.userId),
}));

export const dailyLogs = table('daily_logs', {
  id:           integer('id').primaryKey({ autoIncrement: true }),
  userId:       integer('user_id').notNull(),
  logDate:      text('log_date').notNull(),
  flow:         text('flow'),
  symptoms:     json('symptoms'),
  mood:         text('mood'),
  note:         text('note'),
  // --- Phase 2: Log Polish (Pain, Cervical Fluid, Fertility) ---
  painLevel:    integer('pain_level'),
  cervicalMucus: text('cervical_mucus'),
  sexActivity:  text('sex_activity'),
  logDateToken: text('log_date_token'),
}, (t) => ({
  userIdIdx: index('idx_daily_logs_user_id').on(t.userId),
}));

// --- Phase 2: Update Deduplication ---
export const processedUpdates = table('processed_updates', {
  updateId:     integer('update_id').primaryKey(),
  userId:       integer('user_id'),
  processedAt:  text('processed_at').notNull(),
});
