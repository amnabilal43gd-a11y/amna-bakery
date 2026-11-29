const fs = require('fs');
const path = require('path');
require('express-async-errors');
const express = require('express');
const cookieSession = require('cookie-session');
const bcrypt = require('bcryptjs');
const db = require('./db');

const PORT = process.env.PORT || 3000;
const DELIVERY_FEE = 150;
const FREE_DELIVERY_ABOVE = 3000;
const PHONE_RE = /^[0-9+\-\s]{10,15}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ALLOWED_NEXT = ['/', '/cart', '/profile', '/orders', '/favourites', '/addresses'];

const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: false }));

// Smart fallback for banners: automatically serve .png, .jpg, or .jpeg regardless of extension requested
app.get('/images/banners/:name', async (req, res, next) => {
    const raw = req.params.name;
    const baseName = path.basename(raw, path.extname(raw));
    const bannerDir = path.join(__dirname, 'public', 'images', 'banners');
    for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'svg']) {
        const file = path.join(bannerDir, `${baseName}.${ext}`);
        if (fs.existsSync(file)) {
            return res.sendFile(file);
        }
    }
    next();
});

// Favicon route with no-cache to force browser tab refresh
app.get('/favicon.ico', async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(__dirname, 'public', 'favicon.ico'));
});

app.use(express.static(path.join(__dirname, 'public')));
app.use(cookieSession({
    name: 'amnas_session',
    keys: [process.env.SESSION_SECRET || 'amnas-bakery-semester-project'],
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: !!process.env.VERCEL
}));

// Make sure the database is ready before any page runs (needed for serverless cold starts).
app.use(async (req, res, next) => {
    await db.init(bcrypt);
    next();
});

// ---------- helpers available in every page ----------
function money(n) {
    return 'Rs. ' + Math.round(Number(n)).toLocaleString('en-US');
}
function fmtDate(value) {
    const d = new Date(String(value).replace(' ', 'T') + 'Z');
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
app.use(async (req, res, next) => {
    res.locals.loggedIn = !!req.session.userId;
    res.locals.money = money;
    res.locals.fmtDate = fmtDate;
    res.locals.deliveryFee = DELIVERY_FEE;
    res.locals.freeAbove = FREE_DELIVERY_ABOVE;
    res.locals.pageTitle = 'Menu';
    res.locals.active = '';
    next();
});

function requireLogin(req, res, next) {
    if (!req.session.userId) {
        return res.redirect('/login?next=' + encodeURIComponent(req.path));
    }
    next();
}
function safeNext(value) {
    return ALLOWED_NEXT.includes(value) ? value : '/';
}
async function favouriteIds(req) {
    if (!req.session.userId) { return []; }
    return (await db.all('SELECT product_id FROM favourites WHERE user_id = ?', [req.session.userId])).map(r => r.product_id);
}
function startSession(req, res, user, destination) {
    // The login lives in a signed cookie, so it works on every server instance.
    req.session = { userId: user.id, userName: user.full_name };
    res.redirect(destination);
}

// ---------- home ----------
const VALID_TABLES = ['products', 'users', 'orders', 'order_items', 'addresses', 'favourites'];
app.get('/', async (req, res) => {
    const products = await db.all('SELECT * FROM products ORDER BY category, id');
    const categories = [...new Set(products.map(p => p.category))];
    res.render('index', { pageTitle: 'Menu', active: 'home', products, categories, favs: await favouriteIds(req) });
});

// ---------- product details ----------
app.get('/product/:id', async (req, res) => {
    const product = await db.get('SELECT * FROM products WHERE id = ?', [parseInt(req.params.id, 10) || 0]);
    if (!product) { return res.redirect('/'); }
    const related = await db.all('SELECT * FROM products WHERE category = ? AND id <> ? ORDER BY id LIMIT 4', [product.category, product.id]);
    const favs = await favouriteIds(req);
    res.render('product', {
        pageTitle: product.name, active: 'home', product, related, favs, isFav: favs.includes(product.id)
    });
});

// ---------- favourites ----------
app.post('/favourite', async (req, res) => {
    if (!req.session.userId) { return res.status(401).json({ login: true }); }
    const pid = parseInt(req.body.product_id, 10) || 0;
    if (!await db.get('SELECT id FROM products WHERE id = ?', [pid])) {
        return res.status(404).json({ error: 'Product not found' });
    }
    const uid = req.session.userId;
    if (await db.get('SELECT id FROM favourites WHERE user_id = ? AND product_id = ?', [uid, pid])) {
        await db.run('DELETE FROM favourites WHERE user_id = ? AND product_id = ?', [uid, pid]);
        return res.json({ status: 'removed' });
    }
    await db.run('INSERT INTO favourites (user_id, product_id) VALUES (?, ?)', [uid, pid]);
    res.json({ status: 'added' });
});

app.get('/favourites', requireLogin, async (req, res) => {
    const items = await db.all(
        'SELECT p.* FROM favourites f JOIN products p ON p.id = f.product_id WHERE f.user_id = ? ORDER BY f.id DESC',
        [req.session.userId]
    );
    res.render('favourites', { pageTitle: 'Favourites', active: 'favourites', items, favs: items.map(p => p.id) });
});

// ---------- login / signup / logout ----------
app.get('/login', async (req, res) => {
    const next = safeNext(req.query.next);
    if (req.session.userId) { return res.redirect(next); }
    res.render('login', { pageTitle: 'Login', next, error: '', email: '' });
});

app.post('/login', async (req, res) => {
    const next = safeNext(req.body.next);
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const fail = msg => res.render('login', { pageTitle: 'Login', next, error: msg, email });

    if (!email || !password) { return fail('Please enter your email and password.'); }
    const user = await db.get('SELECT id, full_name, password_hash FROM users WHERE email = ?', [email]);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
        return fail('Incorrect email or password.');
    }
    startSession(req, res, user, next);
});

