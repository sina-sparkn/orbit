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
  logDateToken: text('log_date_token'),
}, (t) => ({
  userIdIdx: index('idx_daily_logs_user_id').on(t.userId),
}));
