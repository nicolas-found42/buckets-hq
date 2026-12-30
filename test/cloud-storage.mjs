import { DatabaseSync } from 'node:sqlite';

export function storage(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let alarm = null;
  return {
    getAlarm: async () => alarm,
    async setAlarm(at) { alarm = at; },
    async deleteAlarm() { alarm = null; },
    sql: {
      exec(query, ...args) {
        const prepared = db.prepare(query);
        if (prepared.columns().length) return { toArray: () => prepared.all(...args) };
        prepared.run(...args.map(arg => arg instanceof ArrayBuffer ? new Uint8Array(arg) : arg));
        return { toArray: () => [] };
      },
    },
    transactionSync(fn) {
      db.exec('SAVEPOINT media_test');
      try {
        const result = fn();
        db.exec('RELEASE media_test');
        return result;
      } catch (err) {
        db.exec('ROLLBACK TO media_test');
        db.exec('RELEASE media_test');
        throw err;
      }
    },
  };
}
