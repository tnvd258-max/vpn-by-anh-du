// VPN by Anh Du: home screen (round power button, live speed, usage history).
// Interface only: it calls the app's own toggleService / updateStatusDisplay and reads the counters the app exposes.
(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    var PC = !!(window.MV_REMOTE && MV_REMOTE.info && MV_REMOTE.info.platform === 'pc'), TAP = PC ? 'Bấm' : 'Chạm';   // bản Windows
    var KEY = 'ad_usage_v2', KEEP_DAYS = 400;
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
    // cho bản lưu tài khoản (acct.js): gộp theo ngày, lấy số lớn hơn nên không cộng trùng
    window.adUsage = {
        get: function () { return JSON.parse(JSON.stringify(store.days)); },
        merge: function (days, add) {
            if (!days || typeof days !== 'object') return;
            Object.keys(days).forEach(function (k) {
                var v = days[k], c = store.days[k];
                if (!/^\d{4}-\d\d-\d\d$/.test(k) || !v || !(v.d >= 0) || !(v.u >= 0)) return;
                if (c && add) {
                    c.d += v.d; c.u += v.u; c.h = c.h || {};
                    Object.keys(v.h || {}).forEach(function (h) { c.h[h] = (c.h[h] || 0) + v.h[h]; });
                } else if (!c || v.d + v.u > c.d + c.u) store.days[k] = v;
            });
            save();
        }
    };
    // rx = down, tx = up. Android adds up everything that ever crossed "tun0" since the phone booted, other VPN apps
    // included, so the first reading (ever, and after each connect seen here) is only a starting point, never usage.
    var offSeen = false, rebase = false;
    // Counters of the tunnel include whatever another VPN app sent through it while this app was closed. c.uidRx / c.uidTx
    // are what this app itself moved on the real network, so usage never grows by more than that ("spare" absorbs the lag
    // between the two counters). Without them (root mode, old hosts) the tunnel counter is used alone.
    var SPARE = 16e6;
    function fair(tun, own, b, k) {
        var have = own + (b['s' + k] || 0), need = tun + (b['p' + k] || 0), take = Math.min(have, need);
        return { take: take, s: Math.min(SPARE, have - take), p: Math.min(SPARE, need - take) };
    }
    function record(c) {
        var rx = c.rx, tx = c.tx, now = Date.now(), b = store.base, own = c.uidRx >= 0 && c.uidTx >= 0 && c.uidRx + c.uidTx > 0;
        var nb = { rx: rx, tx: tx, t: now, i: c.iface || '' }; if (own) { nb.ar = c.uidRx; nb.at = c.uidTx; }
        if (!b || rebase || own !== (b.ar !== undefined)) { rebase = false; store.base = nb; save(); return; }
        var same = rx >= b.rx && tx >= b.tx && nb.i === (b.i || '');
        var dr = same ? rx - b.rx : own ? rx : 0, dt = same ? tx - b.tx : own ? tx : 0;
        if (own) {
            var up = c.uidRx >= b.ar && c.uidTx >= b.at, r = fair(dr, up ? c.uidRx - b.ar : c.uidRx, b, 'r'), t0 = fair(dt, up ? c.uidTx - b.at : c.uidTx, b, 't');
            dr = r.take; dt = t0.take; nb.sr = r.s; nb.pr = r.p; nb.st = t0.s; nb.pt = t0.p;
        }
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
        store.base = nb;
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
            record(c);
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
    function days() { return window.adStatDays ? adStatDays(store.days) : store.days; }      // acct.js: chọn xem máy nào
    window.adStats = function () { usage(); };
    function dayItem(d, today) {
        var v = days()[dayKey(d)] || { d: 0, u: 0 }, name = d.getDate() + '/' + (d.getMonth() + 1);
        return { name: name, short: name, now: today, d: v.d, u: v.u, sum: v.d + v.u };
    }
    // Đặt lại lưu lượng hôm nay của riêng máy này. Bỏ mốc cũ để phần đã đếm không bị cộng lại ở lần đọc sau.
    window.adResetToday = async function () {
        if (!await showConfirm('Đặt lại lưu lượng hôm nay của máy này về 0? Tổng tuần và tháng cũng trừ phần hôm nay. Không lấy lại được.', { okText: 'Đặt lại' })) return;
        delete store.days[dayKey(new Date())]; store.base = null; save(); stats();
        $('ad-st-pick').textContent = TAP + ' vào cột để xem chi tiết';
        showToast('Đã đặt lại lưu lượng hôm nay', 'success');
    };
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
            var v = days()[dayKey(now)] || { d: 0, u: 0 }; d = v.d; u = v.u; sparse = 4;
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
        $('ad-st-reset').hidden = !(sum > 0 && period === 'day' && days() === store.days);      // chỉ số của chính máy này, trong mục Hôm nay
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
        var u = n && nowNode(); $('ad-st-node').textContent = u ? u.name : n ? getActiveNodeLabel() : 'Chưa chọn';
        $('ad-st-proto').textContent = n ? (n.protocol || '').toUpperCase() : '—';
    }

    // ---- Máy chủ
    var group = '', filter = 'all';
    function nodeCount() { return Object.keys(profiles).reduce(function (a, c) { return a + ((profiles[c].nodes || []).length); }, 0); }
    function ms(r) { var m = r && /(\d+)\s*ms/i.exec(r.text); return m ? +m[1] : null; }
    function servers() {
        var box = $('ad-sv-list'); if (!box) return;
        var cats = Object.keys(profiles);
        if (group && cats.indexOf(group) < 0) group = '';
        $('ad-sv-sub').textContent = (state === 'running' ? 'Đã kết nối' : 'Chưa kết nối') + ' · ' + nodeCount() + ' máy chủ';
        var seg = $('ad-sv-groups'); seg.textContent = ''; seg.hidden = cats.length < 2;
        [''].concat(cats).forEach(function (c) {
            var b = document.createElement('button'); b.type = 'button'; b.textContent = c || 'Tất cả nhóm'; b.className = c === group ? 'active' : '';
            b.onclick = function () { group = c; servers(); }; seg.append(b);
        });
        ['all', 'fast', 'none', 'dead'].forEach(function (f) { $('ad-f-' + f).classList.toggle('active', f === filter); });
        box.textContent = '';
        cats.forEach(function (c) {
            if (group && c !== group) return;
            (profiles[c].nodes || []).forEach(function (n) {
                var r = _probeResults.get(_pingKey(c, n.id)), v = ms(r), h = r && health.get(_pingKey(c, n.id)), dead = !!h && h.r === r && !h.ok, live = !!h && h.r === r && h.ok;
                var o = seen(n.rawUri); if (o && !o.now && r) o = null; if (o) { dead = !o.ok; live = o.ok; v = o.ok ? o.ms : null; }
                if (filter === 'fast' && !(v !== null && v <= 150)) return;
                if (filter === 'none' && (v !== null || dead)) return;
                if (filter === 'dead' && !dead) return;
                var sel = activeConfig === c + ':' + n.id, b = document.createElement('button'), t = document.createElement('span'), nm = document.createElement('b'), mt = document.createElement('small'), p = document.createElement('em');
                b.type = 'button'; b.className = 'ad-node-card' + (sel ? ' sel' : ''); b.setAttribute('aria-pressed', sel);
                if (!_isGroupNode(n)) b.append(_mkFlagImg(n));
                nm.textContent = n.name || n.address;
                mt.textContent = (o && o.now ? 'Đang dùng · ' : sel ? 'Đang chọn · ' : '') + (n.protocol || '').toUpperCase() + (_isGroupNode(n) || n.protocol === 'chain' ? '' : ' · ' + (c === window.adShared ? 'Được chia sẻ' : n.address));
                t.append(nm, mt);
                p.textContent = dead ? 'Die' : o ? o.ms + 'ms' : r ? r.text : '— ms'; if (o) p.style.color = dead ? PING_RED : PING_GREEN; else if (r) p.style.color = r.color; if (live || dead) p.className = live ? 'live' : 'dead';
                b.append(t, p);
                b.onclick = function () { if (!sel) selectNode(c, n.id); };
                var wrap = document.createElement('div'); wrap.className = 'ad-node-wrap'; wrap.append(b);
                if (c !== window.adShared && n.rawUri && !_isGroupNode(n) && n.protocol !== 'chain') {
                    var q = document.createElement('button'); q.type = 'button'; q.className = 'ad-qrbtn'; q.innerHTML = $('ad-scan-open').querySelector('svg').outerHTML;
                    q.setAttribute('aria-label', 'Tạo mã QR cho ' + (n.name || n.address)); q.onclick = function () { adShowQr(c, n.id); }; wrap.append(q); b.classList.add('hasqr');
                }
                box.append(wrap);
            });
        });
        autoText();
        if (!box.childNodes.length) {
            var e = document.createElement('p'); e.className = 'ad-none';
            e.textContent = nodeCount() ? 'Không có máy chủ nào khớp bộ lọc.' : 'Chưa có máy chủ. Dán link VPN hoặc quét mã QR để thêm.';
            box.append(e);
        }
    }
    window.adFilter = function (f) { filter = f; servers(); };
    window.adPingAll = function () {
        var c = Object.keys(profiles).filter(function (x) { return (!group || x === group) && (profiles[x].nodes || []).length; });
        if (!c.length) return showToast('Chưa có máy chủ để kiểm tra', 'error');
        c.forEach(function (x) { runCategoryTest(null, x, 'tcp'); });
    };
    // Sống / die: đi thật qua từng máy chủ ra Internet (phép đo HTTP có sẵn của app), không chỉ gõ cửa cổng.
    var health = new Map(), checking = false;
    window.adCheckAll = async function () {
        if (checking) return;
        var list = [], done = 0, btn = $('ad-check-t'), old = btn.textContent;
        Object.keys(profiles).forEach(function (c) { if (!group || c === group) (profiles[c].nodes || []).forEach(function (n) { if (!_isGroupNode(n)) list.push({ c: c, n: n }); }); });
        if (!list.length) return showToast('Chưa có máy chủ để kiểm tra', 'error');
        checking = true; $('ad-check').disabled = true; btn.textContent = 'Đang kiểm tra 0/' + list.length;
        try {
            await parallelWithLimit(list, NODE_TEST_CONCURRENCY, async function (x) {
                var k = _pingKey(x.c, x.n.id);
                await _execNodeProbe(x.n, x.c, 'http', { fallback: true });
                x.r = _probeResults.get(k); x.ok = ms(x.r) !== null;
                if (x.ok) health.set(k, { r: x.r, ok: true });
                btn.textContent = 'Đang kiểm tra ' + (++done) + '/' + list.length; later();
            });
            var ok = list.filter(function (x) { return x.ok; }).length, net = ok > 0;
            if (!net) { try { net = (await httpRequest({ url: DELAY_TEST_URL, failOnError: false, timeoutMs: 6000 })).status > 0; } catch (e) { net = false; } }
            if (!net) return showToast('Không máy chủ nào phản hồi và máy đang không vào được mạng. Kiểm tra mạng rồi thử lại.', 'error');
            list.forEach(function (x) { if (!x.ok) health.set(_pingKey(x.c, x.n.id), { r: x.r, ok: false }); });
            var cur = list.find(function (x) { return !x.ok && activeConfig === x.c + ':' + x.n.id; });
            showToast(ok + '/' + list.length + ' máy chủ còn sống' + (cur ? '. Máy chủ đang chọn đã die, hãy đổi máy khác' : ''), ok === list.length ? 'success' : 'info');
        } finally { checking = false; $('ad-check').disabled = false; btn.textContent = old; later(); }
    };
    // ---- Tự chuyển server khi die. Lõi Xray giữ sẵn mọi server trong một cấu hình, tự đo mỗi 10 giây (20 giây khi trông trên 5 server, cho đỡ tốn) và gửi kết nối mới
    // qua server sống đầu tiên trong danh sách (server đang chọn đứng đầu), nên chạy cả khi app đã đóng và VPN không phải tắt.
    // Tất cả cùng die: vẫn giữ VPN, vẫn đo tiếp, server nào sống lại là dùng ngay.
    var AKEY = 'ad_auto_v1', CAP = 10, auto = { on: false, list: [], n: 0 }, obs = null, obsBusy = false, obsAt = 0, lastNow = '', fitTm = 0;
    try { var as = JSON.parse(localStorage.getItem(AKEY)); if (as && Array.isArray(as.list)) auto = { on: !!as.on, list: as.list, n: as.n || 0 }; } catch (e) { /* chưa dùng lần nào */ }
    function keepAuto() { try { localStorage.setItem(AKEY, JSON.stringify(auto)); } catch (e) { /* đầy bộ nhớ */ } }
    function pool() {
        var r = [], had = {};
        Object.keys(profiles).forEach(function (c) { (profiles[c].nodes || []).forEach(function (n) {
            if (!n.rawUri || _isGroupNode(n) || had[n.rawUri]) return; had[n.rawUri] = 1;
            var k = _pingKey(c, n.id), p = _probeResults.get(k), h = health.get(k);
            r.push({ u: n.rawUri, c: c, n: n, v: h && h.r === p && !h.ok ? 1e9 : ms(p) === null ? 1e6 : ms(p) });
        }); });
        return r;
    }
    function fits(raw, all) {
        var has = {}; all.forEach(function (x) { has[x.u] = 1; });
        return auto.list[0] === raw && auto.list.every(function (u) { return has[u]; }) && (auto.list.length >= CAP || auto.n === all.length);
    }
    window.adAutoUris = function (raw) {
        if (!auto.on || advSettings.proMode || !raw) return null;
        var all = pool(); if (all.length < 2 || !all.some(function (x) { return x.u === raw; })) return null;
        if (!fits(raw, all)) {
            var cat = all.find(function (x) { return x.u === raw; }).c, list = [];
            all.sort(function (a, b) { return (b.u === raw) - (a.u === raw) || a.v - b.v || (b.c === cat) - (a.c === cat); });
            for (var i = 0; i < all.length && list.length < CAP; i++) if (_nodeUriToTaggedOutbounds(all[i].u, 'x', 'y', {})) list.push(all[i].u);
            auto.list = list; auto.n = all.length; keepAuto();
        }
        obs = null; lastNow = '';
        return auto.list.length > 1 && auto.list[0] === raw ? auto.list : null;
    };
    function api() { return { ip: SOCKS_TEST_ADDR === '127.17.1.4' ? '127.17.1.5' : '127.17.1.4', port: SOCKS_TEST_PORT }; }
    window.adAutoTune = function (text) {
        var c = JSON.parse(text); if (c.error) return text;
        if (c.observatory) { c.observatory.probeInterval = auto.list.length > 5 ? '20s' : '10s'; c.observatory.probeUrl = 'http://www.gstatic.com/generate_204'; }
        // luật cuối: thứ gì chưa khớp luật nào (truy vấn DNS của lõi) cũng đi qua server sống, không rơi về server đang chọn
        if (c.routing && c.routing.balancers) c.routing.rules.push({ type: 'field', network: 'tcp,udp', balancerTag: 'pgb-auto' });
        c.api = { tag: 'api', listen: api().ip + ':' + api().port, services: ['ObservatoryService'] };      // chỉ để app đọc server nào sống
        return JSON.stringify(c);
    };
    // server bị thu hồi khi đang dùng: có server khác thì chuyển sang, khỏi tắt VPN
    window.adAutoNext = function () {
        if (!auto.on || advSettings.proMode) return null;
        var all = pool().sort(function (a, b) { var x = seen(a.u), y = seen(b.u); return (y ? y.ok : 0) - (x ? x.ok : 0) || a.v - b.v; });
        return all.length ? all[0].c + ':' + all[0].n.id : null;
    };
    // Thiết lập "Áp dụng proxy theo mạng": đang ở mạng không chọn thì lưu lượng đi thẳng, server sống hay die không liên quan
    function offNet() {
        var t = (navigator.connection || {}).type, m = +advSettings.networkMode || 0;
        return state !== 'running' ? '' : m === 2 && t === 'wifi' ? 'Đang dùng Wi-Fi, không đi qua VPN' : m === 1 && t === 'cellular' ? 'Đang dùng dữ liệu di động, không đi qua VPN' : '';
    }
    function seen(u) { return !offNet() && auto.on && state === 'running' && obs && obs[u] || null; }
    function fit() {        // thêm / xóa server khi đang bật: nạp lại danh sách
        clearTimeout(fitTm); if (!auto.on) return;
        fitTm = setTimeout(function () {
            var n = curNode(); if (!n || _isGroupNode(n) || advSettings.proMode || extState().active) return;
            var all = pool(); if (!fits(n.rawUri, all) && (all.length > 1 || auto.list.length > 1)) { if (all.length < 2) { auto.list = [n.rawUri]; auto.n = all.length; keepAuto(); } applyActiveConfig(); }
        }, 1500);
    }
    function autoText() {
        var b = $('ad-auto'), e = $('ad-auto-t'); if (!b) return; b.checked = auto.on;
        var now = nowNode(), n = curNode(), off = offNet(), none = auto.on && state === 'running' && obs && !now;
        e.textContent = !auto.on ? 'Server đang chọn die thì tự dùng server khác còn sống' : off ? off : none ? 'Mọi server đang die. VPN vẫn bật, server nào sống lại là tự dùng ngay'
            : now && n && now.rawUri !== n.rawUri ? 'Đã chuyển sang ' + now.name + ' vì server đang chọn bị die' : 'Đang bật · server đang dùng die thì mới tìm server khác';
    }
    function nowNode() {
        var u = !offNet() && auto.on && state === 'running' && obs && auto.list.find(function (x) { return obs[x] && obs[x].ok; }); if (!u) return null;
        var p = pool().find(function (x) { return x.u === u; }); return p ? { name: p.n.name || p.n.address, rawUri: u, protocol: p.n.protocol } : null;
    }
    async function watch() {
        if (!auto.on || state !== 'running' || document.hidden || obsBusy || auto.list.length < 2 || Date.now() - obsAt < 8000 || !(onHome() || tab() === 'tab-servers')) return;
        obsBusy = true; obsAt = Date.now(); var list = auto.list;
        try {
            var out = await execShellAsync('timeout 4 ' + shQuote(MODDIR + '/bin/xhuskydg_helper') + ' obsprobe ' + api().ip + ':' + api().port + ' 2000 pg-auto-0- 2>/dev/null'), got = {}, any = false;
            String(out || '').split('\n').forEach(function (l) { var f = l.trim().split('\t'), m = /^pg-auto-(\d+)-$/.exec(f[0]); if (m && list[m[1]]) { any = true; got[list[m[1]]] = { ok: f[1] === '1', ms: Math.max(1, +f[2] || 1) }; } });
            if (!any || list !== auto.list) return;
            obs = got; var now = nowNode(); if (now) got[now.rawUri].now = true;
            if (now && lastNow && lastNow !== now.rawUri) showToast('Đã tự chuyển sang server ' + now.name, 'success');
            if (now) lastNow = now.rawUri;
            later(); paint();
        } catch (e) { /* lần sau đo lại */ } finally { obsBusy = false; }
    }
    // nhịp chỉ chạy khi app đang hiện trên màn hình, tắt màn hình là dừng hẳn cho đỡ pin
    window.adTick = window.adTick || function (f, ms) {
        var id = 0;
        function set() { if (document.hidden) { clearInterval(id); id = 0; } else if (!id) id = setInterval(f, ms); }
        document.addEventListener('visibilitychange', set); set();
    };
    adTick(watch, 2000);
    window.adAuto = async function (on) {
        if (on) {
            var all = pool(), cur = curNode(), plain = function (u) { return isPlainVlessUri(u) || isPlainTrojanUri(u); };
            var bad = advSettings.proMode ? 'Đang dùng chế độ chuyên nghiệp nên không bật được' : all.length < 2 ? 'Cần ít nhất 2 server mới tự chuyển được' : '';
            if (bad) { autoText(); return showToast(bad, 'error'); }
            var k = all.filter(function (x) { return plain(x.u); }).length;
            if (k && !(cur && plain(cur.rawUri)) && !await showConfirm('Có ' + k + ' server không mã hóa dữ liệu. Tự chuyển có thể dùng cả các server đó. Vẫn bật?', { okText: 'Bật' })) { autoText(); return; }
        }
        auto.on = on; auto.list = []; auto.n = 0; obs = null; lastNow = ''; keepAuto(); autoText(); later();
        if (curNode()) applyActiveConfig();
        showToast(on ? 'Đã bật tự chuyển server' : 'Đã tắt tự chuyển server', 'success');
    };
    window.adUpdateSubs = function () {
        var c = Object.keys(profiles).filter(function (x) { return (!group || x === group) && profiles[x].url; });
        if (!c.length) return showToast('Chưa có nhóm nào dùng link đăng ký', 'info');
        c.forEach(reloadCategory);
    };
    var oldRender = window.renderProfiles, oldPing = window._setPingResult, svTimer = 0;
    function later() { clearTimeout(svTimer); svTimer = setTimeout(servers, 60); }
    window.renderProfiles = function () { var r = oldRender.apply(this, arguments); later(); paint(); fit(); return r; };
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
        if (id === 'tab-stats') { stats(); if (window.adStatOpen) adStatOpen(); }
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
        $('ad-power-t').textContent = wait ? 'Đang xử lý…' : on ? 'Ngắt kết nối' : 'Kết nối';
        $('ad-state').textContent = wait ? 'Đang xử lý…' : on ? 'Đã kết nối' : 'Chưa kết nối';
        $('ad-stage').className = 'ad-stage ' + (wait ? 'wait' : on ? 'on' : 'off');
        document.body.classList.toggle('ad-on', on && !wait);
        $('ad-hint').textContent = wait ? 'Chờ một chút' : on ? 'Thời gian ' : curNode() ? 'Sẵn sàng kết nối' : 'Thêm link VPN để bắt đầu';
        if (!on) pingShow(null, '—');
        var n = curNode();
        var using = n && nowNode(), moved = using && using.rawUri !== n.rawUri, off = n && offNet(), none = n && auto.on && state === 'running' && obs && !using;
        $('ad-node').textContent = moved ? using.name : n ? getActiveNodeLabel() : 'Chưa chọn máy chủ';
        $('ad-node-meta').textContent = off ? off : moved ? 'Tự chuyển vì ' + getActiveNodeLabel() + ' die' : none ? 'Mọi server đang die, app vẫn đang thử lại' : n ? 'Máy chủ hiện tại · ' + (n.protocol || '').toUpperCase() : 'Bấm Đổi để dán link VPN';
        clock(); info(); globeTick();
    }

    // Quả địa cầu chấm: đất liền từ Natural Earth (public domain), mỗi bit là một điểm trên lưới 4 độ.
    // Chỉ xoay khi đang bật VPN và đang xem Trang chủ, lúc khác đứng yên để đỡ pin.
    var LAND = '0b400cc14016e03d2ff306dff1fcb07fffe6fc8013fffa01f9801ffff9003ff80dfffff0001ffa01fffffe0000ffc00267fffc00007fe0018fdfffc00001ff8000c1ffff0800003f80007d3ffff0000000e00007ffffffe0000000c00007fffcffe0000000180000fffbc73800000000380003ffee0c3000000000080007fff008100000000001e001fffc00208000000000fe0003fe000080000000007f8000ff000274000000001ffc003f8000447000000007ff000fe000081c00000001ff0007e000000000000001ff000fe80001d000000003fc003e60001fc00000003f0003e8000ff80000001f0003c0000ff80000007c000e0000778000000e00000000018000000c000000000000000080000000001000018000000000000020000000000000000000000';
    var dots = [], lon0 = 106, gT = 0;
    (function () {
        for (var lat = 80, k = 0; lat >= -56; lat -= 4) {
            var f = lat * Math.PI / 180, n = Math.round(90 * Math.cos(f));
            for (var i = 0; i < n; i++, k++) if (parseInt(LAND[k >> 2], 16) >> (3 - (k & 3)) & 1) dots.push([Math.sin(f), Math.cos(f), (-180 + 360 * i / n) * Math.PI / 180]);
        }
    })();
    function globe() {
        var c = $('ad-globe'), w = c.clientWidth; if (!w) return;
        var px = Math.round(w * Math.min(3, window.devicePixelRatio || 1)); if (c.width !== px) c.width = c.height = px;
        var g = c.getContext('2d'), R = px / 2, on = state === 'running' && Date.now() >= pendingUntil, dark = document.documentElement.dataset.theme === 'dark';
        var a = g.createRadialGradient(R * .68, R * .55, R * .05, R, R, R);
        (on ? ['#5cc8ff', '#4b6bf2', '#5b2bc4'] : dark ? ['#4a578f', '#2b3768', '#1a2350'] : ['#eaf1ff', '#b9c9ef', '#8b9dd0']).forEach(function (x, i) { a.addColorStop([0, .55, 1][i], x); });
        g.clearRect(0, 0, px, px); g.fillStyle = a; g.beginPath(); g.arc(R, R, R - 1, 0, 7); g.fill();
        var t = 14 * Math.PI / 180, st = Math.sin(t), ct = Math.cos(t), l0 = lon0 * Math.PI / 180;
        g.fillStyle = on || dark ? '#fff' : '#3f51a3';
        dots.forEach(function (d) {
            var cl = Math.cos(d[2] - l0), z = st * d[0] + ct * d[1] * cl; if (z <= .04) return;
            var x = d[1] * Math.sin(d[2] - l0), y = ct * d[0] - st * d[1] * cl;
            g.globalAlpha = (on ? .95 : dark ? .6 : .8) * Math.min(1, .25 + z); g.beginPath(); g.arc(R + x * R * .96, R - y * R * .96, R * (.012 + .014 * z), 0, 7); g.fill();
        });
        g.globalAlpha = 1;
    }
    var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    function spin(now) {
        var go = !still && state === 'running' && !document.hidden && tab() === 'tab-dashboard';
        if (go) { requestAnimationFrame(spin); if (now - gT > 48) { lon0 = (lon0 - Math.min(200, now - gT) * .009) % 360; gT = now; globe(); } }
        else spinning = false;
    }
    var spinning = false;
    function globeTick() { if (!spinning) { globe(); if (!still && state === 'running') { spinning = true; gT = performance.now(); requestAnimationFrame(spin); } } }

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
            if (on && offSeen) { rebase = true; offSeen = false; }
            if (!on) { offSeen = true; since = 0; localStorage.removeItem('ad_since'); }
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
    window.adAddText = addText;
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
        updateRow();
        servers(); paint(); usage(); drawLive();
        adTick(poll, 1000);
        keepRow(); adTick(keepAsk, 10000);
        document.addEventListener('visibilitychange', function () { if (!document.hidden) keepRow(); });
        adTick(function () { if (onHome()) { paint(); if (tab() === 'tab-dashboard') adPing(false); } }, 1000);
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
    // Mục "Kiểm tra bản cập nhật": bấm hộ nút kiểm tra có sẵn của app và hiện lại trạng thái của nó
    window.adUpdate = function () { var b = $('btn-update-check'); if (b && !b.disabled) b.click(); };
    // Vuốt app khỏi đa nhiệm mà VPN vẫn chạy: máy phải cho app chạy nền, Xiaomi còn cần bật Tự khởi chạy
    function keepInfo() {
        var k = window.ksu;
        if (!k || !MV_NONROOT || typeof k.keepAliveInfo !== 'function') return null;
        try { return JSON.parse(k.keepAliveInfo()); } catch (e) { return null; }
    }
    window.adKeepOpen = function () {
        var i = keepInfo(); if (!i) return;
        if (i.battery && i.xiaomi && i.autostart !== 1) showToast('Tìm VPN by Anh Du trong danh sách rồi bật lên', 'info');
        ksu.keepAliveOpen();
    };
    function keepRow() {
        var i = keepInfo(), r = $('ad-keep');
        r.hidden = !i; if (!i) return;
        r.querySelector('small').textContent = !i.battery ? 'Bấm để cho phép app chạy nền'
            : i.autostart === 1 ? 'Đã bật, vuốt app đi VPN vẫn chạy'
            : i.autostart === 0 ? 'Bấm để bật Tự khởi chạy cho app' : 'Kiểm tra app đã bật Tự khởi chạy chưa';
    }
    // Nhắc đúng một lần, khi VPN đang chạy mà máy còn chặn
    var keepAsking = false;
    async function keepAsk() {
        if (keepAsking || state !== 'running' || !onHome() || tab() !== 'tab-dashboard') return;
        try { if (localStorage.getItem('ad_keep_asked')) return; } catch (e) { return; }
        var i = keepInfo(); if (!i || !i.battery || i.autostart !== 0) return;
        keepAsking = true;
        try { localStorage.setItem('ad_keep_asked', '1'); } catch (e) { /* hỏi lại lần sau */ }
        if (await showConfirm('Máy này sẽ tắt VPN khi vuốt app khỏi đa nhiệm. Bật Tự khởi chạy cho VPN by Anh Du để VPN chạy tiếp?', { okText: 'Mở cài đặt' })) adKeepOpen();
    }
    function updateRow() {
        var row = $('ad-upd'), st = $('app-update-status');
        if (!window.ksu || typeof window.ksu.checkUpdate !== 'function' || !st) { row.hidden = true; return; }
        var small = row.querySelector('small'), copy = function () { if (st.textContent) small.textContent = st.textContent; };
        new MutationObserver(copy).observe(st, { childList: true, characterData: true, subtree: true });
        copy();
    }
    // ---- Lời chào: mỗi lần mở hẳn app, và lần đầu sau 0 giờ. Thu về đa nhiệm rồi quay lại thì không hiện.
    var HKEY = 'ad_hi_day', hiDay = '', HI = [
        [5, 'sang', 'Chào buổi sáng!', ['Chúc bạn một ngày nhiều năng lượng, mạng mượt từ sáng tới tối.', 'Cà phê xong chưa? Bật lên là chạy, chúc bạn một ngày suôn sẻ.']],
        [11, 'trua', 'Chào buổi trưa!', ['Nghỉ tay ăn trưa thôi. Xem phim, lướt mạng thoải mái nhé, chúc bạn dùng vui vẻ.', 'Nhớ ăn trưa đúng giờ. Chuyện mạng cứ để app lo.']],
        [14, 'chieu', 'Chào buổi chiều!', ['Cố thêm chút nữa là hết ngày rồi. Chúc bạn dùng vui vẻ.', 'Chúc bạn buổi chiều nhẹ nhàng, mạng nhanh, việc cũng nhanh.']],
        [18, 'toi', 'Chào buổi tối!', ['Hôm nay vất vả rồi. Thư giãn đi, chúc bạn dùng vui vẻ.', 'Phim hay, game mượt, mạng ổn. Chúc bạn một buổi tối thật vui.']],
        [22, 'dem', 'Khuya rồi đó!', ['Dùng xong nhớ nghỉ sớm nhé. Chúc bạn ngủ ngon.', 'Lướt thêm chút cũng được, nhưng đừng thức khuya quá nha.']]
    ];
    function hello(d) {
        var h = d.getHours(), x = HI[4]; HI.forEach(function (y) { if (h >= y[0]) x = y; });
        if (d.getDate() === 1 && d.getMonth() === 0) return [h < 5 || h >= 18 ? 'dem' : x[1], 'Chúc mừng năm mới!', 'Cảm ơn bạn đã dùng app. Chúc bạn năm ' + d.getFullYear() + ' thật nhiều sức khỏe, niềm vui và mạng lúc nào cũng mượt.'];
        if (h < 5) return ['dem', 'Ngày mới rồi!', 'Cảm ơn bạn đã ghé lại. Chúc bạn một ngày mới thật vui, mạng lúc nào cũng mượt.'];
        return [x[1], x[2], x[3][Math.floor(Math.random() * x[3].length)]];
    }
    // Câu riêng do quản trị viết (lưu sẵn trên máy, mất mạng vẫn dùng được); không có câu nào đúng ngày thì lời mặc định
    var HLIST = 'ad_hi_rieng', hiOwn = [], hiGot = 0, hiAuto = false, hiWait = false;
    try { hiOwn = JSON.parse(localStorage.getItem(HLIST)) || []; } catch (e) { /* chưa có */ }
    window.adHiFetch = async function (now) {
        if (!window.adHiLoad || !now && Date.now() - hiGot < 36e5) return; hiGot = Date.now();
        try {
            var l = await adHiLoad(); if (!Array.isArray(l)) return;
            hiOwn = l.filter(function (x) { return x && typeof x.t === 'string' && typeof x.b === 'string' && x.tu && x.den; }); localStorage.setItem(HLIST, JSON.stringify(hiOwn));
            var o = hiAuto && $('ad-hi').style.display !== 'none' && own(new Date()); if (o) { $('ad-hi-t').textContent = o.t; $('ad-hi-b').textContent = o.b; }      // mạng chậm: câu về sau khi đã hiện
        } catch (e) { hiGot = 0; /* mất mạng: dùng bản đã lưu */ }
    };
    function own(d) { var k = dayKey(d); return hiOwn.find(function (x) { return x.tu <= k && k <= x.den; }); }
    window.adHiShow = function (t, b, sky) {
        $('ad-hi-sky').className = 'ad-hisky ' + (sky || hello(new Date())[0]); $('ad-hi-t').textContent = t; $('ad-hi-b').textContent = b; $('ad-hi').style.display = 'flex'; hiAuto = false;
    };
    function hi(force) {
        var d = new Date(), k = dayKey(d); if (!force && hiDay === k) return;
        var m = hello(d), o = own(d); if (o) m = [m[0], o.t, o.b]; hiDay = k; try { localStorage.setItem(HKEY, k); } catch (e) { /* lần sau hiện lại */ }
        adHiShow(m[1], m[2], m[0]); hiAuto = true;
    }
    function hiCheck() {        // qua 0 giờ: chờ người dùng đóng hộp thoại hoặc gõ xong rồi mới hiện
        if (document.hidden || window.adGated && adGated() || hiDay === dayKey(new Date()) && !hiWait) return;
        var a = document.activeElement; if (a && /^(TEXTAREA|SELECT|INPUT)$/.test(a.tagName)) return;
        if (Array.prototype.some.call(document.querySelectorAll('.modal-overlay, .ad-ov, .modal'), function (e) { return getComputedStyle(e).display !== 'none'; })) return;
        hiWait = false; hi(true);
    }
    window.adHiAfter = function () { setTimeout(hiCheck, 900); };       // vừa đăng nhập xong
    function hiStart() {
        var close = function () { $('ad-hi').style.display = 'none'; };
        $('ad-hi-x').onclick = $('ad-hi-ok').onclick = close; $('ad-hi').onclick = function (e) { if (e.target === this) close(); };
        try { hiDay = localStorage.getItem(HKEY) || ''; } catch (e) { /* coi như ngày mới */ }
        if (!PC && window.ksu && typeof window.ksu.freshOpen === 'function' && window.ksu.freshOpen()) Promise.race([new Promise(function (r) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', r); else r(); }).then(function () { return adHiFetch(true); }), new Promise(function (r) { setTimeout(r, 1200); })]).then(function () { if (window.adGated && adGated()) hiWait = true; else hi(true); });      // chờ câu mới nhất tối đa 1,2 giây
        document.addEventListener('visibilitychange', function () { if (!document.hidden) { adHiFetch(); setTimeout(hiCheck, 1200); } });
        if (!PC) { adTick(hiCheck, 15000); adTick(adHiFetch, 6e5); setTimeout(hiCheck, 2500); }
    }
    hiStart();
    window.adDebug = { hi: hello, nav: function (id) { switchTab(id); }, set: function (s, d) { state = s; since = Date.now() - 754000; if (d) store = d.store, hist = d.hist; paint(); usage(); drawLive(); if (d) speed(d.hist[59].d, d.hist[59].u); } };
})();
