# Database Schema Notes

## Reserved / Unused Columns

### `periods.startDateToken` and `daily_logs.logDateToken`
* **Status:** Unused, intent unknown.
* **Resolution:** In accordance with project policy, these columns are left completely untouched in `tgcloud/schema.js`. They are **not** deprecated, not dropped, and not populated by current application logic. If their original intent was client-side idempotency, blinded HMAC search tokens, or sync tokens, they can be revisited in future phases without breaking schema compatibility.