app.get('/signup', async (req, res) => {
    if (req.session.userId) { return res.redirect('/profile'); }
    res.render('signup', { pageTitle: 'Sign Up', errors: [], form: { full_name: '', email: '', phone: '' } });
});

app.post('/signup', async (req, res) => {
    const form = {
        full_name: String(req.body.full_name || '').trim(),
        email: String(req.body.email || '').trim().toLowerCase(),
        phone: String(req.body.phone || '').trim()
    };
    const password = String(req.body.password || '');
    const confirm = String(req.body.confirm || '');
    const errors = [];

    if (form.full_name.length < 2) { errors.push('Please enter your full name.'); }
    if (!EMAIL_RE.test(form.email)) { errors.push('Please enter a valid email address.'); }
    if (!PHONE_RE.test(form.phone)) { errors.push('Please enter a valid phone number (10 to 15 digits).'); }
    if (password.length < 6) { errors.push('Password must be at least 6 characters.'); }
    if (password !== confirm) { errors.push('Passwords do not match.'); }
    if (!errors.length && await db.get('SELECT id FROM users WHERE email = ?', [form.email])) {
        errors.push('An account with this email already exists.');
    }
    if (errors.length) {
        return res.render('signup', { pageTitle: 'Sign Up', errors, form });
    }

    const hash = bcrypt.hashSync(password, 10);
    const r = await db.run('INSERT INTO users (full_name, email, phone, password_hash) VALUES (?, ?, ?, ?)',
        [form.full_name, form.email, form.phone, hash]);
    startSession(req, res, { id: r.lastId, full_name: form.full_name }, '/profile');
});

app.get('/logout', async (req, res) => {
    req.session = null;
    res.redirect('/');
});

