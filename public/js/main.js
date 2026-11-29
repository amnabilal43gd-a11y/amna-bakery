(function () {
    'use strict';

    var KEY = 'ab_cart';
    var cfg = window.AB || { loggedIn: false, deliveryFee: 150, freeAbove: 3000 };

    // ---------- helpers ----------
    function $(sel, root) { return (root || document).querySelector(sel); }
    function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
    function money(n) { return 'Rs. ' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 }); }
    function esc(s) {
        return String(s).replace(/[&<>"']/g, function (m) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
        });
    }

    // ---------- cart storage ----------
    function getCart() {
        try {
            var c = JSON.parse(localStorage.getItem(KEY));
            return Array.isArray(c) ? c : [];
        } catch (e) { return []; }
    }
    function saveCart(cart) {
        try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch (e) { /* storage blocked */ }
        refresh();
    }
    function totals(cart) {
        var sub = 0, count = 0;
        cart.forEach(function (i) { sub += i.price * i.qty; count += i.qty; });
        var fee = sub === 0 ? 0 : (sub >= cfg.freeAbove ? 0 : cfg.deliveryFee);
        return { sub: sub, fee: fee, total: sub + fee, count: count };
    }
    function addToCart(item, qty) {
        var cart = getCart();
        var found = cart.filter(function (i) { return i.id === item.id; })[0];
        if (found) { found.qty = Math.min(20, found.qty + qty); }
        else { cart.push({ id: item.id, name: item.name, price: item.price, image: item.image, qty: Math.min(20, qty) }); }
        saveCart(cart);
        toast(item.name + ' added to cart');
    }
    function changeQty(id, delta) {
        var cart = getCart();
        cart.forEach(function (i) { if (i.id === id) { i.qty = Math.max(1, Math.min(20, i.qty + delta)); } });
        saveCart(cart);
    }
    function removeItem(id) {
        saveCart(getCart().filter(function (i) { return i.id !== id; }));
    }

    // ---------- toast ----------
    var toastTimer;
    function toast(msg) {
        var t = $('#toast');
        if (!t) { return; }
        t.textContent = msg;
        t.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2200);
    }

    // ---------- rendering ----------
    function itemRow(i, big) {
        return '<div class="cart-row' + (big ? ' big' : '') + '">' +
            '<img src="' + esc(i.image) + '" alt="">' +
            '<div class="cr-info"><div class="cr-name">' + esc(i.name) + '</div>' +
            '<div class="cr-price">' + money(i.price) + '</div>' +
            '<div class="stepper small">' +
            '<button type="button" data-act="dec" data-id="' + i.id + '" aria-label="Decrease">-</button>' +
            '<span>' + i.qty + '</span>' +
            '<button type="button" data-act="inc" data-id="' + i.id + '" aria-label="Increase">+</button>' +
            '</div></div>' +
            '<div class="cr-side"><strong>' + money(i.price * i.qty) + '</strong>' +
            '<button type="button" class="icon-btn danger" data-act="rm" data-id="' + i.id + '" aria-label="Remove"><i class="fa-regular fa-trash-can"></i></button></div>' +
            '</div>';
    }

    function refresh() {
        var cart = getCart();
        var t = totals(cart);

        var cc = $('#cartCount');
        if (cc) { cc.textContent = t.count; cc.classList.toggle('show', t.count > 0); }

        var di = $('#drawerItems');
        if (di) {
            di.innerHTML = cart.length
                ? cart.map(function (i) { return itemRow(i, false); }).join('')
                : '<div class="drawer-empty"><i class="fa-solid fa-bag-shopping"></i><p>Your cart is empty</p></div>';
        }
        var ds = $('#drawerSubtotal');
        if (ds) { ds.textContent = money(t.sub); }

        var rb = $('#cartRibbon');
        if (rb) {
            var onCart = location.pathname === '/cart';
            rb.hidden = !(t.count > 0) || onCart;
            $('#ribbonCount').textContent = t.count;
            $('#ribbonTotal').textContent = money(t.sub);
        }

        var cp = $('#cartPageItems');
        if (cp) {
            cp.innerHTML = cart.length
                ? cart.map(function (i) { return itemRow(i, true); }).join('')
                : '<div class="empty-box flat"><i class="fa-solid fa-bag-shopping"></i><h3>Your cart is empty</h3><p>Add something sweet from the menu.</p><a class="btn" href="/#menu">Browse the menu</a></div>';
            $('#sumSub').textContent = money(t.sub);
            $('#sumFee').textContent = t.fee === 0 && t.sub > 0 ? 'Free' : money(t.fee);
            $('#sumTotal').textContent = money(t.total);
            var fn = $('#freeNote');
            if (fn) {
                fn.textContent = (t.sub > 0 && t.sub < cfg.freeAbove)
                    ? 'Add ' + money(cfg.freeAbove - t.sub) + ' more for free delivery.' : '';
            }
            var cj = $('#cartJson');
            if (cj) {
                cj.value = JSON.stringify(cart.map(function (i) { return { id: i.id, qty: i.qty }; }));
            }
            var po = $('#placeOrder');
            if (po) { po.disabled = cart.length === 0; }
        }
    }

    // ---------- drawer ----------
    function openDrawer() {
        $('#cartDrawer').classList.add('open');
        $('#cartDrawer').setAttribute('aria-hidden', 'false');
        $('#overlay').classList.add('show');
    }
    function closeDrawer() {
        $('#cartDrawer').classList.remove('open');
        $('#cartDrawer').setAttribute('aria-hidden', 'true');
        $('#overlay').classList.remove('show');
    }

    // ---------- global click handling ----------
    document.addEventListener('click', function (e) {
        var add = e.target.closest('.add-to-cart');
        if (add) {
            var qty = 1;
            if (add.id === 'detailAdd') {
                qty = Math.max(1, Math.min(20, parseInt($('#qtyInput').value, 10) || 1));
            }
            addToCart({
                id: parseInt(add.dataset.id, 10),
                name: add.dataset.name,
                price: parseFloat(add.dataset.price),
                image: add.dataset.image
            }, qty);
            return;
        }

        var act = e.target.closest('[data-act]');
        if (act) {
            var id = parseInt(act.dataset.id, 10);
            if (act.dataset.act === 'inc') { changeQty(id, 1); }
            if (act.dataset.act === 'dec') { changeQty(id, -1); }
            if (act.dataset.act === 'rm') { removeItem(id); }
            return;
        }

        if (e.target.closest('#cartBtn')) { openDrawer(); return; }
        if (e.target.closest('#drawerClose') || e.target.closest('#overlay')) { closeDrawer(); closeNav(); return; }

        var fav = e.target.closest('.fav-btn');
        if (fav) {
            e.preventDefault();
            if (!cfg.loggedIn) { location.href = '/login?next=/favourites'; return; }
            fetch('/favourite', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: 'product_id=' + encodeURIComponent(fav.dataset.id)
            }).then(function (r) { return r.json(); }).then(function (d) {
                if (d.login) { location.href = '/login?next=/favourites'; return; }
                var on = d.status === 'added';
                $all('.fav-btn[data-id="' + fav.dataset.id + '"]').forEach(function (b) {
                    b.classList.toggle('active', on);
                    b.querySelector('i').className = (on ? 'fa-solid' : 'fa-regular') + ' fa-heart';
                });
                if (!on && fav.closest('[data-favpage]')) {
                    var card = fav.closest('.product-card');
                    if (card) { card.remove(); }
                    var grid = $('#favGrid');
                    if (grid && !grid.querySelector('.product-card')) {
                        grid.hidden = true;
                        $('#favEmpty').hidden = false;
                    }
                }
                toast(on ? 'Added to favourites' : 'Removed from favourites');
            }).catch(function () { toast('Something went wrong. Try again.'); });
        }
    });

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { closeDrawer(); closeNav(); }
    });

    // ---------- mobile nav ----------
    function closeNav() {
        var n = $('#mainNav');
        if (n) { n.classList.remove('open'); }
    }
    var mt = $('#menuToggle');
    if (mt) {
        mt.addEventListener('click', function (e) {
            e.stopPropagation();
            $('#mainNav').classList.toggle('open');
        });
        document.addEventListener('click', function (e) {
            var n = $('#mainNav');
            if (n && n.classList.contains('open')) {
                if (!n.contains(e.target) && !mt.contains(e.target)) {
                    closeNav();
                }
            }
        });
        $all('#mainNav a').forEach(function (a) {
            a.addEventListener('click', closeNav);
        });
    }

    // ---------- home: slider ----------
    var hero = $('#hero');
    if (hero) {
        var slides = $all('.slide', hero);
        var dotsBox = $('#slideDots');
        var cur = 0, timer;
        slides.forEach(function (s, idx) {
            var d = document.createElement('button');
            d.type = 'button';
            d.setAttribute('aria-label', 'Go to slide ' + (idx + 1));
            d.addEventListener('click', function () { go(idx); restart(); });
            dotsBox.appendChild(d);
        });
        var dots = $all('button', dotsBox);
        function go(n) {
            cur = (n + slides.length) % slides.length;
            slides.forEach(function (s, i) { s.classList.toggle('active', i === cur); });
            dots.forEach(function (d, i) { d.classList.toggle('active', i === cur); });
        }
        function restart() { clearInterval(timer); timer = setInterval(function () { go(cur + 1); }, 5000); }
        var prevBtn = $('#slidePrev');
        var nextBtn = $('#slideNext');
        if (prevBtn) { prevBtn.addEventListener('click', function () { go(cur - 1); restart(); }); }
        if (nextBtn) { nextBtn.addEventListener('click', function () { go(cur + 1); restart(); }); }

        // Touch swipe support for mobile
        var touchStartX = 0, touchStartY = 0;
        hero.addEventListener('touchstart', function (e) {
            if (e.touches && e.touches[0]) {
                touchStartX = e.touches[0].clientX;
                touchStartY = e.touches[0].clientY;
            }
        }, { passive: true });
        hero.addEventListener('touchend', function (e) {
            if (e.changedTouches && e.changedTouches[0]) {
                var diffX = touchStartX - e.changedTouches[0].clientX;
                var diffY = touchStartY - e.changedTouches[0].clientY;
                // Only swipe horizontally if horizontal motion is greater than vertical motion
                if (Math.abs(diffX) > 40 && Math.abs(diffX) > Math.abs(diffY)) {
                    if (diffX > 0) { go(cur + 1); } // Swipe left -> next
                    else { go(cur - 1); }          // Swipe right -> prev
                    restart();
                }
            }
        }, { passive: true });

        go(0);
        restart();
    }

    // ---------- home: tabs and search ----------
    var grid = $('#productGrid');
    if (grid) {
        var activeCat = 'all';
        var q = '';
        var cards = $all('.product-card', grid);
        var apply = function () {
            var shown = 0;
            cards.forEach(function (c) {
                var okCat = activeCat === 'all' || c.dataset.category === activeCat;
                var okQ = q === '' || c.dataset.search.indexOf(q) !== -1;
                c.hidden = !(okCat && okQ);
                if (okCat && okQ) { shown++; }
            });
            $('#noResults').hidden = shown !== 0;
            $('#menuTitle').textContent = activeCat === 'all' ? 'All Items' : activeCat;
        };
        $all('.tab').forEach(function (t) {
            t.addEventListener('click', function () {
                $all('.tab').forEach(function (x) { x.classList.remove('active'); });
                t.classList.add('active');
                activeCat = t.dataset.cat;
                apply();
            });
        });
        $('#menuSearch').addEventListener('input', function (e) {
            q = e.target.value.trim().toLowerCase();
            apply();
        });
    }

    // ---------- product page: quantity ----------
    var qi = $('#qtyInput');
    if (qi) {
        $('#qtyMinus').addEventListener('click', function () { qi.value = Math.max(1, (parseInt(qi.value, 10) || 1) - 1); });
        $('#qtyPlus').addEventListener('click', function () { qi.value = Math.min(20, (parseInt(qi.value, 10) || 1) + 1); });
    }

    // ---------- cart page: address select ----------
    var sel = $('#address_id');
    if (sel) {
        var naf = $('#newAddressField');
        var toggleNew = function () { naf.hidden = sel.value !== '0'; };
        sel.addEventListener('change', toggleNew);
        toggleNew();
    }

    // ---------- signup form check ----------
    var sf = $('#signupForm');
    if (sf) {
        sf.addEventListener('submit', function (e) {
            var errs = [];
            if ($('#full_name').value.trim().length < 2) { errs.push('Please enter your full name.'); }
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test($('#email').value.trim())) { errs.push('Please enter a valid email address.'); }
            if (!/^[0-9+\-\s]{10,15}$/.test($('#phone').value.trim())) { errs.push('Please enter a valid phone number (10 to 15 digits).'); }
            if ($('#password').value.length < 6) { errs.push('Password must be at least 6 characters.'); }
            if ($('#password').value !== $('#confirm').value) { errs.push('Passwords do not match.'); }
            var box = $('#formError');
            if (errs.length) {
                e.preventDefault();
                box.innerHTML = errs.map(function (m) { return '<div>' + esc(m) + '</div>'; }).join('');
                box.hidden = false;
                box.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        });
    }

    refresh();
})();
