// VPN by Anh Du: home screen (round power button, live speed, usage history).
// Interface only: it calls the app's own toggleService / updateStatusDisplay and reads the counters the app exposes.
(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var PC = !!(window.MV_REMOTE && MV_REMOTE.info && MV_REMOTE.info.platform === 'pc'), TAP = PC ? 'Bấm' : 'Chạm';   // bản Windows
    var KEY = 'ad_usage_v1', KEEP_DAYS = 400;
    var state = 'stopped', since = 0, pendingUntil = 0, hist = [], prev = null, busy = false;

    function dayKey(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function bytes(n) {
        if (!(n > 0)) return '0 B';
        var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
        while (n >= 1024 && i < 4) { n /= 1024; i++; }
        return (i === 0 ? Math.round(n) : n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2)) + ' ' + u[i];
    }
    var store = { days: {}, base: null };
    try { var o = JSON.parse(localStorage.getItem(KEY)); if (o && o.days) store = { days: o.days, base: o.base || null }; } catch (e) { /* first run */ }
    function save() {
        var ks = Object.keys(store.days).sort();
        while (ks.length > KEEP_DAYS) delete store.days[ks.shift()];
        try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* storage full */ }
    }
    // rx = down, tx = up; the counters restart from 0 with every new tunnel
    function record(rx, tx) {
        var now = Date.now(), b = store.base;
        var same = b && rx >= b.rx && tx >= b.tx;
        var dr = same ? rx - b.rx : rx, dt = same ? tx - b.tx : tx;
        if (dr || dt) {
            var from = same ? Math.max(b.t, now - 7 * 864e5) : now - 1, span = Math.max(1, now - from), t = from;
            while (t < now) {
                var d = new Date(t), next = Math.min(now, new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime());
                var k = dayKey(d), v = store.days[k] || (store.days[k] = { d: 0, u: 0 });
                var f = (next - t) / span, h = d.getHours();
                v.d += dr * f; v.u += dt * f;
                v.h = v.h || {}; v.h[h] = (v.h[h] || 0) + (dr + dt) * f;
                t = next;
            }
        }
        store.base = { rx: rx, tx: tx, t: now };
        save();
    }

    function readCounters(cb) {
        if (MV_NONROOT) {
            var j = null;
            try { j = JSON.parse(window.ksu.trafficStats()); } catch (e) { /* host without counters */ }
            cb(j && j.rx >= 0 && j.tx >= 0 && j.iface ? j : null);
            return;
        }
        var p = '/sys/class/net/' + TMON_IFACE + '/statistics/';
        execShell('cat ' + p + 'rx_bytes ' + p + 'tx_bytes 2>/dev/null', function (out) {
            var a = String(out || '').trim().split(/\s+/).map(Number);
            cb(a.length === 2 && a[0] >= 0 && a[1] >= 0 ? { rx: a[0], tx: a[1] } : null);
        });
    }

    function tab() { var e = document.querySelector('.tab-content.active'); return e ? e.id : ''; }
    function onHome() { return !document.hidden && (tab() === 'tab-dashboard' || tab() === 'tab-stats'); }
    function poll() {
        if (busy || !onHome()) return;
        if (state !== 'running') { if (prev || hist.length) { prev = null; hist = []; speed(0, 0); drawLive(); } return; }
        busy = true;
        readCounters(function (c) {
            busy = false;
            if (!c) return;
            var now = Date.now();
            record(c.rx, c.tx);
            if (prev && now - prev.t < 5000 && c.rx >= prev.rx && c.tx >= prev.tx) {
                var s = Math.max(0.2, (now - prev.t) / 1000), v = { d: (c.rx - prev.rx) / s, u: (c.tx - prev.tx) / s };
                hist.push(v); if (hist.length > 60) hist.shift();
                speed(v.d, v.u);
            }
            prev = { rx: c.rx, tx: c.tx, t: now };
            drawLive(); usage(); clock();
        });
    }
    function speed(d, u) { $('ad-down').textContent = bytes(d) + '/s'; $('ad-up').textContent = bytes(u) + '/s'; }

    function drawLive() {
        var svg = $('ad-live'), max = 1024;
        hist.forEach(function (h) { max = Math.max(max, h.d, h.u); });
        function path(k) {
            return hist.map(function (h, i) { return (i ? 'L' : 'M') + (300 - (hist.length - 1 - i) * 300 / 59).toFixed(1) + ',' + (76 - h[k] / max * 68).toFixed(1); }).join(' ');
        }
        var x0 = (300 - (hist.length - 1) * 300 / 59).toFixed(1), many = hist.length > 1;
        $('ad-live-area').setAttribute('d', many ? path('d') + ' L300,80 L' + x0 + ',80 Z' : '');
        $('ad-live-down').setAttribute('d', many ? path('d') : 'M0,76 L300,76');
        $('ad-live-up').setAttribute('d', many ? path('u') : '');
        svg.classList.toggle('idle', !many);
    }

    function bars(box, list, pick, sparse) {
        var max = 1; list.forEach(function (x) { max = Math.max(max, x.sum); });
        box.textContent = ''; box.className = 'ad-bars' + (list.length > 10 ? ' n30' : '');
        list.forEach(function (x, n) {
            var col = document.createElement('button'), bar = document.createElement('i'), lab = document.createElement('span');
            col.type = 'button'; col.className = 'ad-col' + (x.now ? ' today' : '');
            bar.style.height = (x.sum ? Math.max(3, x.sum / max * 100) : 1.5) + '%';
            lab.textContent = !sparse || n % sparse === 0 ? x.short : '';
            col.setAttribute('aria-label', x.name + ': ' + bytes(x.sum));
            col.onclick = function () { pick.textContent = x.name + ': ' + bytes(x.sum) + (x.d != null ? '  (↓ ' + bytes(x.d) + '  ↑ ' + bytes(x.u) + ')' : ''); };
            col.append(bar, lab); box.append(col);
        });
    }
    function dayItem(d, today) {
        var v = store.days[dayKey(d)] || { d: 0, u: 0 }, name = d.getDate() + '/' + (d.getMonth() + 1);
        return { name: name, short: name, now: today, d: v.d, u: v.u, sum: v.d + v.u };
    }
    function usage() { if (tab() === 'tab-stats') stats(); }

    // ---- Thống kê
    var period = 'day';
    window.adPeriod = function (p) {
        period = p; $('ad-st-pick').textContent = TAP + ' vào cột để xem chi tiết';
        ['day', 'week', 'month'].forEach(function (x) { $('ad-p-' + x).classList.toggle('active', x === p); });
        stats();
    };
    function stats() {
        var now = new Date(), list = [], d = 0, u = 0, i, sparse = 0;
        if (period === 'day') {
            var v = store.days[dayKey(now)] || { d: 0, u: 0 }; d = v.d; u = v.u; sparse = 4;
            for (i = 0; i < 24; i++) list.push({ name: i + 'h - ' + (i + 1) + 'h', short: i + 'h', now: i === now.getHours(), sum: (v.h && v.h[i]) || 0 });
        } else {
            var start = period === 'week' ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7) : new Date(now.getFullYear(), now.getMonth(), 1);
            var n = period === 'week' ? 7 : new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
            for (i = 0; i < n; i++) {
                var x = dayItem(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), false);
                x.now = x.name === now.getDate() + '/' + (now.getMonth() + 1);
                x.short = period === 'week' ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'][i] : String(i + 1);
                d += x.d; u += x.u; list.push(x);
            }
            sparse = period === 'month' ? 5 : 0;
        }
        var sum = d + u;
        $('ad-st-total').textContent = bytes(sum); $('ad-st-down').textContent = bytes(d); $('ad-st-up').textContent = bytes(u);
        $('ad-st-fill').style.width = (sum ? d / sum * 100 : 0) + '%'; $('ad-st-meter').classList.toggle('empty', !sum);
        $('ad-st-empty').hidden = sum > 0; $('ad-st-chart').hidden = !sum;
        bars($('ad-st-bars'), list, $('ad-st-pick'), sparse);
        info();
    }
    function curNode() {
        if (!activeConfig) return null;
        var i = activeConfig.indexOf(':'), c = profiles[activeConfig.slice(0, i)];
        return c && c.nodes ? c.nodes.find(function (n) { return n.id === activeConfig.slice(i + 1); }) : null;
    }
    function info() {
        var n = curNode();
        $('ad-st-time').textContent = $('ad-time').textContent || 'Chưa kết nối';
        $('ad-st-node').textContent = n ? getActiveNodeLabel() : 'Chưa chọn';
        $('ad-st-proto').textContent = n ? (n.protocol || '').toUpperCase() : '—';
    }

    // ---- Máy chủ
    var group = '', filter = 'all';
    function nodeCount() { return Object.keys(profiles).reduce(function (a, c) { return a + ((profiles[c].nodes || []).length); }, 0); }
    function ms(r) { var m = r && /(\d+)\s*ms/i.exec(r.text); return m ? +m[1] : null; }
    function servers() {
        var box = $('ad-sv-list'); if (!box) return;
        var cats = Object.keys(profiles), q = $('ad-sv-q').value.trim().toLowerCase();
        if (group && cats.indexOf(group) < 0) group = '';
        $('ad-sv-sub').textContent = (state === 'running' ? 'Đã kết nối' : 'Chưa kết nối') + ' · ' + nodeCount() + ' máy chủ';
        var seg = $('ad-sv-groups'); seg.textContent = ''; seg.hidden = cats.length < 2;
        [''].concat(cats).forEach(function (c) {
            var b = document.createElement('button'); b.type = 'button'; b.textContent = c || 'Tất cả nhóm'; b.className = c === group ? 'active' : '';
            b.onclick = function () { group = c; servers(); }; seg.append(b);
        });
        ['all', 'fast', 'none'].forEach(function (f) { $('ad-f-' + f).classList.toggle('active', f === filter); });
        box.textContent = '';
        cats.forEach(function (c) {
            if (group && c !== group) return;
            (profiles[c].nodes || []).forEach(function (n) {
                var r = _probeResults.get(_pingKey(c, n.id)), v = ms(r);
                if (q && (n.name + ' ' + n.address).toLowerCase().indexOf(q) < 0) return;
                if (filter === 'fast' && !(v !== null && v <= 150)) return;
                if (filter === 'none' && v !== null) return;
                var sel = activeConfig === c + ':' + n.id, b = document.createElement('button'), t = document.createElement('span'), nm = document.createElement('b'), mt = document.createElement('small'), p = document.createElement('em');
                b.type = 'button'; b.className = 'ad-node-card' + (sel ? ' sel' : ''); b.setAttribute('aria-pressed', sel);
                if (!_isGroupNode(n)) b.append(_mkFlagImg(n));
                nm.textContent = n.name || n.address;
                mt.textContent = (n.protocol || '').toUpperCase() + (_isGroupNode(n) || n.protocol === 'chain' ? '' : ' · ' + n.address);
                t.append(nm, mt);
                p.textContent = r ? r.text : '— ms'; if (r) p.style.color = r.color;
                b.append(t, p);
                if (sel) { var k = document.createElement('i'); k.textContent = '✓'; b.append(k); }
                b.onclick = function () { if (!sel) selectNode(c, n.id); };
                box.append(b);
            });
        });
        if (!box.childNodes.length) {
            var e = document.createElement('p'); e.className = 'ad-none';
            e.textContent = nodeCount() ? 'Không có máy chủ nào khớp bộ lọc.' : 'Chưa có máy chủ. Sao chép link VPN rồi bấm Dán link VPN.';
            box.append(e);
        }
    }
    window.adFilter = function (f) { filter = f; servers(); };
    window.adSearch = servers;
    window.adPingAll = function () {
        var c = Object.keys(profiles).filter(function (x) { return (!group || x === group) && (profiles[x].nodes || []).length; });
        if (!c.length) return showToast('Chưa có máy chủ để kiểm tra', 'error');
        c.forEach(function (x) { runCategoryTest(null, x, 'tcp'); });
    };
    window.adUpdateSubs = function () {
        var c = Object.keys(profiles).filter(function (x) { return (!group || x === group) && profiles[x].url; });
        if (!c.length) return showToast('Chưa có nhóm nào dùng link đăng ký', 'info');
        c.forEach(reloadCategory);
    };
    var oldRender = window.renderProfiles, oldPing = window._setPingResult, svTimer = 0;
    function later() { clearTimeout(svTimer); svTimer = setTimeout(servers, 60); }
    window.renderProfiles = function () { var r = oldRender.apply(this, arguments); later(); paint(); return r; };
    window._setPingResult = function () { var r = oldPing.apply(this, arguments); later(); return r; };

    // ---- điều hướng
    var MAIN = { 'tab-dashboard': 1, 'tab-servers': 1, 'tab-stats': 1, 'tab-share': 1, 'tab-me': 1 };
    var oldSwitch = window._switchTabNow;
    window._switchTabNow = function (id) {
        var r = oldSwitch.apply(this, arguments);
        var on = MAIN[id] ? id : id === 'tab-proxyinfo' ? 'tab-dashboard' : 'tab-me';
        document.querySelectorAll('.ad-nav button').forEach(function (b) {
            var a = b.dataset.tab === on; b.classList.toggle('active', a);
            if (a) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
        });
        document.body.classList.toggle('ad-home-on', id === 'tab-dashboard');
        $('ad-back').hidden = !!MAIN[id] || id === 'tab-proxyinfo';
        window.scrollTo(0, 0);
        if (id === 'tab-stats') stats();
        if (id === 'tab-servers') servers();
        if (id === 'tab-share') share();
        return r;
    };
    function share() {
        var box = $('shizuku-share-box');
        $('ad-share-none').hidden = !PC && !!box && box.style.display !== 'none';
        $('ad-share-tether').hidden = MV_NONROOT;
    }
    window.adOpen = function (id, target) {
        switchTab(id);
        if (target) setTimeout(function () { var e = $(target); if (e) e.closest('.settings-group-box').scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 80);
    };

    function clock() {
        var el = $('ad-time');
        if (state !== 'running' || !since || Date.now() < pendingUntil) { el.textContent = ''; return; }
        var s = Math.floor((Date.now() - since) / 1000), p = function (n) { return String(n).padStart(2, '0'); };
        el.textContent = p(Math.floor(s / 3600)) + ':' + p(Math.floor(s / 60) % 60) + ':' + p(s % 60);
    }
    function paint() {
        var wait = Date.now() < pendingUntil, on = state === 'running';
        var b = $('ad-power');
        b.className = 'ad-power ' + (wait ? 'wait' : on ? 'on' : 'off');
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.setAttribute('aria-label', on ? 'Tắt VPN' : 'Bật VPN');
        $('ad-state').textContent = wait ? 'Đang xử lý…' : on ? 'Đã kết nối' : 'Chưa kết nối';
        $('ad-stage').className = 'ad-stage ' + (wait ? 'wait' : on ? 'on' : 'off');
        document.body.classList.toggle('ad-on', on && !wait);
        $('ad-hint').textContent = wait ? 'Chờ một chút' : on ? 'Thời gian ' : curNode() ? TAP + ' vào nút để bật VPN' : 'Thêm link VPN để bắt đầu';
        if (!on) pingShow(null, '—');
        var n = curNode();
        $('ad-node').textContent = n ? getActiveNodeLabel() : 'Chưa chọn máy chủ';
        $('ad-node-meta').textContent = n ? 'Máy chủ hiện tại · ' + (n.protocol || '').toUpperCase() : 'Bấm Đổi để dán link VPN';
        clock(); info();
    }

    // độ trễ thật qua VPN, dùng đúng phép đo có sẵn của app
    var pinging = false, pingAt = 0;
    function pingShow(v, txt) {
        $('ad-ping').textContent = txt;
        $('ad-ping-dot').className = 'ad-dot p' + (v == null ? '' : v <= 100 ? ' good' : v <= 250 ? ' mid' : ' bad');
    }
    window.adPing = function (now) {
        if (pinging || state !== 'running' || (!now && Date.now() - pingAt < 15000)) return;
        pinging = true; pingAt = Date.now();
        if (now || $('ad-ping').textContent === '—') $('ad-ping').textContent = '…';
        var p; try { p = window.ksu && typeof ksu.latencyProbe === 'function' ? _latencyProbeKeepAlive() : _latencyProbeFresh(); } catch (e) { p = null; }
        Promise.resolve(p).then(function (v) { return v; }, function () { return null; }).then(function (v) {
            pinging = false;
            if (state !== 'running') return;
            if (v == null) pingShow(999, 'Lỗi'); else pingShow(v, Math.round(v) + ' ms');
        });
    };

    // follow the app's own status checks instead of running a second one
    var orig = window.updateStatusDisplay;
    window.updateStatusDisplay = function (done) {
        orig(function (s, errno) {
            var on = errno === 0;
            if (on && state !== 'running') { since = +localStorage.getItem('ad_since') || Date.now(); localStorage.setItem('ad_since', since); }
            if (!on) { since = 0; localStorage.removeItem('ad_since'); }
            state = on ? 'running' : 'stopped';
            if (pendingUntil && (want === null || on === want)) pendingUntil = 0;
            paint();
            if (typeof done === 'function') done(s, errno);
        });
    };
    var want = null;
    function press() {
        if (Date.now() < pendingUntil) return;
        if (state !== 'running' && !activeConfig && !advSettings.proMode) {
            showToast('Hãy thêm và chọn một link VPN trước', 'error');
            switchTab('tab-servers');
            return;
        }
        want = state !== 'running';
        pendingUntil = Date.now() + 15000;
        paint();
        setTimeout(paint, 15100);
        toggleService(want ? 'start' : 'stop');
    }
    // Thêm link bằng đúng bộ nhập của app; nếu chưa chọn máy chủ nào thì mời chọn luôn cái vừa thêm
    function addText(text) {
        text = (text || '').trim();
        if (!text) { showToast('Chưa có link. Hãy sao chép link VPN trước', 'error'); $('ad-manual').open = true; return false; }
        if (!/[a-z0-9]+:\/\//i.test(text)) { showToast('Nội dung vừa dán không phải link VPN', 'error'); $('ad-manual').open = true; return false; }
        var before = {};
        Object.keys(profiles).forEach(function (c) { (profiles[c].nodes || []).forEach(function (n) { before[c + ':' + n.id] = 1; }); });
        importFromText(text);
        setTimeout(function () {
            var fresh = [];
            Object.keys(profiles).forEach(function (c) { (profiles[c].nodes || []).forEach(function (n) { if (!before[c + ':' + n.id]) fresh.push([c, n.id]); }); });
            if (fresh.length) showToast('Đã thêm ' + fresh.length + ' máy chủ', 'success');
            if (fresh.length && !activeConfig) selectNode(fresh[0][0], fresh[0][1]);
        }, 400);
        return true;
    }
    window.adAddLink = async function () {
        var text = '';
        try { text = await navigator.clipboard.readText(); } catch (e) { /* manual box opens below */ }
        addText(text);
    };
    window.adAddManual = function () { if (addText($('ad-link').value)) { $('ad-link').value = ''; $('ad-manual').open = false; } };

    document.addEventListener('DOMContentLoaded', init);
    if (document.readyState !== 'loading') init();
    var ready = false;
    function init() {
        if (ready) return; ready = true;
        $('ad-power').addEventListener('click', press);
        // the language picker moves from the header to App settings
        var lang = document.querySelector('.lang-switcher'), first = document.querySelector('#tab-appsettings .settings-group-box');
        if (lang && first) {
            var row = document.createElement('div'); row.className = 'setting-item-row';
            var l = document.createElement('label'); l.textContent = 'Ngôn ngữ / Language'; l.htmlFor = 'lang-select';
            row.append(l, lang); first.append(row);
        }
        // the sharing box lives in its own tab now; its ids and handlers stay the same
        var sb = $('shizuku-share-box'); if (sb) $('ad-share-slot').append(sb);
        document.body.classList.add('ad-home-on');
        if (PC) pc();
        var nt = $('ad-notif'), kk = window.ksu;
        if (kk && typeof kk.setNotifTraffic === 'function') {
            try { nt.checked = !!kk.getNotifTraffic(); } catch (e) { /* keep off */ }
            nt.onchange = function () { kk.setNotifTraffic(nt.checked); };
        } else $('ad-notif-row').hidden = true;
        if (!kk || typeof kk.openVpnSettings !== 'function' || !MV_NONROOT) $('ad-always').hidden = true;
        servers(); paint(); usage(); drawLive();
        setInterval(poll, 1000);
        setInterval(function () { if (onHome()) { paint(); if (tab() === 'tab-dashboard') adPing(false); } }, 1000);
    }
    // Bản Windows: bỏ các mục chỉ Android mới có, đổi câu chữ và hình cho máy tính
    function pc() {
        document.body.classList.add('ad-pc');
        document.querySelectorAll('.ad-row[onclick*="tab-access"]').forEach(function (b) { b.classList.add('ad-noPc'); });
        $('ad-st-pick').textContent = 'Bấm vào cột để xem chi tiết';
        $('ad-share-none').textContent = 'Bản máy tính chưa phát wifi qua VPN được. Có thể chia sẻ bằng proxy bên dưới.';
        document.querySelector('#tab-me .ad-row[onclick*="tab-network"] small').textContent = 'Chọn card mạng, IPv6';
        document.querySelector('.ad-path .ad-end svg').innerHTML = '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>';
    }
    window.adDebug = { nav: function (id) { switchTab(id); }, set: function (s, d) { state = s; since = Date.now() - 754000; if (d) store = d.store, hist = d.hist; paint(); usage(); drawLive(); if (d) speed(d.hist[59].d, d.hist[59].u); } };
})();