// ---------- profile ----------
async function renderProfile(req, res, msg, error) {
    const uid = req.session.userId;
    const user = await db.get('SELECT full_name, email, phone, created_at FROM users WHERE id = ?', [uid]);
    if (!user) { return res.redirect('/logout'); }
    res.render('profile', {
        pageTitle: 'My Profile', user, msg, error,
        orderCount: (await db.get('SELECT COUNT(*) AS c FROM orders WHERE user_id = ?', [uid])).c,
        favCount: (await db.get('SELECT COUNT(*) AS c FROM favourites WHERE user_id = ?', [uid])).c
    });
}
app.get('/profile', requireLogin, async (req, res) => renderProfile(req, res, '', ''));
app.post('/profile', requireLogin, async (req, res) => {
    const name = String(req.body.full_name || '').trim();
    const phone = String(req.body.phone || '').trim();
    if (name.length < 2) { return await renderProfile(req, res, '', 'Please enter your full name.'); }
    if (!PHONE_RE.test(phone)) { return await renderProfile(req, res, '', 'Please enter a valid phone number.'); }
    await db.run('UPDATE users SET full_name = ?, phone = ? WHERE id = ?', [name, phone, req.session.userId]);
    req.session.userName = name;
    await renderProfile(req, res, 'Profile updated.', '');
});

// ---------- cart and checkout ----------
async function renderCart(req, res, errors, form) {
    const addresses = req.session.userId
        ? await db.all('SELECT * FROM addresses WHERE user_id = ? ORDER BY id DESC', [req.session.userId])
        : [];
    res.render('cart', { pageTitle: 'Cart', active: '', errors, form, addresses });
}
app.get('/cart', async (req, res) => renderCart(req, res, [], {}));

app.post('/cart', requireLogin, async (req, res) => {
    const uid = req.session.userId;
    const form = {
        address_id: String(req.body.address_id || ''),
        new_address: String(req.body.new_address || ''),
        phone: String(req.body.phone || ''),
        notes: String(req.body.notes || '')
    };
    const errors = [];

    // 1. Read the cart sent by the browser. Prices always come from the database.
    let raw = [];
    try { raw = JSON.parse(req.body.cart_json || '[]'); } catch (e) { raw = []; }
    const lines = [];
    let subtotal = 0;
    if (Array.isArray(raw)) {
        for (const item of raw) {
            const prod = await db.get('SELECT id, name, price FROM products WHERE id = ?', [parseInt(item && item.id, 10) || 0]);
            const qty = Math.max(1, Math.min(20, parseInt(item && item.qty, 10) || 1));
            if (prod) {
                lines.push({ id: prod.id, name: prod.name, price: prod.price, qty });
                subtotal += prod.price * qty;
            }
        }
    }
    if (!lines.length) { errors.push('Your cart is empty.'); }

    // 2. Delivery address and phone
    let addressText = '';
    let phone = form.phone.trim();
    const addressId = parseInt(form.address_id, 10) || 0;
    if (addressId > 0) {
        const ad = await db.get('SELECT address_line, city, phone FROM addresses WHERE id = ? AND user_id = ?', [addressId, uid]);
        if (ad) {
            addressText = ad.address_line + ', ' + ad.city;
            if (!phone) { phone = ad.phone; }
        } else {
            errors.push('Please choose a valid address.');
        }
    } else {
        addressText = form.new_address.trim();
        if (addressText.length < 8) { errors.push('Please enter your full delivery address.'); }
    }
    if (!PHONE_RE.test(phone)) { errors.push('Please enter a valid phone number.'); }
    const notes = form.notes.trim().slice(0, 300);

    if (errors.length) { return await renderCart(req, res, errors, form); }

    // 3. Save the order
    const fee = subtotal >= FREE_DELIVERY_ABOVE ? 0 : DELIVERY_FEE;
    const total = subtotal + fee;
    try {
        const orderId = await db.transaction(async tx => {
            const o = await tx.run(
                'INSERT INTO orders (user_id, address_text, phone, notes, subtotal, delivery_fee, total) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [uid, addressText, phone, notes, subtotal, fee, total]
            );
            for (const l of lines) {
                await tx.run(
                    'INSERT INTO order_items (order_id, product_id, product_name, price, qty) VALUES (?, ?, ?, ?, ?)',
                    [o.lastId, l.id, l.name, l.price, l.qty]
                );
            }
            return o.lastId;
        });
        res.redirect('/orders?placed=' + orderId);
    } catch (err) {
        console.error(err);
        await renderCart(req, res, ['Sorry, we could not place your order. Please try again.'], form);
    }
});

