// Database helper built on libSQL (SQLite compatible).
// On Vercel it talks to a hosted Turso database (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN),
// so every visitor and every server instance shares the same data.
// On your own computer, with nothing set, it uses the local file data/amnas_bakery.db.
const fs = require('fs');
const path = require('path');

const REMOTE_URL = process.env.TURSO_DATABASE_URL || '';
const AUTH_TOKEN = process.env.TURSO_AUTH_TOKEN || '';

let client;
let ready = null;

function makeClient() {
    if (REMOTE_URL) {
        // The web client is pure JavaScript and works on Vercel without native files.
        const { createClient } = require('@libsql/client/web');
        return createClient({ url: REMOTE_URL, authToken: AUTH_TOKEN });
    }
    const { createClient } = require('@libsql/client');
    const file = process.env.DB_FILE || path.join(__dirname, 'data', 'amnas_bakery.db');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return createClient({ url: 'file:' + file });
}

function toObjects(result) {
    return result.rows.map(row => {
        const obj = {};
        result.columns.forEach((col, i) => { obj[col] = row[i]; });
        return obj;
    });
}

async function all(sql, params = [], exec = client) {
    return toObjects(await exec.execute({ sql, args: params }));
}

async function get(sql, params = [], exec = client) {
    return (await all(sql, params, exec))[0] || null;
}

async function run(sql, params = [], exec = client) {
    const r = await exec.execute({ sql, args: params });
    return { lastId: r.lastInsertRowid == null ? 0 : Number(r.lastInsertRowid) };
}

// fn receives a small helper with the same all/get/run methods, all inside one transaction.
async function transaction(fn) {
    const tx = await client.transaction('write');
    try {
        const result = await fn({
            all: (s, p) => all(s, p, tx),
            get: (s, p) => get(s, p, tx),
            run: (s, p) => run(s, p, tx)
        });
        await tx.commit();
        return result;
    } catch (err) {
        try { await tx.rollback(); } catch (e) { /* nothing to roll back */ }
        throw err;
    } finally {
        tx.close();
    }
}

// Creates the tables and sample products the first time, plus the default admin.
// Safe to call on every cold start: it only seeds an empty database.
async function setup(bcrypt) {
    client = makeClient();
    await client.execute('PRAGMA foreign_keys = ON');
    const hasUsers = await get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'products'");
    if (!hasUsers) {
        await client.executeMultiple(fs.readFileSync(path.join(__dirname, 'database.sql'), 'utf8'));
        console.log('Created new database');
    }
    await run(`CREATE TABLE IF NOT EXISTS admins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    if (!(await get('SELECT id FROM admins WHERE username = ?', ['admin']))) {
        await run('INSERT INTO admins (username, password_hash) VALUES (?, ?)', ['admin', bcrypt.hashSync('admin123', 10)]);
        console.log('Default admin created: username="admin", password="admin123"');
    }
}

function init(bcrypt) {
    if (!ready) {
        ready = setup(bcrypt).catch(err => { ready = null; throw err; });
    }
    return ready;
}

module.exports = { init, all, get, run, transaction };
