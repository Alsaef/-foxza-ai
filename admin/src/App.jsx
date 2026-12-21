import { useEffect, useRef, useState } from 'react';

const api = async (path, opts = {}) => {
  const res = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'সমস্যা হয়েছে'), { status: res.status, data });
  return data;
};
const fmtTime = (ms) => new Date(ms).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' });

function Card({ title, children }) {
  return (
    <section className="mt-4 rounded-[18px] border border-fox-green/25 bg-gradient-to-br from-fox-panel2 to-fox-panel p-[18px] shadow-[0_0_28px_rgba(0,242,107,0.06)]">
      <h2 className="mb-3 flex items-center gap-2 text-[15px] font-bold tracking-wide text-fox-green">
        <span className="inline-block h-4 w-1 rounded bg-fox-green shadow-[0_0_10px_#00f26b]" />{title}
      </h2>{children}
    </section>
  );
}
const inputCls = 'w-full rounded-[10px] border border-fox-green/25 bg-[#050806] px-3 py-2.5 text-sm text-white outline-none focus:border-fox-green';
const btnCls = 'rounded-[10px] bg-gradient-to-r from-fox-green to-[#6dffa8] px-4 py-2.5 text-sm font-extrabold text-[#001a0b] shadow-[0_0_18px_rgba(0,242,107,0.4)] active:scale-[.98]';
const ghostCls = 'rounded-[10px] border border-fox-green px-3 py-1.5 text-xs font-bold text-fox-green';
const dangerCls = 'rounded-[10px] border border-fox-red px-3 py-1.5 text-xs font-bold text-fox-red';