// ---------- orders ----------
app.get('/orders', requireLogin, async (req, res) => {
    const orders = await db.all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC', [req.session.userId]);
    for (const o of orders) {
        o.items = await db.all('SELECT product_name, price, qty FROM order_items WHERE order_id = ?', [o.id]);
    }
    res.render('orders', {
        pageTitle: 'My Orders', active: 'orders', orders, placed: parseInt(req.query.placed, 10) || 0
    });
});

// ---------- addresses ----------
async function renderAddresses(req, res, error, flash) {
    const addresses = await db.all('SELECT * FROM addresses WHERE user_id = ? ORDER BY id DESC', [req.session.userId]);
    res.render('addresses', { pageTitle: 'Addresses', active: 'addresses', addresses, error, flash });
}
app.get('/addresses', requireLogin, async (req, res) => {
    const flash = req.query.saved ? 'Address saved.' : (req.query.deleted ? 'Address removed.' : '');
    await renderAddresses(req, res, '', flash);
});
app.post('/addresses', requireLogin, async (req, res) => {
    const uid = req.session.userId;
    if (req.body.action === 'delete') {
        await db.run('DELETE FROM addresses WHERE id = ? AND user_id = ?', [parseInt(req.body.id, 10) || 0, uid]);
        return res.redirect('/addresses?deleted=1');
    }
    let label = String(req.body.label || 'Home');
    const line = String(req.body.address_line || '').trim();
    const city = String(req.body.city || '').trim();
    const phone = String(req.body.phone || '').trim();
    if (!['Home', 'Work', 'Other'].includes(label)) { label = 'Other'; }
    if (line.length < 8 || city.length < 2) { return await renderAddresses(req, res, 'Please enter a full address and city.', ''); }
    if (!PHONE_RE.test(phone)) { return await renderAddresses(req, res, 'Please enter a valid phone number.', ''); }
    await db.run('INSERT INTO addresses (user_id, label, address_line, city, phone) VALUES (?, ?, ?, ?, ?)', [uid, label, line, city, phone]);
    res.redirect('/addresses?saved=1');
});

// ---------- admin & database portal ----------
function requireAdmin(req, res, next) {
    if (!req.session.isAdmin) {
        return res.redirect('/admin/login');
    }
    next();
}

app.get('/admin/login', async (req, res) => {
    if (req.session.isAdmin) { return res.redirect('/admin'); }
    res.render('admin/login', { error: req.query.error || '' });
});

app.post('/admin/login', async (req, res) => {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    const admin = await db.get('SELECT * FROM admins WHERE username = ?', [username]);
    if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
        return res.render('admin/login', { error: 'Invalid admin username or password.' });
    }
    req.session.isAdmin = true;
    req.session.adminUser = admin.username;
    res.redirect('/admin');
});

app.get('/admin/logout', async (req, res) => {
    req.session.isAdmin = false;
    req.session.adminUser = null;
    res.redirect('/admin/login');
});

