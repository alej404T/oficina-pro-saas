import initSqlJs from 'sql.js';
import fs from 'node:fs';
import path from 'node:path';

export async function openDatabase(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const SQL = await initSqlJs();
  const bytes = fs.existsSync(filePath) ? fs.readFileSync(filePath) : undefined;
  const raw = new SQL.Database(bytes);

  const persist = () => {
    fs.writeFileSync(filePath, Buffer.from(raw.export()));
  };

  return {
    exec(sql) {
      raw.exec(sql);
      persist();
    },
    pragma() {},
    prepare(sql) {
      return {
        run(...params) {
          const stmt = raw.prepare(sql);
          try {
            stmt.bind(params);
            while (stmt.step()) {}
            persist();
            return { changes: raw.getRowsModified() };
          } finally {
            stmt.free();
          }
        },
        get(...params) {
          const stmt = raw.prepare(sql);
          try {
            stmt.bind(params);
            return stmt.step() ? stmt.getAsObject() : undefined;
          } finally {
            stmt.free();
          }
        },
        all(...params) {
          const stmt = raw.prepare(sql);
          const rows = [];
          try {
            stmt.bind(params);
            while (stmt.step()) rows.push(stmt.getAsObject());
            return rows;
          } finally {
            stmt.free();
          }
        }
      };
    },
    close() {
      persist();
      raw.close();
    }
  };
}
