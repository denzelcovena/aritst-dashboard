import React, { useState, useEffect, useMemo, useCallback } from 'react';
import './App.css';
import { supabase } from './supabaseClient';
import {
  ComposedChart, BarChart, Area, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, ReferenceLine,
} from 'recharts';

const GREEN = '#4ade80', AMBER = '#fbbf24', AXIS = { fill: '#8b8b93', fontSize: 11 };

/* ---------- date + number helpers (local time, so Phoenix posts land on the right day) ---------- */
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
const addDays = (k, n) => { const d = new Date(k + 'T00:00:00'); d.setDate(d.getDate() + n); return key(d); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);
const today = () => key(new Date());
const inR = (k, r) => k >= r.start && k <= r.end;
const num = (n) => (n ?? 0).toLocaleString();
const compact = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1).replace('.0', '') + 'k' : String(Math.round(n)));
const fmt = (k) => new Date(k + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const pct = (cur, prev) => (prev ? ((cur - prev) / prev) * 100 : null);
const sumBy = (m, r) => { let n = 0; for (let k = r.start; k <= r.end; k = addDays(k, 1)) n += m[k] || 0; return n; };
const hue = (s) => [...(s || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

const PRESETS = [['yesterday', 'Yesterday'], ['7', '7d'], ['30', '30d'], ['90', '90d'], ['custom', 'Custom']];
function getRange(preset, cFrom, cTo) {
  const t = today();
  if (preset === 'yesterday') { const y = addDays(t, -1); return { start: y, end: y }; }
  if (preset === 'custom') {
    const end = cTo || t; let start = cFrom || addDays(end, -29);
    if (start > end) start = end;
    if (daysBetween(start, end) > 364) start = addDays(end, -364); // custom maxes out at one year
    return { start, end };
  }
  return { start: addDays(t, -(+preset - 1)), end: t };
}

async function fetchAll(table, cols, order) {
  let all = [], from = 0;
  for (;;) {
    const { data, error } = await supabase.from(table).select(cols).order(order).range(from, from + 999);
    if (error) throw error;
    all = all.concat(data);
    if (data.length < 1000) return all;
    from += 1000;
  }
}

/* ---------- account rating ---------- */
function accountStats(posts, range) {
  const m = {};
  posts.filter((p) => inR(p.k, range)).forEach((p) => {
    const a = m[p.account_name] || (m[p.account_name] = { name: p.account_name, posts: 0, views: 0, inter: 0, best: null });
    a.posts++; a.views += p.views || 0;
    a.inter += (p.likes || 0) + (p.comments || 0) + (p.shares || 0);
    if (!a.best || (p.views || 0) > (a.best.views || 0)) a.best = p;
  });
  return Object.values(m).map((a) => ({ ...a, avg: a.views / a.posts, eng: a.views ? a.inter / a.views : 0 }));
}
function rate(list, prevList, names = []) {
  const mA = Math.max(...list.map((a) => a.avg), 1), mE = Math.max(...list.map((a) => a.eng), 0.0001);
  const empty = names.filter((n) => !list.some((a) => a.name === n))
    .map((n) => ({ name: n, posts: 0, views: 0, inter: 0, best: null, avg: 0, eng: 0 }));
  return [...list, ...empty].map((a) => {
    const p = prevList.find((x) => x.name === a.name);
    return { ...a, score: Math.round(100 * (0.6 * (a.avg / mA) + 0.4 * (a.eng / mE))), trend: p && p.views ? ((a.views - p.views) / p.views) * 100 : null };
  }).sort((x, y) => y.score - x.score);
}

/* ---------- small pieces ---------- */
const Delta = ({ v }) => (v == null ? null : <span className={'delta ' + (v >= 0 ? 'up' : 'down')}>{v >= 0 ? '+' : ''}{v.toFixed(0)}%</span>);
const Tip = ({ active, payload, label }) => !active || !payload?.length ? null : (
  <div className="tip"><b>{fmt(label)}</b>{payload.map((p) => <div key={p.dataKey}>{p.name}: {num(p.value)}</div>)}</div>
);
const Tile = ({ label, value, delta }) => (
  <div className="card tile"><div className="lbl">{label}</div><div className="mid">{value}</div><Delta v={delta} /></div>
);

function AccountsList({ rows, limit }) {
  if (!rows.length) return <p className="mute">No TikTok posts in this range yet.</p>;
  return (
    <div className="acctlist">
      {rows.slice(0, limit || rows.length).map((a, i) => {
        const tier = a.posts === 0 ? ['No posts', 'warn'] : a.score >= 70 ? ['Top', 'ok'] : a.score >= 40 ? ['Steady', 'warn'] : ['Needs work', 'bad'];
        return (
          <div className="acct" key={a.name}>
            <span className="rank">{i + 1}</span>
            <div className="acctname"><b>@{a.name}</b>
              {a.best?.video_url && <a href={a.best.video_url} target="_blank" rel="noopener noreferrer">Best video</a>}
            </div>
            <div className="meter"><i style={{ width: a.score + '%' }} /></div>
            <span className="score">{a.score}</span>
            <span className={'tag ' + tier[1]}>{tier[0]}</span>
            <span className="cell">{a.posts} posts</span>
            <span className="cell">{compact(a.avg)} avg views</span>
            <span className="cell">{(a.eng * 100).toFixed(1)}% eng.</span>
            <span className="cell"><Delta v={a.trend} /></span>
          </div>
        );
      })}
    </div>
  );
}

function SimpleForm({ title, table, fields, reload }) {
  const [v, setV] = useState({}); const [msg, setMsg] = useState('');
  async function save() {
    const row = {};
    fields.forEach((f) => { if (v[f.k] !== undefined && v[f.k] !== '') row[f.k] = f.type === 'number' ? parseInt(v[f.k], 10) : v[f.k]; });
    const { error } = await supabase.from(table).insert([row]);
    setMsg(error ? 'Could not save: ' + error.message : 'Saved');
    if (!error) { setV({}); reload(); }
  }
  return (
    <section className="card">
      <h2>{title}</h2>
      <div className="form">
        {fields.map((f) => (
          <label key={f.k}><span className="lbl">{f.label}</span>
            <input type={f.type} value={v[f.k] ?? ''} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} />
          </label>
        ))}
      </div>
      <button className="btn" onClick={save}>Save</button> <span className="mute">{msg}</span>
    </section>
  );
}

function ManualLogger({ manual, reload }) {
  const [date, setDate] = useState(today()); const [platform, setPlatform] = useState('Instagram'); const [msg, setMsg] = useState('');
  async function add(n) {
    const { error } = await supabase.from('manual_posts').insert([{ post_date: date, platform, posts: n }]);
    setMsg(error ? 'Could not save: ' + error.message : `Added ${n} ${platform} post${n > 1 ? 's' : ''} to ${fmt(date)}`);
    if (!error) reload();
  }
  async function del(id) { await supabase.from('manual_posts').delete().eq('id', id); reload(); }
  const recent = [...manual].sort((a, b) => b.post_date.localeCompare(a.post_date)).slice(0, 8);
  return (
    <section className="card">
      <h2>Log posts from other platforms</h2>
      <p className="mute">Pick the day and platform, then tap how many you posted.</p>
      <div className="row">
        <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
        <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
          {['Instagram', 'YouTube Shorts', 'Facebook', 'Other'].map((p) => <option key={p}>{p}</option>)}
        </select>
        {[1, 2, 3, 4].map((n) => <button key={n} className="btn" onClick={() => add(n)}>+{n}</button>)}
      </div>
      <p className="mute">{msg}</p>
      {recent.map((r) => (
        <div className="logrow" key={r.id}><span>{fmt(r.post_date)}</span><span>{r.platform}</span><b>+{r.posts}</b>
          <button className="x" onClick={() => del(r.id)} aria-label="Remove entry">✕</button></div>
      ))}
    </section>
  );
}

/* ---------- app ---------- */
export default function App() {
  const [tab, setTab] = useState('overview');
  const [preset, setPreset] = useState('30');
  const [cFrom, setCFrom] = useState(''); const [cTo, setCTo] = useState('');
  const [acctFilter, setAcctFilter] = useState('all'); const [sort, setSort] = useState('views');
  const [d, setD] = useState({ tt: [], sp: [], ig: [], manual: [], weekly: [], events: [] });
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(null);

  const load = useCallback(async () => {
    try {
      const [tt, sp, ig, manual, weekly, events] = await Promise.all([
        fetchAll('latest_tiktok_snapshot', 'video_id,account_name,video_url,caption,views,likes,comments,shares,posted_at', 'video_id'),
        fetchAll('spotify_stats', 'monthly_listeners,followers,captured_date', 'captured_date'),
        fetchAll('instagram_stats', 'followers,captured_date', 'captured_date'),
        fetchAll('manual_posts', 'id,post_date,platform,posts', 'id').catch(() => []),
        fetchAll('weekly_stats', '*', 'week_of'),
        fetchAll('events', '*', 'event_date'),
      ]);
      setD({ tt, sp, ig, manual, weekly, events });
    } catch (e) { setErr(e.message); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const t = today();
  const range = useMemo(() => getRange(preset, cFrom, cTo), [preset, cFrom, cTo]);
  const len = daysBetween(range.start, range.end) + 1;
  const prev = { start: addDays(range.start, -len), end: addDays(range.start, -1) };

  const posts = useMemo(() => d.tt.filter((r) => r.posted_at).map((r) => ({ ...r, k: key(r.posted_at) })), [d.tt]);
  const ttBy = useMemo(() => { const m = {}; posts.forEach((p) => { m[p.k] = (m[p.k] || 0) + 1; }); return m; }, [posts]);
  const manBy = useMemo(() => { const m = {}; d.manual.forEach((r) => { m[r.post_date] = (m[r.post_date] || 0) + (r.posts || 1); }); return m; }, [d.manual]);
  const countIn = (r) => sumBy(ttBy, r) + sumBy(manBy, r);

  const total = (r) => posts.filter((p) => inR(p.k, r)).reduce((s, p) => ({ v: s.v + (p.views || 0), i: s.i + (p.likes || 0) + (p.comments || 0) + (p.shares || 0) }), { v: 0, i: 0 });
  const cur = total(range), old = total(prev);
  const engNow = cur.v ? (cur.i / cur.v) * 100 : 0, engOld = old.v ? (old.i / old.v) * 100 : 0;

  const sp = d.sp, latest = sp[sp.length - 1], before = sp[sp.length - 2];
  const igLatest = d.ig[d.ig.length - 1];
  const dayDelta = latest && before ? latest.monthly_listeners - before.monthly_listeners : null;
  const baseRow = [...sp].reverse().find((r) => r.captured_date < range.start) || sp.find((r) => r.captured_date >= range.start);
  const gain = latest && baseRow ? latest.monthly_listeners - baseRow.monthly_listeners : null;

  const cs = len < 7 ? addDays(range.end, -13) : range.start;
  const lchart = sp.filter((r) => r.captured_date >= cs && r.captured_date <= range.end)
    .map((r) => ({ k: r.captured_date, listeners: r.monthly_listeners, posts: (ttBy[r.captured_date] || 0) + (manBy[r.captured_date] || 0) }));
  const evs = d.events.filter((e) => lchart.some((r) => r.k === e.event_date));
  const pdays = []; for (let k = cs; k <= range.end; k = addDays(k, 1)) pdays.push({ k, TikTok: ttBy[k] || 0, Other: manBy[k] || 0 });

  const accounts = [...new Set(posts.map((p) => p.account_name))].sort();
  const accts = rate(accountStats(posts, range), accountStats(posts, prev), accounts);
  const active = accts.filter((a) => a.posts > 0);
  const top = posts.filter((p) => inR(p.k, range) && (acctFilter === 'all' || p.account_name === acctFilter))
    .map((p) => ({ ...p, e: p.views ? ((p.likes || 0) + (p.comments || 0) + (p.shares || 0)) / p.views : 0 }))
    .sort((a, b) => (sort === 'views' ? (b.views || 0) - (a.views || 0) : sort === 'likes' ? (b.likes || 0) - (a.likes || 0) : b.e - a.e)).slice(0, 12);

  const readout = [];
  if (gain != null) readout.push(`Listeners are ${gain >= 0 ? 'up' : 'down'} ${num(Math.abs(gain))} over this range while ${countIn(range)} posts went out.`);
  if (active.length > 1) {
    readout.push(`@${active[0].name} is your strongest account at ${compact(active[0].avg)} average views per post.`);
    readout.push(`@${active[active.length - 1].name} is trailing at ${compact(active[active.length - 1].avg)}. Try its aesthetic on a stronger account's format.`);
  }

  const TITLES = {
    overview: ['Overview', 'Listeners first, then the posting that moves them.'],
    top: ['Top posts', 'Your best videos in this range. Tap one to open it on TikTok.'],
    accounts: ['Accounts', 'Each account rated on average views and engagement.'],
    log: ['Log', 'Add posts from other platforms, weekly stats and events.'],
  };
  const NAV = [['overview', 'Overview'], ['top', 'Top posts'], ['accounts', 'Accounts'], ['log', 'Log']];

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">Denzel Covena</div>
        <div className="navlabel">Dashboard</div>
        <nav>{NAV.map(([k, l]) => <button key={k} className={'nav' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{l}</button>)}</nav>
      </aside>

      <main className="main">
        <h1>{TITLES[tab][0]}</h1>
        <p className="sub">{TITLES[tab][1]}</p>

        {tab !== 'log' && (
          <div className="bar">
            <div className="pills">{PRESETS.map(([v, l]) => <button key={v} className={'pill' + (preset === v ? ' on' : '')} onClick={() => setPreset(v)}>{l}</button>)}</div>
            {preset === 'custom' && (
              <div className="row">
                <input type="date" value={range.start} max={t} onChange={(e) => setCFrom(e.target.value)} />
                <span className="mute">to</span>
                <input type="date" value={range.end} max={t} onChange={(e) => setCTo(e.target.value)} />
              </div>
            )}
            <span className="mute">{fmt(range.start)}{len > 1 ? ' – ' + fmt(range.end) : ''}</span>
          </div>
        )}

        {err && <p className="err">Could not load data: {err}</p>}
        {loading && <p className="mute">Loading…</p>}

        {!loading && tab === 'overview' && (<>
          <section className="card hero">
            <div className="herohead">
              <div>
                <div className="lbl">Monthly listeners</div>
                <div className="big">{latest ? num(latest.monthly_listeners) : '—'}</div>
                <div className="herosub">
                  {dayDelta != null && <span className={'delta ' + (dayDelta >= 0 ? 'up' : 'down')}>{dayDelta >= 0 ? '+' : ''}{num(dayDelta)} since last update</span>}
                  {gain != null && <span className="mute">{gain >= 0 ? '+' : ''}{num(gain)} over {len === 1 ? 'the day' : len + ' days'}</span>}
                </div>
              </div>
              <div className="minis">
                <div><span className="lbl">Spotify followers</span><b>{num(latest?.followers)}</b></div>
                <div><span className="lbl">Instagram followers</span><b>{num(igLatest?.followers)}</b></div>
              </div>
            </div>
            {lchart.length < 2 ? <p className="mute">Not enough listener data in this range yet.</p> : (
              <ResponsiveContainer width="100%" height={300}>
                <ComposedChart data={lchart} margin={{ top: 10, right: 0, left: 0, bottom: 0 }}>
                  <defs><linearGradient id="lg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={GREEN} stopOpacity={0.35} /><stop offset="100%" stopColor={GREEN} stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke="#26262a" vertical={false} />
                  <XAxis dataKey="k" tickFormatter={fmt} tick={AXIS} axisLine={false} tickLine={false} minTickGap={30} />
                  <YAxis yAxisId="l" domain={['auto', 'auto']} width={52} tick={AXIS} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="r" orientation="right" hide domain={[0, (m) => Math.max(m * 4, 4)]} />
                  <Tooltip content={<Tip />} />
                  <Bar yAxisId="r" dataKey="posts" name="Posts" fill="#52525b" radius={[3, 3, 0, 0]} />
                  <Area yAxisId="l" type="monotone" dataKey="listeners" name="Listeners" stroke={GREEN} strokeWidth={2.5} fill="url(#lg)" />
                  {evs.map((e) => <ReferenceLine key={e.id} yAxisId="l" x={e.event_date} stroke={AMBER} strokeDasharray="4 4" />)}
                </ComposedChart>
              </ResponsiveContainer>
            )}
            <div className="legend"><span><i style={{ background: GREEN }} />Listeners</span><span><i style={{ background: '#52525b' }} />Posts per day</span><span><i style={{ background: AMBER }} />Events</span></div>
          </section>

          <div className="tiles">
            <Tile label="Posts" value={countIn(range)} delta={pct(countIn(range), countIn(prev))} />
            <Tile label="TikTok views" value={compact(cur.v)} delta={pct(cur.v, old.v)} />
            <Tile label="Engagement" value={engNow.toFixed(1) + '%'} delta={pct(engNow, engOld)} />
          </div>

          <section className="card">
            <div className="cardhead"><h2>Posts going out</h2><span className="mute">TikTok plus posts you logged</span></div>
            <div className="quad">
              {[['Yesterday', countIn({ start: addDays(t, -1), end: addDays(t, -1) })], ['Last 7 days', countIn({ start: addDays(t, -6), end: t })],
                ['Last 30 days', countIn({ start: addDays(t, -29), end: t })], ['Last 90 days', countIn({ start: addDays(t, -89), end: t })]]
                .map(([l, v]) => <div key={l}><div className="lbl">{l}</div><div className="mid">{v}</div></div>)}
            </div>
            <ResponsiveContainer width="100%" height={150}>
              <BarChart data={pdays} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                <XAxis dataKey="k" tickFormatter={fmt} tick={AXIS} axisLine={false} tickLine={false} minTickGap={30} />
                <YAxis width={28} allowDecimals={false} tick={AXIS} axisLine={false} tickLine={false} />
                <Tooltip content={<Tip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                <Bar dataKey="TikTok" stackId="a" fill={GREEN} />
                <Bar dataKey="Other" stackId="a" fill="#a1a1aa" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </section>

          <div className="two">
            <section className="card">
              <div className="cardhead"><h2>Account ranking</h2><button className="link" onClick={() => setTab('accounts')}>See all</button></div>
              <AccountsList rows={accts} limit={5} />
            </section>
            <section className="card">
              <h2>Read-out</h2>
              {readout.length ? readout.map((r, i) => <p key={i} className="readout">{r}</p>) : <p className="mute">Needs listener and post data in this range.</p>}
            </section>
          </div>
        </>)}

        {!loading && tab === 'top' && (<>
          <div className="bar">
            <select value={acctFilter} onChange={(e) => setAcctFilter(e.target.value)}>
              <option value="all">All accounts</option>{accounts.map((a) => <option key={a} value={a}>@{a}</option>)}
            </select>
            <div className="pills">{[['views', 'Views'], ['likes', 'Likes'], ['eng', 'Engagement']].map(([v, l]) => <button key={v} className={'pill' + (sort === v ? ' on' : '')} onClick={() => setSort(v)}>{l}</button>)}</div>
          </div>
          {!top.length && <p className="mute">No posts match this range and account.</p>}
          <div className="grid">
            {top.map((p, i) => (
              <a key={p.video_id} className="post" href={p.video_url} target="_blank" rel="noopener noreferrer">
                <div className="thumb" style={{ background: `linear-gradient(160deg, hsl(${hue(p.account_name)} 55% 40%), hsl(${(hue(p.account_name) + 45) % 360} 60% 20%))` }}>
                  <span className="rankpill">#{i + 1}</span><span className="who">@{p.account_name}</span>
                </div>
                <div className="postbody">
                  <div className="cap">{p.caption || 'No caption'}</div>
                  <div className="stats"><b>{compact(p.views || 0)}</b> views <b>{compact(p.likes || 0)}</b> likes <b>{(p.e * 100).toFixed(1)}%</b></div>
                  <div className="mute">{fmt(p.k)}</div>
                </div>
              </a>
            ))}
          </div>
        </>)}

        {!loading && tab === 'accounts' && <section className="card"><AccountsList rows={accts} /></section>}

        {!loading && tab === 'log' && (<>
          <ManualLogger manual={d.manual} reload={load} />
          <SimpleForm title="Weekly stats" table="weekly_stats" reload={load} fields={[
            { k: 'week_of', label: 'Week of', type: 'date' }, { k: 'streams', label: 'Streams', type: 'number' },
            { k: 'saves', label: 'Saves', type: 'number' }, { k: 'playlist_adds', label: 'Playlist adds', type: 'number' }]} />
          <SimpleForm title="Event" table="events" reload={load} fields={[
            { k: 'event_date', label: 'Date', type: 'date' }, { k: 'event_name', label: 'Name', type: 'text' },
            { k: 'event_type', label: 'Type (release, show, playlist, collab, ad)', type: 'text' }]} />
        </>)}
      </main>
    </div>
  );
}