app.get('/admin', requireAdmin, async (req, res) => {
    const activeTab = req.query.tab || 'database';
    const requestedTable = String(req.query.table || '').toLowerCase();
    const activeTable = VALID_TABLES.includes(requestedTable) ? requestedTable : 'products';

    const totalRevenue = (await db.get('SELECT COALESCE(SUM(total), 0) AS rev FROM orders'))?.rev || 0;
    const totalOrders = (await db.get('SELECT COUNT(*) AS c FROM orders'))?.c || 0;
    const totalProducts = (await db.get('SELECT COUNT(*) AS c FROM products'))?.c || 0;
    const totalUsers = (await db.get('SELECT COUNT(*) AS c FROM users'))?.c || 0;

    const tableCounts = [];
    for (const name of VALID_TABLES) {
        const row = await db.get(`SELECT COUNT(*) AS c FROM ${name}`);
        tableCounts.push({ name, count: row ? row.c : 0 });
    }

    const rows = await db.all(`SELECT * FROM ${activeTable} ORDER BY id DESC LIMIT 100`);

    const ordersRaw = await db.all(`
        SELECT o.*, u.full_name AS customer_name
        FROM orders o
        LEFT JOIN users u ON o.user_id = u.id
        ORDER BY o.id DESC
    `);
    const allOrders = [];
    for (const o of ordersRaw) {
        const items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [o.id]);
        allOrders.push({ ...o, items });
    }

    res.render('admin/dashboard', {
        adminUser: req.session.adminUser || 'Admin',
        activeTab,
        activeTable,
        tables: tableCounts,
        rows,
        allOrders,
        stats: { totalRevenue, totalOrders, totalProducts, totalUsers },
        successMsg: req.query.saved ? 'Settings saved successfully.' : (req.query.updated ? 'Order status updated.' : ''),
        errorMsg: req.query.err || ''
    });
});

app.post('/admin/order-status', requireAdmin, async (req, res) => {
    const orderId = parseInt(req.body.order_id, 10) || 0;
    const status = String(req.body.status || 'Pending');
    if (['Pending', 'Confirmed', 'Delivered', 'Cancelled'].includes(status)) {
        await db.run('UPDATE orders SET status = ? WHERE id = ?', [status, orderId]);
    }
    res.redirect('/admin?tab=orders&updated=1');
});

app.post('/admin/change-password', requireAdmin, async (req, res) => {
    const oldPass = String(req.body.old_password || '');
    const newPass = String(req.body.new_password || '');
    const confirmPass = String(req.body.confirm_password || '');

    const admin = await db.get('SELECT * FROM admins WHERE username = ?', [req.session.adminUser]);
    if (!admin || !bcrypt.compareSync(oldPass, admin.password_hash)) {
        return res.redirect('/admin?tab=security&err=' + encodeURIComponent('Current password was incorrect.'));
    }
    if (newPass.length < 6) {
        return res.redirect('/admin?tab=security&err=' + encodeURIComponent('New password must be at least 6 characters.'));
    }
    if (newPass !== confirmPass) {
        return res.redirect('/admin?tab=security&err=' + encodeURIComponent('New passwords do not match.'));
    }

    const newHash = bcrypt.hashSync(newPass, 10);
    await db.run('UPDATE admins SET password_hash = ? WHERE username = ?', [newHash, req.session.adminUser]);
    res.redirect('/admin?tab=security&saved=1');
});

// Protect /database route so it is strictly for authenticated admins only
app.get('/database', async (req, res) => {
    if (!req.session.isAdmin) {
        return res.redirect('/admin/login');
    }
    res.redirect('/admin?tab=database' + (req.query.table ? '&table=' + encodeURIComponent(req.query.table) : ''));
});

// ---------- not found ----------
app.use(async (req, res) => {
    res.status(404).render('notfound', { pageTitle: 'Page not found', active: '' });
});

// On Vercel the app is exported and Vercel runs it. On your computer it listens on a port.
if (require.main === module) {
    db.init(bcrypt).then(() => {
        app.listen(PORT, () => {
            console.log("Amna's Bakery is running at http://localhost:" + PORT);
        });
    }).catch(err => {
        console.error('Could not start the server:', err);
        process.exit(1);
    });
}

module.exports = app;
