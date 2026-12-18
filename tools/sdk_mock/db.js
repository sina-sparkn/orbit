// Local mock of the TGCloud 'sdk/db' module for deterministic offline test execution.

export class Table {
  constructor(name, columns, callback) {
    this._name = name;
    this._columns = columns;
    for (const [key, col] of Object.entries(columns)) {
      this[key] = { name: col.name || key, _table: name };
    }
    if (callback) {
      this._indexes = callback(this);
    }
  }
}

export function table(name, columns, callback) {
  return new Table(name, columns, callback);
}

function createCol(type, name, opts) {
  return {
    type,
    name,
    opts,
    primaryKey() { return this; },
    notNull() { return this; },
    unique() { return this; },
    default() { return this; },
    deprecated() { return this; },
  };
}

export function integer(name, opts) { return createCol('INTEGER', name, opts); }
export function text(name, opts) { return createCol('TEXT', name, opts); }
export function boolean(name, opts) { return createCol('INTEGER', name, opts); }
export function json(name, opts) { return createCol('TEXT', name, opts); }
export function blob(name, opts) { return createCol('BLOB', name, opts); }
export function numeric(name, opts) { return createCol('NUMERIC', name, opts); }
export function real(name, opts) { return createCol('REAL', name, opts); }

export function index(name) {
  return { on: (...cols) => ({ name, cols }) };
}
export function uniqueIndex(name) {
  return { on: (...cols) => ({ name, cols, unique: true }) };
}
export function check(name, expr) {
  return { name, expr };
}
export function unique(name) {
  return { on: (...cols) => ({ name, cols, unique: true }) };
}
export function primaryKey(opts) {
  return { primaryKey: opts };
}

export function sql(strings, ...values) {
  return { strings, values };
}
sql.raw = function (str) { return str; };

export function eq(a, b) { return { op: 'eq', a, b }; }
export function ne(a, b) { return { op: 'ne', a, b }; }
export function gt(a, b) { return { op: 'gt', a, b }; }
export function gte(a, b) { return { op: 'gte', a, b }; }
export function lt(a, b) { return { op: 'lt', a, b }; }
export function lte(a, b) { return { op: 'lte', a, b }; }
export function and(...args) { return { op: 'and', args }; }
export function or(...args) { return { op: 'or', args }; }
export function not(arg) { return { op: 'not', arg }; }
export function isNull(a) { return { op: 'isNull', a }; }
export function isNotNull(a) { return { op: 'isNotNull', a }; }
export function inArray(a, arr) { return { op: 'inArray', a, arr }; }
export function desc(col) { return { op: 'desc', col }; }
export function asc(col) { return { op: 'asc', col }; }

class QueryBuilder {
  constructor(action, target) {
    this._action = action;
    this._target = target;
    this._where = null;
    this._values = null;
    this._set = null;
  }
  from(target) { this._target = target; return this; }
  where(cond) { this._where = cond; return this; }
  values(vals) { this._values = vals; return this; }
  set(s) { this._set = s; return this; }
  returning() { return this; }
  async run() { return { rowsAffected: 1, lastInsertRowid: 1, rows: [] }; }
  async all() { return []; }
  async get() { return null; }
  async values() { return []; }
}

export const db = {
  select: () => new QueryBuilder('select'),
  insert: (t) => new QueryBuilder('insert', t),
  update: (t) => new QueryBuilder('update', t),
  delete: (t) => new QueryBuilder('delete', t),
  run: async () => ({ rowsAffected: 1, rows: [] }),
  all: async () => [],
  get: async () => null,
  values: async () => [],
  $count: async () => 0,
};

export default db;
