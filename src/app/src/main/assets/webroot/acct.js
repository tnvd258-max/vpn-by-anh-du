// VPN by Anh Du: tài khoản để giữ link VPN, thiết lập và thống kê khi gỡ app hoặc đổi máy.
// Mật khẩu không rời khỏi máy: từ nó sinh ra hai khóa riêng, một để đăng nhập, một để mã hóa (AES-GCM).
// Kho Supabase chỉ nhận khóa đăng nhập và dữ liệu đã mã hóa, nên chủ kho cũng không đọc được link.
(function () {
    'use strict';
    var URL_ = 'https://xmtdoumpqxrjoiatniuj.supabase.co', KEY = 'sb_publishable_kPHWHMyzVNJXBlOuMLw03w_Jdjs6OKb';
    var $ = function (id) { return document.getElementById(id); }, SK = 'ad_acct_v1', ROUNDS = 600000;
    var acc = null, token = null, refreshing = null, busy = false, isNew = false;
    try { acc = JSON.parse(localStorage.getItem(SK)); } catch (e) { /* chưa đăng nhập */ }
    function keep() { try { if (acc) localStorage.setItem(SK, JSON.stringify(acc)); else localStorage.removeItem(SK); } catch (e) { /* bộ nhớ đầy */ } }

    // ---- mã hóa
    var enc = new TextEncoder(), dec = new TextDecoder();
    function b64(u) { var s = ''; for (var i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); }
    function un64(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
    async function derive(email, pass) {
        var base = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
        var root = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('vpn-by-anh-du/v1/' + email), iterations: ROUNDS }, base, 256);
        var hk = await crypto.subtle.importKey('raw', root, 'HKDF', false, ['deriveBits']);
        async function part(label) { return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(label) }, hk, 256)); }
        return { login: b64(await part('login')), box: b64(await part('box')) };
    }
    async function pipe(u, how, Kind) { return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new Kind(how))).arrayBuffer()); }
    async function seal(text) {
        var u = enc.encode(text), z = 0;
        if (window.CompressionStream) { u = await pipe(u, 'gzip', CompressionStream); z = 1; }
        var k = await crypto.subtle.importKey('raw', un64(acc.box), 'AES-GCM', false, ['encrypt']), iv = crypto.getRandomValues(new Uint8Array(12));
        var c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, u)), out = new Uint8Array(12 + c.length);
        out.set(iv); out.set(c, 12);
        return '1.' + z + '.' + b64(out);
    }
    async function open_(s) {
        var p = String(s).split('.'); if (p[0] !== '1') throw err('Bản lưu này do bản app mới hơn tạo. Hãy cập nhật app.');
        var u = un64(p[2]), k = await crypto.subtle.importKey('raw', un64(acc.box), 'AES-GCM', false, ['decrypt']);
        var r = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, k, u.subarray(12)));
        if (p[1] === '1') r = await pipe(r, 'gzip', DecompressionStream);
        return dec.decode(r);
    }

    // ---- mạng (qua cầu HTTP của app, vì trang trong app không được tự ra mạng)
    function err(m, code) { var e = new Error(m); e.code = code; e.nice = true; return e; }
    async function call(method, path, body, bearer, extra, again) {
        var h = Object.assign({ apikey: KEY, Accept: 'application/json' }, extra || {});
        if (body !== undefined) h['Content-Type'] = 'application/json';
        if (bearer) h.Authorization = 'Bearer ' + bearer;
        var o = { url: URL_ + path, method: method, headers: h, failOnError: false, timeoutMs: 20000, maxBytes: 2097152 };
        if (body !== undefined) o.body = JSON.stringify(body);
        var socks = ''; try { socks = await _socksIfRunning(); } catch (e) { /* đi thẳng */ }
        var r = await httpRequest(socks ? Object.assign({}, o, { socks: socks }) : o);
        if (socks && !r.status) r = await httpRequest(o);
        if (!r.status) throw err('Không kết nối được máy chủ tài khoản. Kiểm tra mạng rồi thử lại.', 'net');
        var j = null; try { j = r.body ? JSON.parse(r.body) : null; } catch (e) { /* không phải JSON */ }
        if (r.status === 401 && bearer && !again) { token = null; return call(method, path, body, await auth(), extra, true); }
        if (r.status >= 400) throw nice(r.status, j || {});
        return j;
    }
    function nice(st, j) {
        var c = String(j.error_code || j.code || j.error || ''), m = String(j.msg || j.message || j.error_description || '');
        if (/invalid_credentials|invalid_grant|Invalid login/i.test(c + m)) return err('Sai email hoặc mật khẩu.', 'cred');
        if (/user_already_exists|email_exists|already registered/i.test(c + m)) return err('Email này đã có tài khoản. Hãy bấm Đăng nhập.', 'exists');
        if (/email_address_invalid|validation_failed|invalid.*email/i.test(c + m)) return err('Email không hợp lệ.', 'email');
        if (/email_not_confirmed/i.test(c)) return err('Tài khoản chưa được xác nhận.', 'confirm');
        if (st === 429) return err('Thử quá nhiều lần. Chờ vài phút rồi thử lại.', 'rate');
        if (st === 540 || st >= 500) return err('Máy chủ tài khoản đang tạm dừng. VPN vẫn dùng bình thường.', 'down');
        return err('Lỗi máy chủ tài khoản (' + st + ').', 'http' + st);
    }
    function took(s) { token = { t: s.access_token, end: Date.now() + (s.expires_in || 3600) * 1000 - 60000 }; acc.refresh = s.refresh_token; keep(); }
    async function auth() {
        if (token && Date.now() < token.end) return token.t;
        if (!refreshing) refreshing = call('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: acc.refresh }).then(took, function (e) {
            if (e.code && !/^(net|rate|down)$/.test(e.code)) { if (must) stopVpn(); shared([]); acc = null; token = null; keep(); draw(); throw err('Phiên đăng nhập đã hết. Hãy đăng nhập lại.', 'out'); }
            throw e;
        }).finally(function () { refreshing = null; });
        await refreshing;
        return token.t;
    }

    // ---- thiết bị: mã máy đã trộn với khóa riêng của tài khoản, nên kho không biết đó là máy nào
    var SC = 'Server được chia sẻ';       // nhóm do quản trị gửi: không đồng bộ, không xuất, không tạo QR
    window.adShared = SC;
    function count() { return Object.keys(profiles).reduce(function (a, c) { return c === SC ? a : a + ((profiles[c].nodes || []).length); }, 0); }
    function local(k) { var v = null; try { v = localStorage.getItem(k); if (!v) { v = b64(crypto.getRandomValues(new Uint8Array(12))); localStorage.setItem(k, v); } } catch (e) { /* bộ nhớ bị chặn */ } return v || 'x'; }
    function hash(x) { return _cyrb53(JSON.stringify(x)).toString(36); }
    async function devId() {
        if (acc.dev) return acc.dev;
        var raw = ''; try { raw = ksu.deviceId(); } catch (e) { /* bản không có cầu nối */ }
        var h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(acc.box + '|' + (raw || local('ad_dev')))));
        acc.dev = b64(h).replace(/[+\/=]/g, '').slice(0, 32); keep();
        return acc.dev;
    }
    function devName() { var n = ''; try { n = ksu.deviceName(); } catch (e) { /* như trên */ } return String(n || 'Thiết bị').slice(0, 60); }
    async function packDev() {
        var x = JSON.parse(await sioExportAll()); delete x.scopes.profiles;
        return { v: 1, n: devName(), i: local('ad_install'), s: x.scopes, f: [x.format, x.version], a: activeConfig || null, u: slim(adUsage.get()) };
    }
    function sum(u) { var n = 0; Object.keys(u || {}).forEach(function (k) { n += (u[k].d || 0) + (u[k].u || 0); }); return Math.round(n); }
    function out(m) { if (must) stopVpn(); shared([]); acc = null; token = null; devs = null; keep(); draw(); adStats(); showToast(m, 'error'); }
    // Số theo giờ chỉ cần cho hôm nay và hôm qua; bỏ phần cũ để mỗi lần gửi chỉ vài KB
    function slim(u) {
        var ks = Object.keys(u).sort(), o = {};
        ks.forEach(function (k, i) {
            var v = u[k], t = o[k] = { d: Math.round(v.d), u: Math.round(v.u) };
            if (i >= ks.length - 2 && v.h) { t.h = {}; Object.keys(v.h).forEach(function (h) { t.h[h] = Math.round(v.h[h]); }); }
        });
        return o;
    }
    // Báo mặt, kèm thiết lập và lưu lượng nếu có số mới. Trả về mốc thời gian của danh sách link trên kho.
    async function syncDev() {
        var today = dayKey(new Date()), id = await devId(), p = await packDev(), h = hash([p.n, p.i, p.s, p.a]), use = sum(p.u), first = !acc.reg, dirty = first || h !== acc.sh || use !== acc.use;
        var r = await call('POST', '/rest/v1/rpc/bao_may', { p_id: id, p_data: dirty ? await seal(JSON.stringify(p)) : null, p_moi: first, p_ten: p.n, p_ngay: today, p_hom: Math.round(used(p.u, today)), p_thang: Math.round(used(p.u, today.slice(0, 7))) }, await auth());
        if (!acc) return undefined;
        if (!r.ok) {
            if (r.day) throw err('Tài khoản đã đủ 20 thiết bị. Hãy xóa bớt trên một máy đang đăng nhập.', 'day');
            out('Máy này đã bị xóa khỏi tài khoản. Link VPN trên máy vẫn còn.'); throw err('Máy này đã bị xóa khỏi tài khoản.', 'gone');
        }
        acc.reg = true; acc.sh = h; acc.use = use; acc.qt = !!r.qt; acc.khoa = !!r.khoa; keep();
        if (r.cs !== acc.cs || (acc.sn || 0) !== ((profiles[SC] || {}).nodes || []).length) {
            var got = await call('POST', '/rest/v1/rpc/nhan_server', { p_may: id }, await auth()); if (!acc) return undefined;
            acc.sn = await shared(got || []); acc.cs = r.cs; keep();
        }
        return r.at || null;
    }

    // ---- server do quản trị gửi: kho là bản gốc, máy này chỉ làm theo
    async function shared(list) {
        var was = profiles[SC] ? profiles[SC].nodes : [], nodes = [], fresh = 0;
        list.forEach(function (x) {
            var n = null; try { n = parseProxyUri(x.link); } catch (e) { /* link hỏng */ }
            if (!n) return;
            n.id = 's' + String(x.id).replace(/[^0-9a-f]/gi, ''); n.name = x.ten;
            var o = was.find(function (y) { return y.id === n.id; }); if (!o) fresh++; else if (o.rawUri === n.rawUri && o.loc) n.loc = o.loc;
            nodes.push(n);
        });
        var lost = was.filter(function (o) { return !nodes.some(function (n) { return n.id === o.id; }); }), id = (activeConfig || '').indexOf(SC + ':') === 0 ? activeConfig.slice(SC.length + 1) : '';
        var a = id && was.find(function (n) { return n.id === id; }), b = id && nodes.find(function (n) { return n.id === id; });
        if (nodes.length) profiles[SC] = { url: null, nodes: nodes }; else delete profiles[SC];
        var next = id && !b && window.adAutoNext ? adAutoNext() : null;
        if (id && !b) { activeConfig = next; saveActiveConfig(); }
        if (was.length || nodes.length) { saveProfiles(); renderProfiles(); }
        if (id && (!b || a && a.rawUri !== b.rawUri)) updateStatusDisplay(function (s, errno) { if (errno !== 0) return; if (b || next) applyActiveConfig(); else toggleService('stop'); });
        if (lost.length) showToast(lost.length === 1 ? 'Server "' + lost[0].name + '" đã bị thu hồi' : lost.length + ' server đã bị thu hồi', 'info');
        else if (fresh) showToast(fresh === 1 ? 'Bạn vừa nhận server "' + nodes.find(function (n) { return !was.some(function (o) { return o.id === n.id; }); }).name + '"' : 'Bạn vừa nhận ' + fresh + ' server mới', 'success');
        return nodes.length;
    }

    // ---- link: gộp ba chiều (máy này, kho, lần khớp gần nhất) nên thêm ở hai máy cùng lúc không mất cái nào
    var META = ['url', 'website', 'dedup', 'insecure', 'autoupdate', 'useragent'];
    function meta(c) { return META.map(function (k) { return c[k] == null || c[k] === false ? 0 : c[k]; }); }
    function mine(n) { return n && n.id && !/^pgroup:/i.test(n.rawUri || ''); }      // nhóm tự chọn phụ thuộc thiết lập riêng của máy
    function dig(n) { return hash([n.rawUri, n.name]); }
    function index(P) {
        var b = {};
        Object.keys(P).sort().forEach(function (c) {
            if (c === SC || !P[c] || !Array.isArray(P[c].nodes)) return;
            b['c:' + c] = hash(meta(P[c]));
            if (!P[c].url) P[c].nodes.filter(mine).forEach(function (n) { b['n:' + c + '\u0001' + n.id] = dig(n); });
        });
        return b;
    }
    function same(a, b) { var k = Object.keys(a); return !!b && k.length === Object.keys(b).length && k.every(function (x) { return a[x] === b[x]; }); }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function merge(L, R, B) {
        var P = clone(L), changed = false, gone = [];
        Object.keys(R).forEach(function (c) {
            var rc = R[c]; if (!rc || !Array.isArray(rc.nodes) || c === SC || c === '__proto__' || c.indexOf(':') >= 0) return;
            if (!L[c]) { if (B['c:' + c] === undefined) { P[c] = clone(rc); changed = true; } return; }
            if (hash(meta(rc)) !== hash(meta(L[c])) && hash(meta(L[c])) === B['c:' + c]) { META.forEach(function (k) { if (rc[k] === undefined) delete P[c][k]; else P[c][k] = rc[k]; }); changed = true; }
            if (rc.url || L[c].url) return;
            var have = {}, there = {};
            L[c].nodes.forEach(function (n, i) { have[n.id] = i; });
            rc.nodes.filter(mine).forEach(function (n) {
                there[n.id] = 1; var b = B['n:' + c + '\u0001' + n.id], i = have[n.id];
                if (i === undefined) { if (b === undefined) { P[c].nodes.push(clone(n)); changed = true; } }
                else if (dig(n) !== dig(L[c].nodes[i]) && dig(L[c].nodes[i]) === b) { P[c].nodes[i] = clone(n); changed = true; }
            });
            L[c].nodes.filter(mine).forEach(function (n) { if (!there[n.id] && B['n:' + c + '\u0001' + n.id] !== undefined) gone.push({ c: c, id: n.id, n: n.name || n.address }); });
        });
        Object.keys(L).forEach(function (c) { if (!R[c] && B['c:' + c] !== undefined) gone.push({ c: c, n: 'nhóm ' + c }); });
        return { P: P, changed: changed, gone: gone };
    }
    function drop(P, gone) {
        gone.forEach(function (g) { if (!P[g.c]) return; if (g.id === undefined) delete P[g.c]; else P[g.c].nodes = P[g.c].nodes.filter(function (n) { return n.id !== g.id; }); });
    }
    function use_(P) {
        profiles = P;
        var i = (activeConfig || '').indexOf(':'), c = i > 0 && P[activeConfig.slice(0, i)];
        if (activeConfig && !(c && (c.nodes || []).some(function (n) { return n.id === activeConfig.slice(i + 1); }))) { activeConfig = null; saveActiveConfig(); }
        saveProfiles(); renderProfiles();
    }
    function links() { var P = clone(profiles); delete P[SC]; Object.keys(P).forEach(function (c) { P[c].nodes = (P[c].nodes || []).filter(mine); }); return P; }
    async function row() { var r = await call('GET', '/rest/v1/sao_luu?select=data,updated_at', undefined, await auth()); return r && r[0] || null; }
    async function put() {
        var idx = index(profiles), x = JSON.parse(await sioExportAll());
        var data = await seal(JSON.stringify({ v: 1, settings: { format: x.format, version: x.version, scopes: { profiles: { profiles: links(), activeConfig: null } } }, usage: {} }));
        if (data.length > 480000) throw err('Danh sách link quá lớn để đồng bộ.', 'big');
        var at = await call('POST', '/rest/v1/rpc/ghi_sao_luu', { p_data: data, p_truoc: acc.at || null }, await auth());
        if (!at || !acc) return false;                 // máy khác vừa ghi trước: gộp lại rồi ghi sau
        acc.at = at; acc.base = idx; acc.linked = true; acc.when = Date.now(); keep();
        return true;
    }
    function nameList(g) { return g.slice(0, 3).map(function (x) { return x.n; }).join(', ') + (g.length > 3 ? ' và ' + (g.length - 3) + ' mục khác' : ''); }
    // at: mốc trên kho nếu vừa biết, undefined nếu chưa. Trả về nội dung kho khi có đọc.
    async function syncLinks(at) {
        var seen = null;
        for (var turn = 0; turn < 5 && acc; turn++) {
            var fresh = !same(index(profiles), acc.base || null);
            if (acc.base && !fresh && (at === undefined || at === acc.at)) return seen;
            if (acc.base && fresh && (at === undefined || at === (acc.at || null))) {
                if (!count() && Object.keys(acc.base).some(function (k) { return k[0] === 'n'; })) {      // trống trơn: hỏi, để lỗi đọc file không xóa sạch máy khác
                    if (document.hidden) return seen;
                    if (!await showConfirm('Máy này không còn máy chủ nào. Xóa hết trên các máy khác và trong tài khoản luôn?', { okText: 'Xóa hết' })) { acc.base = null; acc.at = null; keep(); at = undefined; continue; }
                }
                if (await put()) return seen;
            }
            var r = await row(); if (!acc) return seen;
            if (!r) { acc.at = null; acc.base = {}; at = null; if (await put()) return seen; continue; }
            var data; try { data = JSON.parse(await open_(r.data)); } catch (e) { throw e.nice ? e : err('Không mở được dữ liệu trong tài khoản.', 'data'); }
            seen = data;
            var R = data.settings && data.settings.scopes && data.settings.scopes.profiles && data.settings.scopes.profiles.profiles || {};
            var m = merge(profiles, R, acc.base || {});
            if (m.gone.length) {
                if (document.hidden) return seen;
                var yes = await showConfirm('Máy khác đã xóa: ' + nameList(m.gone) + '. Xóa trên máy này luôn? Chọn Hủy để giữ, khi đó các máy khác cũng có lại.', { okText: 'Xóa luôn' });
                m = merge(profiles, R, acc.base || {});
                if (yes) { drop(m.P, m.gone); m.changed = true; }
            }
            if (m.changed) { use_(m.P); if (acc.base) showToast('Đã đồng bộ link từ máy khác', 'info'); }
            acc.at = r.updated_at; acc.base = index(R); acc.linked = true; acc.when = Date.now(); keep();
            at = undefined;
        }
        return seen;
    }

    // Nhịp: đổi link hay thiết lập thì gửi sau 0,8 giây; đang mở app thì 20 giây hỏi kho một lần; ẩn app thì gửi ngay.
    var loaded = false, warned = '', last = 0, tm = 0, change = 0, sent = 0, failed = 0, asking = false;
    function touch() { change++; clearTimeout(tm); tm = setTimeout(sync, 800); if (acc && acc.linked) draw(); }
    async function sync(quick) {
        if (!acc || !loaded || !URL_) return;
        if (busy) { if (!asking) { clearTimeout(tm); tm = setTimeout(sync, 700); } return; }
        busy = asking = true;
        var mark = change;
        try {
            if (quick === true && acc.reg && acc.base) await Promise.all([syncDev(), same(index(profiles), acc.base) ? null : put()]);
            else await syncLinks(await syncDev());
            if (acc) { sent = mark; failed = 0; warned = ''; acc.when = Date.now(); keep(); }
            if (acc && acc.tr && acc.tr.length) revoke();
        } catch (e) {
            failed++;
            if (/^(out|day|big|data)$/.test(e.code || '') && warned !== e.code) { warned = e.code; showToast(e.message, 'error'); }
        } finally { last = Date.now(); busy = asking = false; draw(); if (change !== mark && !failed) { clearTimeout(tm); tm = setTimeout(sync, 800); } }
    }
    function beat() {
        if (document.hidden || busy || !acc) return;
        var gap = Date.now() - last;
        if (failed ? gap > Math.min(60000, 5000 * failed) : change !== sent || gap > 20000) sync();
    }

    // ---- danh sách thiết bị
    var devs = null, devAt = 0, view = 'me';
    async function loadDevs() {
        var id = await devId(), rs = await call('GET', '/rest/v1/thiet_bi?select=id,data,ten,seen&order=seen.desc', undefined, await auth()), list = [];
        for (var i = 0; i < (rs || []).length; i++) {
            var x = rs[i], d = {}, ten = '';
            try { d = JSON.parse(await open_(x.data)); } catch (e) { /* bản app khác tạo */ }
            try { if (x.ten) ten = await open_(x.ten); } catch (e) { /* bỏ qua tên hỏng */ }
            list.push({ id: x.id, me: x.id === id, name: ten || d.n || 'Thiết bị', seen: x.seen, u: d.u || {}, d: d });
        }
        list.sort(function (a, b) { return b.me - a.me; });
        devs = list; devAt = Date.now();
        return list;
    }
    async function showDevs() {
        if (!acc || !acc.reg) return;
        try { if (Date.now() - devAt > 8000) await loadDevs(); } catch (e) { if (!devs) return; }
        drawDevs(); chips(); adStats();
    }
    function size(n) { var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return (i ? n.toFixed(n >= 100 ? 0 : 1) : Math.round(n)) + ' ' + u[i]; }
    function dayKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
    function used(u, k) { return Object.keys(u).reduce(function (a, d) { return d.indexOf(k) === 0 ? a + (u[d].d || 0) + (u[d].u || 0) : a; }, 0); }
    function ago(t) { var m = Math.floor((Date.now() - Date.parse(t)) / 60000); return m < 2 ? 'Vừa dùng' : m < 60 ? 'Dùng ' + m + ' phút trước' : m < 1440 ? 'Dùng ' + Math.floor(m / 60) + ' giờ trước' : 'Dùng ' + Math.floor(m / 1440) + ' ngày trước'; }
    function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
    function drawDevs() {
        var box = $('ad-dev-list'); if (!box) return;
        box.textContent = '';
        if (!acc || !devs) { box.append(el('p', '', acc ? 'Đang tải danh sách máy…' : '')); return; }
        $('ad-dev-n').textContent = 'Thiết bị (' + devs.length + ')';
        var now = new Date(), day = dayKey(now), mon = day.slice(0, 7);
        devs.forEach(function (d) {
            var u = d.me ? adUsage.get() : d.u, it = el('div', 'ad-dev' + (d.me ? ' me' : '')), a = el('div', 'ad-devact');
            it.append(el('b', '', d.name), el('small', '', d.me ? 'Máy này' : ago(d.seen)), el('span', '', 'Hôm nay ' + size(used(u, day)) + ' · Tháng này ' + size(used(u, mon))));
            var rn = el('button', 'ad-textbtn', 'Đổi tên'); rn.type = 'button';
            rn.onclick = function () { var n = prompt('Tên máy', d.name); if (n === null || !(n = n.trim().slice(0, 60))) return; run('Đang đổi tên…', async function () { await call('POST', '/rest/v1/rpc/doi_ten_thiet_bi', { p_id: d.id, p_ten: await seal(n) }, await auth()); await loadDevs(); drawDevs(); chips(); msg(''); }); };
            a.append(rn);
            if (!d.me) {
                var x = el('button', 'ad-textbtn bad', 'Xóa'); x.type = 'button';
                x.onclick = async function () {
                    if (!await showConfirm('Xóa "' + d.name + '" khỏi tài khoản? Máy đó sẽ bị đăng xuất và mất thống kê đã lưu. Link VPN đã có trên máy đó vẫn dùng được, muốn chặn hẳn phải đổi link.', { okText: 'Xóa' })) return;
                    run('Đang xóa…', async function () { await call('POST', '/rest/v1/rpc/xoa_thiet_bi', { p_id: d.id }, await auth()); if (view === d.id) view = 'me'; await loadDevs(); drawDevs(); chips(); adStats(); msg('Đã xóa thiết bị.'); });
                };
                a.append(x);
            }
            it.append(a); box.append(it);
        });
    }
    // Thống kê: máy này, từng máy khác, hoặc tất cả
    function chips() {
        var box = $('ad-st-dev'), many = !!acc && !!devs && devs.length > 1;
        box.hidden = !many; if (!many) view = 'me';
        if (many && view !== 'all' && view !== 'me' && !devs.some(function (d) { return d.id === view; })) view = 'me';
        box.textContent = '';
        if (many) [['me', 'Máy này'], ['all', 'Tất cả']].concat(devs.filter(function (d) { return !d.me; }).map(function (d) { return [d.id, d.name]; })).forEach(function (x) {
            var b = el('button', x[0] === view ? 'active' : '', x[1]); b.type = 'button'; b.onclick = function () { view = x[0]; chips(); adStats(); }; box.append(b);
        });
        var d = many && devs.find(function (x) { return x.id === view; });
        $('ad-st-sub').textContent = 'Lưu lượng VPN đã dùng, ' + (view === 'all' ? 'cộng ' + devs.length + ' máy trong tài khoản' : d ? 'của ' + d.name : 'chỉ tính trên máy này');
    }
    window.adStatDays = function (own) {
        if (view === 'me' || !devs) return own;
        if (view !== 'all') { var d = devs.find(function (x) { return x.id === view; }); return d ? d.u : own; }
        var o = {};
        [own].concat(devs.filter(function (x) { return !x.me; }).map(function (x) { return x.u; })).forEach(function (u) {
            Object.keys(u).forEach(function (k) {
                var v = u[k], t = o[k] || (o[k] = { d: 0, u: 0, h: {} });
                t.d += v.d || 0; t.u += v.u || 0; Object.keys(v.h || {}).forEach(function (h) { t.h[h] = (t.h[h] || 0) + v.h[h]; });
            });
        });
        return o;
    };
    window.adStatOpen = function () { chips(); showDevs(); };

    // ---- quản trị: chỉ hiện với tài khoản được cấp quyền; quyền thật do kho kiểm tra ở từng lệnh
    var qt = null, qtTab = 'tv', openTv = '', openMay = '', qtBusy = false;
    function rpc(f, b) { return auth().then(function (k) { return call('POST', '/rest/v1/rpc/' + f, b || {}, k); }); }
    function qmsg(m, bad) { var e = $('ad-qt-msg'); e.textContent = m || ''; e.className = bad ? 'bad' : ''; }
    async function act(f, done) {
        if (qtBusy) return; qtBusy = true; qmsg('Đang xử lý…'); $('ad-qt').classList.add('busy');
        try { if (f) await f(); var two = await Promise.all([rpc('qt_xem'), rpc('qt_ds_loi_chao')]); qt = two[0]; keepShare(); hiList = two[1] || []; if (window.adHiFetch) adHiFetch(true); qmsg(done || ''); } catch (e) { qmsg(e.nice ? e.message : 'Có lỗi: ' + (e && e.message || e), true); }
        finally { qtBusy = false; $('ad-qt').classList.remove('busy'); drawQt(); }
    }
    window.adManage = function () { $('ad-qt').style.display = 'flex'; qmsg(''); drawQt(); act(); };
    window.adQtTab = function (t) { qtTab = t; qmsg(''); drawQt(); };
    window.adQtFind = drawQt;
    function btn(text, cls, f) { var b = el('button', 'ad-textbtn' + (cls ? ' ' + cls : ''), text); b.type = 'button'; b.onclick = f; return b; }
    function mineLinks() {
        var r = [], seen = {}; qt.sv.forEach(function (s) { seen[s.link] = 1; });
        Object.keys(profiles).forEach(function (c) { if (c !== SC) (profiles[c].nodes || []).forEach(function (n) {
            if (!mine(n) || n.protocol === 'chain' || !/^[a-z0-9]+:\/\//.test(n.rawUri || '') || n.rawUri.length > 7900 || seen[n.rawUri]) return;
            seen[n.rawUri] = 1; r.push({ ten: String(n.name || n.address || 'Server').slice(0, 80), link: n.rawUri });
        }); });
        return r;
    }
    // Quản trị xóa server ở mục Máy chủ: nếu đang chia sẻ thì mọi người cũng mất theo, khỏi vào Quản trị thu hồi.
    // Trả về null = không chia sẻ (hỏi như thường), false = thôi không xóa, hàm = gọi sau khi đã xóa trên máy.
    function keepShare() { if (!acc || !qt) return; acc.cg = qt.sv.map(function (x) { return { id: x.id, h: hash(x.link), n: people().filter(function (m) { return m.sv.some(function (y) { return y.sv === x.id; }); }).length }; }); keep(); }
    window.adShareCheck = async function (gone) {
        if (!acc || !acc.qt) return null;
        gone = gone.filter(function (n) { return n && /^[a-z0-9]+:\/\//.test(n.rawUri || ''); });
        var left = {}; Object.keys(profiles).forEach(function (c) { if (c !== SC) (profiles[c].nodes || []).forEach(function (n) { if (!gone.some(function (g) { return g === n; })) left[n.rawUri] = 1; }); });
        gone = gone.filter(function (n) { return !left[n.rawUri]; }); if (!gone.length) return null;      // còn bản y hệt ở nhóm khác
        try { var q = await Promise.race([rpc('qt_xem'), new Promise(function (r, no) { setTimeout(no, 5000); })]); if (!acc) return null; qt = q; keepShare(); } catch (e) { /* mất mạng: dùng danh sách lần trước */ }
        var hit = (acc.cg || []).filter(function (x) { return gone.some(function (n) { return hash(n.rawUri) === x.h; }); }), many = Math.max.apply(null, hit.map(function (x) { return x.n; }).concat(0));
        if (!hit.length) return null;
        if (many && !await showConfirm(gone.length === 1 ? 'Xóa "' + (gone[0].name || gone[0].address || 'server') + '"? Server này đang chia sẻ cho ' + many + ' người, app của họ cũng mất theo.'
            : 'Xóa ' + gone.length + ' server? Có ' + hit.filter(function (x) { return x.n; }).length + ' server đang chia sẻ, app của người nhận cũng mất theo.', { okText: 'Xóa và thu hồi' })) return false;
        if (!many && !await showConfirm(gone.length === 1 ? 'Xóa "' + (gone[0].name || gone[0].address || 'server') + '"?' : 'Xóa ' + gone.length + ' server?', { okText: 'Xóa' })) return false;
        return function () { if (!acc) return; acc.tr = (acc.tr || []).concat(hit.map(function (x) { return x.id; })); keep(); revoke(many); };
    };
    var revoking = false;
    async function revoke(many) {
        if (revoking || !acc || !acc.tr || !acc.tr.length) return; revoking = true;
        try {
            while (acc && acc.tr.length) { var id = acc.tr[0]; await rpc('qt_xoa_server', { p_id: id }); if (!acc) return; acc.tr = acc.tr.filter(function (x) { return x !== id; }); acc.cg = (acc.cg || []).filter(function (x) { return x.id !== id; }); keep(); }
            if (many !== 0) showToast('Đã thu hồi, máy của người nhận sẽ tự gỡ.', 'success');
        } catch (e) { if (many) showToast('Đã xóa trên máy này. Có mạng lại app sẽ tự thu hồi của mọi người.', 'info'); }
        finally { revoking = false; }
    }
    function people() { return qt.tv.filter(function (m) { return m.email !== acc.email; }); }
    function drawQt() {
        var box = $('ad-qt-list'); box.textContent = '';
        ['tv', 'sv', 'lc'].forEach(function (x) { $('ad-qt-' + x).classList.toggle('active', x === qtTab); });
        $('ad-qt-q').hidden = qtTab !== 'tv' || !qt || people().length < 6;
        if (!qt || !acc) return;
        $('ad-qt-tv').textContent = 'Thành viên (' + people().length + ')'; $('ad-qt-sv').textContent = 'Server (' + qt.sv.length + ')';
        if (qtTab === 'tv') members(box); else if (qtTab === 'sv') servers(box); else hellos(box);
    }
    function members(box) {
        var q = $('ad-qt-q').value.trim().toLowerCase(), list = people().filter(function (m) { return m.email.toLowerCase().indexOf(q) >= 0; });
        if (!list.length) box.append(el('p', '', q ? 'Không có email nào khớp.' : 'Chưa có ai đăng ký. Người khác tạo tài khoản trong app là hiện ở đây.'));
        list.forEach(function (m) {
            var it = el('div', 'ad-dev' + (m.khoa ? ' lock' : '')), a = el('div', 'ad-devact'), opened = openTv === m.id;
            var name = function (id) { var d = m.ds.find(function (x) { return x.id === id; }); return d ? d.ten || 'Máy bản cũ' : 'máy đã xóa'; };
            var got = qt.sv.map(function (s) {
                var on = m.sv.filter(function (x) { return x.sv === s.id; }); if (!on.length) return '';
                return s.ten + (on.some(function (x) { return !x.may; }) ? '' : ' (chỉ ' + on.map(function (x) { return name(x.may); }).join(', ') + ')');
            }).filter(Boolean);
            it.append(el('b', '', m.email), el('small', '', (m.khoa ? 'Đang khóa · ' : '') + (m.ds.length ? m.ds.length + ' máy · ' + ago(m.dung) : 'Chưa có máy nào')),
                el('span', '', traffic(m.ds)), el('span', 'ad-got', got.length ? 'Đã gửi: ' + got.join(', ') : 'Chưa gửi server nào'));
            a.append(btn(opened ? 'Đóng' : 'Gửi / thu hồi server', '', function () { openTv = opened ? '' : m.id; openMay = ''; drawQt(); }));
            a.append(btn(m.khoa ? 'Mở khóa' : 'Khóa', m.khoa ? '' : 'bad', async function () {
                if (!m.khoa && !await showConfirm('Khóa ' + m.email + '? Mọi server bạn đã gửi sẽ bị gỡ khỏi app của họ. Link họ tự thêm vẫn dùng được.', { okText: 'Khóa' })) return;
                act(function () { return rpc('qt_khoa', { p_user: m.id, p_khoa: !m.khoa }); }, m.khoa ? 'Đã mở khóa.' : 'Đã khóa.');
            }));
            it.append(a);
            if (opened) {
                if (!m.ds.some(function (d) { return d.id === openMay; })) openMay = '';
                var to = el('div', 'ad-to'); to.setAttribute('role', 'radiogroup'); to.setAttribute('aria-label', 'Gửi cho');
                [{ id: '' }].concat(m.ds).forEach(function (d) {
                    var r = el('button', d.id === openMay ? 'on' : ''); r.type = 'button'; r.setAttribute('role', 'radio'); r.setAttribute('aria-checked', d.id === openMay);
                    r.append(el('b', '', d.id ? name(d.id) : 'Cả tài khoản'), el('small', '', d.id ? ago(d.dung) + (d.thang == null ? ' · chưa lên bản 1.9' : ' · Hôm nay ' + size(d.hom || 0) + ' · Tháng này ' + size(d.thang || 0)) : 'Mọi máy đang và sẽ đăng nhập'));
                    r.onclick = function () { openMay = d.id; drawQt(); }; to.append(r);
                });
                it.append(to);
                var w = el('div', 'ad-qpick'), own = mineLinks(), may = openMay;
                qt.sv.forEach(function (s) {
                    var has = m.sv.filter(function (x) { return x.sv === s.id; }), all = has.some(function (x) { return !x.may; }), on = all || has.some(function (x) { return x.may === may; }), some = !may && !all && has.length;
                    var r = el('div'), send = function (g) { return function () { act(function () { return rpc('qt_gui', { p_sv: s.id, p_user: m.id, p_may: may, p_gui: g }); }, g ? 'Đã gửi.' : 'Đã thu hồi.'); }; };
                    r.append(el('span', '', s.ten)); if (some) r.append(btn('Thu hồi', 'bad', send(false)));
                    r.append(btn(on ? 'Thu hồi' : some ? 'Gửi cả' : 'Gửi', on ? 'bad' : '', send(!on))); w.append(r);
                });
                own.forEach(function (s) {
                    var r = el('div'); r.append(el('span', '', s.ten), btn('Gửi', '', function () { act(async function () { var id = await rpc('qt_server', { p_id: null, p_ten: s.ten, p_link: s.link }); await rpc('qt_gui', { p_sv: id, p_user: m.id, p_may: may, p_gui: true }); }, 'Đã gửi.'); })); w.append(r);
                });
                if (!w.childNodes.length) w.append(el('p', '', 'Máy này chưa có server. Thêm link ở mục Máy chủ trước.'));
                it.append(w);
            }
            box.append(it);
        });
    }
    function traffic(ds) {
        var k = ds.filter(function (d) { return d.thang != null; }); if (!k.length) return 'Lưu lượng: chưa có số, máy cần bản 1.9 trở lên';
        var t = function (f) { return size(k.reduce(function (a, d) { return a + (d[f] || 0); }, 0)); };
        return 'Hôm nay ' + t('hom') + ' · Tháng này ' + t('thang');
    }
    // Lời chào riêng: viết ở đây, mọi máy đọc về. Không có câu nào đúng ngày thì app dùng lời mặc định.
    var hiList = [], hiEd = null;
    function dm(s) { var a = s.split('-'); return +a[2] + '/' + +a[1] + '/' + a[0]; }
    function fieldOf(label, tag, val, max) {
        var l = el('label', 'ad-hifield'), i = el(tag); l.append(el('span', '', label), i); if (max) i.maxLength = max; i.value = val || ''; l.input = i; return l;
    }
    function hellos(box) {
        var today = dayKey(new Date()), live = hiList.filter(function (h) { return h.tu <= today && today <= h.den; }).sort(function (a, b) { return a.sua < b.sua ? 1 : -1; })[0];
        if (!hiEd) {
            var add = btn('Viết lời chào mới', '', function () { hiEd = { id: null, t: '', b: '', tu: today, den: today }; qmsg(''); drawQt(); }); add.className = 'ad-paste ad-soft'; box.append(add);
            box.append(el('p', 'ad-hinote', live ? 'Mọi người đang thấy: ' + live.tieu_de : 'Chưa có lời chào riêng cho hôm nay, app đang dùng lời mặc định.'));
            hiList.forEach(function (h) {
                var it = el('div', 'ad-dev' + (live && live.id === h.id ? ' me' : '')), a = el('div', 'ad-devact');
                it.append(el('b', '', h.tieu_de), el('small', '', (live && live.id === h.id ? 'Đang hiện' : h.den < today ? 'Đã hết hạn' : h.tu > today ? 'Sắp tới' : 'Đang bị câu mới hơn che') + ' · ' + (h.tu === h.den ? dm(h.tu) : dm(h.tu) + ' đến ' + dm(h.den))), el('span', '', h.noi_dung));
                a.append(btn('Xem thử', '', function () { adHiShow(h.tieu_de, h.noi_dung); }), btn('Sửa', '', function () { hiEd = { id: h.id, t: h.tieu_de, b: h.noi_dung, tu: h.tu, den: h.den }; qmsg(''); drawQt(); }),
                    btn('Xóa', 'bad', async function () {
                        if (!await showConfirm('Xóa lời chào "' + h.tieu_de + '"? Nếu không còn câu nào đúng ngày, app hiện lại lời mặc định.', { okText: 'Xóa' })) return;
                        act(function () { return rpc('qt_xoa_loi_chao', { p_id: h.id }); }, 'Đã xóa.');
                    }));
                it.append(a); box.append(it);
            });
            return;
        }
        var f = el('form', 'ad-hiform'), t = fieldOf('Tiêu đề', 'input', hiEd.t, 60), b = fieldOf('Lời chào', 'textarea', hiEd.b, 300), d1 = fieldOf('Từ ngày', 'input', ''), d2 = fieldOf('Đến hết ngày', 'input', ''), two = el('div', 'ad-hi2'), ok = el('button', 'ad-paste', 'Lưu và hiện cho mọi người'), acts = el('div', 'ad-devact');
        t.input.placeholder = 'Ví dụ: Chúc mừng năm mới!'; b.input.placeholder = 'Ví dụ: Chúc bạn dùng vui vẻ nhé'; b.input.rows = 4; d1.input.type = d2.input.type = 'date'; d1.input.value = hiEd.tu; d2.input.value = hiEd.den; ok.type = 'submit'; two.append(d1, d2);
        var read = function () { hiEd = { id: hiEd.id, t: t.input.value.trim(), b: b.input.value.trim(), tu: d1.input.value, den: d2.input.value }; };
        d1.input.onchange = function () { if (d2.input.value < d1.input.value) d2.input.value = d1.input.value; };
        acts.append(btn('Xem thử', '', function () { read(); if (!hiEd.t || !hiEd.b) return qmsg('Nhập tiêu đề và lời chào trước đã.', true); qmsg(''); adHiShow(hiEd.t, hiEd.b); }), btn('Hủy', 'bad', function () { hiEd = null; qmsg(''); drawQt(); }));
        f.append(t, b, two, ok, acts); f.onsubmit = function (e) {
            e.preventDefault(); read();
            var bad = !hiEd.t ? 'Nhập tiêu đề.' : !hiEd.b ? 'Nhập lời chào.' : !hiEd.tu || !hiEd.den ? 'Chọn đủ ngày bắt đầu và ngày kết thúc.' : hiEd.den < hiEd.tu ? 'Ngày kết thúc đang trước ngày bắt đầu.' : hiEd.den < today ? 'Ngày kết thúc đã qua rồi.' : ''; if (bad) return qmsg(bad, true);
            var v = hiEd; act(async function () { await rpc('qt_loi_chao', { p_id: v.id, p_t: v.t, p_b: v.b, p_tu: v.tu, p_den: v.den }); hiEd = null; }, 'Đã lưu.');
        };
        box.append(f);
    }
    // ai cũng đọc được, không cần đăng nhập
    window.adHiLoad = function () { return call('POST', '/rest/v1/rpc/xem_loi_chao', {}); };

    function servers(box) {
        if (!qt.sv.length) box.append(el('p', '', 'Chưa chia sẻ server nào. Vào Thành viên, chọn một người rồi bấm Gửi.'));
        qt.sv.forEach(function (s) {
            var n = qt.tv.filter(function (m) { return m.sv.some(function (x) { return x.sv === s.id; }); }).length, it = el('div', 'ad-dev'), a = el('div', 'ad-devact');
            it.append(el('b', '', s.ten), el('small', '', n ? 'Đang gửi cho ' + n + ' người' : 'Chưa gửi cho ai'));
            a.append(btn('Đổi link', '', function () {
                var l = prompt('Dán link mới cho "' + s.ten + '". Mọi người đang nhận sẽ tự đổi theo.', ''), ok = null; if (l === null || !(l = l.trim())) return;
                try { ok = parseProxyUri(l); } catch (e) { /* báo ở dưới */ }
                if (!ok || !/^[a-z0-9]+:\/\//.test(l) || l.length > 7900) return qmsg('Link này không đúng dạng. Dán link của một server, không phải link sub.', true);
                act(function () { return rpc('qt_server', { p_id: s.id, p_ten: s.ten, p_link: l }); }, 'Đã đổi link.');
            }), btn('Thu hồi tất cả', 'bad', async function () {
                if (!await showConfirm('Thu hồi "' + s.ten + '" của ' + n + ' người? App của họ sẽ gỡ server này.', { okText: 'Thu hồi' })) return;
                act(function () { return rpc('qt_xoa_server', { p_id: s.id }); }, 'Đã thu hồi.');
            }));
            it.append(a); box.append(it);
        });
    }

    // ---- bắt buộc đăng nhập: chưa có tài khoản trên máy thì chỉ thấy trang này (bản Windows không dùng)
    var must = !(window.MV_REMOTE && MV_REMOTE.info && MV_REMOTE.info.platform === 'pc'), gated = false;
    window.adGated = function () { return gated; };
    function gate() {
        var g = $('ad-gate'), on = must && !acc, was = gated; if (!g) return;
        if (on !== was) {
            gated = on; g.style.display = on ? 'block' : 'none'; document.body.classList.toggle('ad-gated', on);
            (on ? $('ad-gate-slot') : document.querySelector('#ad-acc .ad-accbox')).append($('ad-acc-out'), $('ad-acc-msg'));
            document.querySelectorAll('body > header, body > .container, body > .ad-nav, .ad-nav').forEach(function (e) { e.inert = on; });
            if (on) { $('ad-acc').style.display = $('ad-qt').style.display = 'none'; g.scrollTop = 0; } else { switchTab('tab-dashboard'); if (window.adHiAfter) adHiAfter(); }
        }
        if (!on) return;
        $('ad-gate-t').textContent = isNew ? 'Tạo tài khoản' : 'Đăng nhập để dùng app';
        $('ad-gate-hint').textContent = isNew ? '' : 'Quên mật khẩu thì không lấy lại được. Hãy tạo tài khoản mới bằng email khác, link đang có trên máy này vẫn giữ nguyên.';
        updateStatusDisplay(function (s, errno) { $('ad-gate-off').hidden = errno !== 0; });
    }
    function stopVpn() { updateStatusDisplay(function (s, errno) { if (errno === 0) toggleService('stop'); }); }

    // ---- giao diện
    function msg(m, bad) { var e = $('ad-acc-msg'); e.textContent = m || ''; e.className = bad ? 'bad' : ''; }
    function when(t) { var d = new Date(t), p = function (n) { return String(n).padStart(2, '0'); }; return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + ' ngày ' + d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear(); }
    function draw() {
        var row = $('ad-acc-row'); if (!row) return;
        row.querySelector('b').textContent = acc ? acc.email : 'Đăng nhập để giữ dữ liệu';
        row.querySelector('small').textContent = !acc ? 'Gỡ app hay đổi máy vẫn lấy lại được link VPN' : failed ? 'Chưa gửi được thay đổi mới, đang thử lại' : change !== sent ? 'Đang lưu…' : acc.when ? 'Đã lưu lúc ' + when(acc.when) : 'Đang đồng bộ…';
        $('ad-qt-row').hidden = !(acc && acc.qt); if (!(acc && acc.qt)) $('ad-qt').style.display = 'none';
        $('ad-acc-lock').hidden = !(acc && acc.khoa);
        $('ad-acc-out').hidden = !!acc; $('ad-acc-in').hidden = !acc;
        $('ad-acc-title').textContent = acc ? 'Tài khoản' : isNew ? 'Tạo tài khoản' : 'Đăng nhập';
        $('ad-acc-go').textContent = isNew ? 'Tạo tài khoản' : 'Đăng nhập';
        $('ad-acc-swap').textContent = isNew ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Tạo mới';
        $('ad-acc-pass2').hidden = !isNew; $('ad-acc-pass').autocomplete = isNew ? 'new-password' : 'current-password';
        $('ad-acc-warn').hidden = !isNew;
        if (acc) { $('ad-acc-mail').textContent = acc.email; $('ad-acc-when').textContent = row.querySelector('small').textContent; }
        if (!busy || !acc) gate();
    }
    window.adAccount = function () { if (gated) return; isNew = false; msg(''); draw(); drawDevs(); if (gated) return; $('ad-acc').style.display = 'flex'; showDevs(); };
    function hide() { gate(); $('ad-acc').style.display = 'none'; $('ad-acc-pass').value = $('ad-acc-pass2').value = ''; }
    async function run(text, f) {
        if (busy) return;
        busy = true; msg(text); var bs = document.querySelectorAll('#ad-acc button:not(#ad-acc-x), #ad-gate button'), g0 = gated; bs.forEach(function (b) { b.disabled = true; });
        try { await f(); } catch (e) { msg(e.nice ? e.message : 'Có lỗi: ' + (e && e.message || e), true); }
        finally { busy = false; bs.forEach(function (b) { b.disabled = false; }); if (g0 && acc && gated) { showToast('Đã đăng nhập. ' + $('ad-acc-msg').textContent, 'info'); msg(''); hide(); } }
    }
    function submit(ev) {
        ev.preventDefault();
        var email = $('ad-acc-email').value.trim().toLowerCase(), pass = $('ad-acc-pass').value;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return msg('Hãy nhập đúng email.', true);
        if (pass.length < 8) return msg('Mật khẩu cần ít nhất 8 ký tự.', true);
        if (isNew && pass !== $('ad-acc-pass2').value) return msg('Hai lần nhập mật khẩu chưa giống nhau.', true);
        var fresh = isNew;
        run(fresh ? 'Đang tạo tài khoản…' : 'Đang đăng nhập…', async function () {
            var k = await derive(email, pass), s;
            s = await call('POST', fresh ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password', { email: email, password: k.login });
            if (!s || !s.access_token) throw err('Tài khoản cần xác nhận qua email. Hãy báo người phát hành app.');
            acc = { email: email, box: k.box }; took(s); isNew = false; sent = change; failed = 0; devs = null;
            msg('Đang đồng bộ…');
            var had = count(), list = fresh ? [] : await loadDevs(), me = list.find(function (d) { return d.me; }), src = null, inst = local('ad_install');
            if (me) {
                adUsage.merge(me.d.u, me.d.i !== inst);          // cài lại app trên đúng máy cũ: cộng tiếp vào số cũ
                acc.reg = true; if (me.d.i !== inst) src = me.d;
            }
            hide();
            var old = await syncLinks(undefined);
            if (!me && list.length && !had) {
                var from = list[0];
                if (await showConfirm('Đã lấy link VPN về. Dùng luôn thiết lập của "' + from.name + '" cho máy này?', { okText: 'Dùng luôn' })) src = from.d;
            } else if (!me && !list.length && old) {             // bản lưu của app v1.4, v1.5: chưa có danh sách máy
                var sc = old.settings && old.settings.scopes || {};
                if (!had && Object.keys(sc).length > 1) src = { s: sc, f: [old.settings.format, old.settings.version], a: sc.profiles && sc.profiles.activeConfig };
            }
            draw();
            if (src && src.s) {
                var scopes = clone(src.s), i = String(src.a || '').indexOf(':'), g = i > 0 && profiles[src.a.slice(0, i)];
                scopes.profiles = { profiles: clone(profiles), activeConfig: g && g.nodes.some(function (n) { return n.id === src.a.slice(i + 1); }) ? src.a : activeConfig };
                try { sessionStorage.setItem('ad_acct_back', '1'); } catch (e) { /* không sao */ }
                if (await sioRestore(JSON.stringify({ format: src.f[0], version: src.f[1], scopes: scopes }))) return;     // trang tự mở lại, rồi mới báo máy
            }
            showToast(fresh ? 'Đã tạo tài khoản' : 'Đã đăng nhập', 'success');
            setTimeout(sync, 50);
        });
    }
    function init() {
        if (!$('ad-acc')) return;
        if (!/^https:/.test(URL_) || !window.crypto || !crypto.subtle || typeof httpRequest !== 'function') { must = false; $('ad-acc-card').hidden = true; return; }
        $('ad-acc-x').onclick = hide; $('ad-gate-off').onclick = function () { toggleService('stop'); setTimeout(gate, 1500); };
        $('ad-qt-x').onclick = function () { $('ad-qt').style.display = 'none'; };
        $('ad-acc-out').onsubmit = submit;
        $('ad-acc-swap').onclick = function () { isNew = !isNew; msg(''); draw(); };
        $('ad-acc-eye').onclick = function () { var on = $('ad-acc-pass').type === 'password'; ['ad-acc-pass', 'ad-acc-pass2'].forEach(function (i) { $(i).type = on ? 'text' : 'password'; }); this.textContent = on ? 'Ẩn' : 'Hiện'; };
        $('ad-acc-save').onclick = function () { msg('Đang đồng bộ…'); sync().then(function () { if (!acc) return; msg(failed ? 'Không kết nối được máy chủ tài khoản. Kiểm tra mạng rồi thử lại.' : 'Đã đồng bộ.', !!failed); devAt = 0; showDevs(); }); };
        $('ad-acc-logout').onclick = async function () {
            if (!await showConfirm(must ? 'Đăng xuất? VPN sẽ ngắt và phải đăng nhập lại mới dùng được app. Link trên máy này vẫn còn.' : 'Đăng xuất? Link của bạn trên máy này vẫn còn, nhưng sẽ không đồng bộ nữa. Server được chia sẻ sẽ bị gỡ, đăng nhập lại là có.')) return;
            run('', async function () { try { await call('POST', '/auth/v1/logout?scope=local', {}, await auth()); } catch (e) { /* vẫn đăng xuất trên máy */ } if (must) stopVpn(); shared([]); acc = null; token = null; devs = null; keep(); draw(); hide(); chips(); adStats(); showToast('Đã đăng xuất', 'info'); });
        };
        $('ad-acc-del').onclick = async function () {
            if (!await showConfirm('Xóa tài khoản và bản lưu trên mạng? Không khôi phục được. Dữ liệu trên máy này vẫn còn.', { okText: 'Xóa' })) return;
            run('Đang xóa…', async function () { await call('POST', '/rest/v1/rpc/xoa_tai_khoan', {}, await auth()); if (must) stopVpn(); shared([]); acc = null; token = null; devs = null; keep(); draw(); hide(); chips(); adStats(); showToast('Đã xóa tài khoản', 'info'); });
        };
        draw();
        var ready = window.sioAfterReload;      // main.js gọi khi đã đọc xong dữ liệu trên máy; trước đó không được đồng bộ
        window.sioAfterReload = function () { var x = ready.apply(this, arguments); loaded = true; setTimeout(sync, 1500); return x; };
        (window.adTick || setInterval)(beat, 5000);
        document.addEventListener('visibilitychange', function () { if (document.hidden) { clearTimeout(tm); if (acc && loaded) sync(true); } else { last = 0; beat(); } });
        window.addEventListener('online', function () { failed = 0; sync(); });
        var old = window.writeFileB64;          // mọi thay đổi của app đều ghi file qua hàm này
        if (typeof old === 'function') window.writeFileB64 = function (path) {
            if (path === SETTINGS_FILE || path === HOSTS_FILE || path === EXCLUDE_LIST_FILE || /profiles|active/i.test(path)) touch();
            return old.apply(this, arguments);
        };
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