// Cloudflare Turnstile human check (only renders when keys are configured on the server).
function Turnstile({ onToken, resetSignal }) {
  const ref = useRef(null);
  const widgetId = useRef(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await fetch('/api/config').then((r) => r.json());
        if (cancelled || !cfg.turnstileEnabled || !cfg.turnstileSiteKey) return;
        onToken(''); // marks human check as required until solved
        if (!window.turnstile) {
          await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
            s.async = true; s.onload = resolve; s.onerror = reject;
            document.head.appendChild(s);
          });
        }
        if (cancelled || !ref.current) return;
        widgetId.current = window.turnstile.render(ref.current, {
          sitekey: cfg.turnstileSiteKey, theme: 'dark',
          callback: (t) => onToken(t),
          'expired-callback': () => onToken(''),
          'error-callback': () => onToken(''),
        });
      } catch (e) { /* widget unavailable: server still enforces verification */ }
    })();
    return () => {
      cancelled = true;
      if (window.turnstile && widgetId.current !== null) window.turnstile.remove(widgetId.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (resetSignal && window.turnstile && widgetId.current !== null) {
      window.turnstile.reset(widgetId.current);
      onToken('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);
  return <div ref={ref} className="flex justify-center" />;
}

export default function App() {
  const [state, setState] = useState('loading'); // loading | login | denied | ready
  const [me, setMe] = useState(null);
  const [stats, setStats] = useState(null);
  const [users, setUsers] = useState([]);
  const [signals, setSignals] = useState([]);
  const [msg, setMsg] = useState('');
  const [loginForm, setLoginForm] = useState({ username: 'admin', password: '' });
  const [turnstileToken, setTurnstileToken] = useState(null); // null = not required, '' = required, string = solved
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'user' });
  const [settings, setSettings] = useState(null);
  const [keyInput, setKeyInput] = useState('');
  const [tdKeyInput, setTdKeyInput] = useState('');

  const load = async () => {
    const [s, u, sig, set] = await Promise.all([api('/api/admin/stats'), api('/api/admin/users'), api('/api/admin/signals'), api('/api/admin/settings')]);
    setStats(s); setUsers(u.users); setSignals(sig.signals); setSettings(set); setState('ready');
  };
  const check = async () => {
    try {
      const m = await api('/api/me'); setMe(m);
      if (m.role !== 'admin') { setState('denied'); return; }
      await load();
    } catch (e) { setState(e.status === 403 ? 'denied' : 'login'); }
  };
  useEffect(() => { check(); }, []);

  const login = async (e) => {
    e.preventDefault(); setMsg('');
    if (turnstileToken === '') {
      setMsg('মানুষ যাচাই (human check) সম্পন্ন হয়নি। নিচের চেকবক্সটা টিক দিয়ে আবার চেষ্টা করো।');
      return;
    }
    try {
      await api('/api/login', { method: 'POST', body: JSON.stringify({ ...loginForm, turnstileToken: turnstileToken || '' }) });
      await check();
    } catch (err) { setMsg(err.message); setTurnstileReset((n) => n + 1); }
  };
  const logout = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.href = '/'; };
  const act = async (fn, okMsg) => { setMsg(''); try { await fn(); setMsg(okMsg); await load(); return true; } catch (e) { setMsg(e.message); return false; } };
  const saveKey = async (e) => {
    e.preventDefault();
    const ok = await act(() => api('/api/admin/settings/otcharts-key', { method: 'PUT', body: JSON.stringify({ apiKey: keyInput.trim() }) }), 'OTCharts API key সেভ হয়েছে ✅');
    if (ok) setKeyInput('');
  };
  const clearKey = async () => {
    if (!window.confirm('OTCharts API key মুছে ফেলবা? মুছলে OTC live data বন্ধ হয়ে যাবে।')) return;
    await act(() => api('/api/admin/settings/otcharts-key', { method: 'DELETE' }), 'OTCharts API key মুছে ফেলা হয়েছে');
  };
  const saveTdKey = async (e) => {
    e.preventDefault();
    const ok = await act(() => api('/api/admin/settings/twelvedata-key', { method: 'PUT', body: JSON.stringify({ apiKey: tdKeyInput.trim() }) }), 'Twelve Data API key সেভ হয়েছে ✅');
    if (ok) setTdKeyInput('');
  };
  const testKey = async (path) => {
    setMsg('Connection test চলতেছে…');
    try { const r = await api(path, { method: 'POST' }); setMsg(r.message || 'Test শেষ'); }
    catch (e) { setMsg(e.message); }
  };
  const clearTdKey = async () => {
    if (!window.confirm('Twelve Data API key মুছে ফেলবা? মুছলে Forex / Real Market data বন্ধ হয়ে যাবে।')) return;
    await act(() => api('/api/admin/settings/twelvedata-key', { method: 'DELETE' }), 'Twelve Data API key মুছে ফেলা হয়েছে');
  };

  return (
    <div className="relative mx-auto min-h-screen max-w-[1100px] px-4 pb-10 pt-5 font-sans">
      <div className="pointer-events-none fixed inset-0 opacity-50 [background-image:linear-gradient(rgba(0,242,107,.22)_1px,transparent_1px),linear-gradient(90deg,rgba(0,242,107,.22)_1px,transparent_1px)] [background-size:42px_42px] [mask-image:radial-gradient(ellipse_at_50%_20%,#000_0%,transparent_70%)]" />
      <div className="relative">
        <header className="py-2 text-center">
          <div className="text-3xl font-black tracking-[3px]">FOXZA <span className="text-fox-green [text-shadow:0_0_16px_rgba(0,242,107,.7)]">AI</span></div>
          <div className="mt-1 text-xs tracking-[2px] text-fox-muted">অ্যাডমিন ড্যাশবোর্ড</div>
        </header>
        {msg && <div className="mt-3 rounded-[10px] border border-fox-green/40 bg-fox-green/10 px-4 py-2 text-center text-sm text-fox-green">{msg}</div>}

        {state === 'loading' && <p className="mt-10 text-center text-fox-muted">লোড হচ্ছে…</p>}

        {state === 'login' && (
          <Card title="অ্যাডমিন লগইন">
            <form onSubmit={login} className="mx-auto max-w-sm space-y-3">
              <input className={inputCls} placeholder="Username" value={loginForm.username}
                onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })} />
              <input className={inputCls} type="password" placeholder="পাসওয়ার্ড" value={loginForm.password}
                onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })} />
              <Turnstile onToken={setTurnstileToken} resetSignal={turnstileReset} />
              <button className={btnCls + ' w-full'}>প্রবেশ করুন</button>
            </form>
          </Card>
        )}

        {state === 'denied' && (
          <Card title="অ্যাক্সেস নেই">
            <p className="text-center text-fox-red">🔒 এই পেজ শুধুমাত্র অ্যাডমিনের জন্য। তোমার অ্যাক্সেস নেই।</p>
            <div className="mt-4 text-center"><button className={ghostCls} onClick={logout}>লগআউট</button></div>
          </Card>
        )}

        {state === 'ready' && stats && (
          <>
            <div className="mt-2 flex items-center justify-between text-sm text-fox-muted">
              <span>লগইন: <b className="text-white">{me?.username}</b> (admin)</span>
              <button className={ghostCls} onClick={logout}>লগআউট</button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[['মোট ইউজার', stats.totalUsers], ['আজকের সিগন্যাল', stats.signalsToday],
                ['মোট সিগন্যাল', stats.signalsTotal], ['NO TRADE', stats.noTrade],
                ['Win', stats.win], ['Loss', stats.loss], ['Pending', stats.pending],
                ['Win Rate', stats.win + stats.loss ? Math.round(stats.win / (stats.win + stats.loss) * 100) + '%' : '—'],
              ].map(([label, v]) => (
                <div key={label} className="rounded-[14px] border border-fox-green/25 bg-[#050806] p-4 text-center">
                  <div className="text-2xl font-black text-fox-green">{v}</div>
                  <div className="mt-1 text-xs text-fox-muted">{label}</div>
                </div>
              ))}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Card title="পেয়ার অনুযায়ী সিগন্যাল">
                {(stats.byPair||[]).map(r=>(<div key={r.pair} className="flex justify-between border-b border-fox-green/10 py-1.5 text-sm"><span>{r.pair}</span><span className="text-fox-muted">{r.n}টি · W{r.win}/L{r.loss}</span></div>))}
                {!(stats.byPair||[]).length && <p className="text-sm text-fox-muted">ডাটা নেই</p>}
              </Card>
              <Card title="টাইমফ্রেম অনুযায়ী">
                {(stats.byTimeframe||[]).map(r=>(<div key={r.timeframe} className="flex justify-between border-b border-fox-green/10 py-1.5 text-sm"><span>{r.timeframe}</span><span className="text-fox-muted">{r.n}টি</span></div>))}
                {!(stats.byTimeframe||[]).length && <p className="text-sm text-fox-muted">ডাটা নেই</p>}
              </Card>
              <Card title="দিক অনুযায়ী">
                {(stats.byDirection||[]).map(r=>(<div key={r.direction} className="flex justify-between border-b border-fox-green/10 py-1.5 text-sm"><span>{r.direction}</span><span className="text-fox-muted">{r.n}টি</span></div>))}
                {!(stats.byDirection||[]).length && <p className="text-sm text-fox-muted">ডাটা নেই</p>}
              </Card>
            </div>
            <Card title="OTCharts API Key (Live Data)">
              <p className="mb-3 text-sm text-fox-muted">
                {settings?.otchartsKeySet
                  ? <>✅ Key সেট করা আছে{settings.otchartsKeyLast4 ? <> (শেষ ৪ অক্ষর: <b className="text-white">…{settings.otchartsKeyLast4}</b>)</> : null}। নতুন key বসালে পুরানটা বদলে যাবে।</>
                  : <>⚠ এখনো কোনো key সেট করা নেই — live signal আসবে না। OTCharts থেকে copy করা key-টা নিচে বসাইয়া সেভ করো।</>}
              </p>
              <form className="grid gap-3 sm:grid-cols-[1fr_auto_auto_auto]" onSubmit={saveKey}>
                <input className={inputCls} type="password" autoComplete="off" placeholder="OTCharts API key এখানে বসাও"
                  value={keyInput} onChange={(e) => setKeyInput(e.target.value)} required />
                <button className={btnCls}>সেভ করুন</button>
                {settings?.otchartsKeySet && (
                  <button type="button" className={ghostCls + ' px-4 py-2.5 text-sm'} onClick={() => testKey('/api/admin/settings/otcharts-key/test')}>Connection test</button>
                )}
                {settings?.otchartsKeySet && settings?.source === 'dashboard' && (
                  <button type="button" className={dangerCls + ' px-4 py-2.5 text-sm'} onClick={clearKey}>Key মুছুন</button>
                )}
              </form>
              <p className="mt-3 text-xs leading-relaxed text-fox-muted">
                🔒 Key-টা শুধু server-এ সেভ থাকে, সেভ করার পর আর কখনো পুরা key দেখানো হয় না (শুধু শেষ ৪ অক্ষর)।
                Key কারো সাথে share করো না, chat-এও পাঠাইও না।
              </p>
            </Card>

            <Card title="Twelve Data API Key (Forex / Real Market)">
              <p className="mb-3 text-sm text-fox-muted">
                {settings?.twelvedataKeySet
                  ? <>✅ Key সেট করা আছে{settings.twelvedataKeyLast4 ? <> (শেষ ৪ অক্ষর: <b className="text-white">…{settings.twelvedataKeyLast4}</b>)</> : null}। নতুন key বসালে পুরানটা বদলে যাবে।</>
                  : <>⚠ এখনো কোনো key সেট করা নেই — Forex / Real Market signal আসবে না। Twelve Data থেকে copy করা key-টা নিচে বসাইয়া সেভ করো।</>}
              </p>
              <form className="grid gap-3 sm:grid-cols-[1fr_auto_auto_auto]" onSubmit={saveTdKey}>
                <input className={inputCls} type="password" autoComplete="off" placeholder="Twelve Data API key এখানে বসাও"
                  value={tdKeyInput} onChange={(e) => setTdKeyInput(e.target.value)} required />
                <button className={btnCls}>সেভ করুন</button>
                {settings?.twelvedataKeySet && (
                  <button type="button" className={ghostCls + ' px-4 py-2.5 text-sm'} onClick={() => testKey('/api/admin/settings/twelvedata-key/test')}>Connection test</button>
                )}
                {settings?.twelvedataKeySet && settings?.twelvedataSource === 'dashboard' && (
                  <button type="button" className={dangerCls + ' px-4 py-2.5 text-sm'} onClick={clearTdKey}>Key মুছুন</button>
                )}
              </form>
              <p className="mt-3 text-xs leading-relaxed text-fox-muted">
                🔒 Key-টা শুধু server-এ সেভ থাকে, সেভ করার পর আর কখনো পুরা key দেখানো হয় না (শুধু শেষ ৪ অক্ষর)।
                Key কারো সাথে share করো না, chat-এও পাঠাইও না।
              </p>
              <p className="mt-2 text-xs leading-relaxed text-amber-400">
                ⚠ Twelve Data free plan শুধু নিজের personal testing-এর জন্য — অন্য user-দের দেখানো/ব্যবসার কাজে ব্যবহার করা যাবে না।
                Limit-ও কম (প্রায় মিনিটে ৮টা, দিনে ৮০০টা request), বেশি ব্যবহারে signal আটকে যেতে পারে।
              </p>
            </Card>

            <Card title="নতুন ইউজার তৈরি করুন">
              <form className="grid gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault();
                act(() => api('/api/admin/users', { method: 'POST', body: JSON.stringify(newUser) }), 'ইউজার তৈরি হয়েছে ✅')
                  .then(() => setNewUser({ username: '', password: '', role: 'user' })); }}>
                <input className={inputCls} placeholder="Username" value={newUser.username} required
                  onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} />
                <input className={inputCls} type="password" placeholder="পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)" value={newUser.password} required
                  onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} />
                <select className={inputCls} value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
                  <option value="user">User</option><option value="admin">Admin</option>
                </select>
                <button className={btnCls}>তৈরি করুন</button>
              </form>
            </Card>

            <Card title="ইউজার লিস্ট">
              <div className="overflow-x-auto"><table className="w-full text-left text-sm">
                <thead><tr className="text-fox-muted"><th className="py-2">Username</th><th>Role</th><th>অবস্থা</th><th>সিগন্যাল</th><th>Win/Loss</th><th>শেষ সিগন্যাল</th><th>তৈরি</th><th>অ্যাকশন</th></tr></thead>
                <tbody>{users.map((u) => (
                  <tr key={u.id} className="border-t border-fox-green/15">
                    <td className="py-2 font-bold">{u.username}</td><td>{u.role}</td>
                    <td className={u.enabled ? 'text-fox-green' : 'text-fox-red'}>{u.enabled ? 'চালু' : 'বন্ধ'}</td>
                    <td>{u.signal_count}</td><td>{u.win_count}/{u.loss_count}</td><td className="text-fox-muted">{u.last_signal_at ? fmtTime(u.last_signal_at) : '—'}</td><td className="text-fox-muted">{fmtTime(u.created_at)}</td>
                    <td className="space-x-2 py-2">
                      {u.enabled
                        ? <button className={dangerCls} onClick={() => act(() => api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: false }) }), 'ইউজার বন্ধ করা হয়েছে')}>বন্ধ করুন</button>
                        : <button className={ghostCls} onClick={() => act(() => api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: true }) }), 'ইউজার চালু করা হয়েছে')}>চালু করুন</button>}
                      <button className={ghostCls} onClick={() => { const pw = prompt(`${u.username}-এর নতুন পাসওয়ার্ড দাও (কমপক্ষে ৬ অক্ষর):`);
                        if (pw) act(() => api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: JSON.stringify({ password: pw }) }), 'পাসওয়ার্ড বদলানো হয়েছে'); }}>পাসওয়ার্ড রিসেট</button>
                    </td>
                  </tr>))}
                </tbody></table></div>
            </Card>

            <Card title="সাম্প্রতিক সিগন্যাল (সব ইউজার)">
              <div className="overflow-x-auto"><table className="w-full text-left text-sm">
                <thead><tr className="text-fox-muted"><th className="py-2">সময়</th><th>ইউজার</th><th>পেয়ার</th><th>TF</th><th>দিক</th><th>স্ট্রেংথ</th><th>রেজাল্ট</th></tr></thead>
                <tbody>{signals.map((s) => (
                  <tr key={s.id} className="border-t border-fox-green/15">
                    <td className="py-2 text-fox-muted">{fmtTime(s.created_at)}</td><td>{s.username}</td><td>{s.pair}{s.test_mode ? ' (TEST)' : ''}</td>
                    <td>{s.timeframe}</td>
                    <td className={s.direction === 'UP' ? 'text-fox-green' : s.direction === 'DOWN' ? 'text-fox-red' : 'text-amber-400'}>{s.direction}</td>
                    <td>{s.strength}</td><td>{s.outcome}</td>
                  </tr>))}
                </tbody></table></div>
              {!signals.length && <p className="text-center text-fox-muted">এখনো কোনো সিগন্যাল নেই।</p>}
            </Card>
          </>
        )}
        <p className="mt-6 text-center text-[11px] leading-relaxed text-fox-muted">Foxza AI Admin · সিগন্যাল লাভের গ্যারান্টি নয়; ট্রেডিংয়ে ঝুঁকি আছে।</p>
      </div>
    </div>
  );
}
