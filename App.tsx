import { useEffect, useMemo, useState } from 'react';
import { sb, Note } from './lib/supabase';
import { parseSerial, fmt, compress, normalize } from './lib/serial';
import { exportJson, importJson } from './lib/json';
const pad = (n: number) => String(n).padStart(3, '0');

const UNIT = 200000, TARGET = 200;
const uzs = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ') + ' UZS';
const MILESTONES = [25, 50, 75, 100];

function Login() {
  const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState(''); const [up, setUp] = useState(false);
  const go = async () => { const { error } = up ? await sb.auth.signUp({ email, password: pw }) : await sb.auth.signInWithPassword({ email, password: pw }); if (error) setErr(error.message); };
  return (<main className="min-h-screen grid place-items-center p-6">
    <div className="glass w-full max-w-sm p-8 space-y-4">
      <h1 className="font-display text-3xl text-gold">40 million</h1>
      <input aria-label="Email" className="inp" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
      <input aria-label="Password" className="inp" type="password" placeholder="Password (8+ characters)" value={pw} onChange={e => setPw(e.target.value)} />
      {err && <p role="alert" className="text-red-300 text-sm">{err}</p>}
      <button className="btn w-full" onClick={go}>{up ? 'Create account' : 'Sign in'}</button>
      <button className="text-sm text-gold/70" onClick={() => setUp(!up)}>{up ? 'I have an account' : 'Create an account'}</button>
    </div></main>);
}

export default function App() {
  const [user, setUser] = useState<any>(undefined);
  const [notes, setNotes] = useState<Note[]>([]);
  const [log, setLog] = useState<any[]>([]);
  const [serial, setSerial] = useState(''); const [text, setText] = useState(''); const [file, setFile] = useState<File | null>(null);
  const [msg, setMsg] = useState<{ t: 'ok' | 'err'; s: string; dup?: Note } | null>(null);
  const [q, setQ] = useState(''); const [filter, setFilter] = useState<'all' | 'done' | 'pending'>('all'); const [sort, setSort] = useState<'date' | 'serial'>('date');
  const [sel, setSel] = useState<Note | null>(null); const [ed, setEd] = useState<{ serial: string; note: string } | null>(null); const [flash, setFlash] = useState<string | null>(null); const [fresh, setFresh] = useState<string | null>(null); const [won, setWon] = useState(false);
  const [busy, setBusy] = useState(false); const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => { sb.auth.getSession().then(({ data }) => setUser(data.session?.user ?? null)); const { data } = sb.auth.onAuthStateChange((_, s) => setUser(s?.user ?? null)); return () => data.subscription.unsubscribe(); }, []);
  const load = async () => {
    const [a, b] = await Promise.all([sb.from('banknotes').select('*').order('created_at', { ascending: false }), sb.from('activity_log').select('*').order('created_at', { ascending: false }).limit(50)]);
    if (a.error) return setMsg({ t: 'err', s: a.error.message });
    setNotes(a.data as Note[]); setLog(b.data ?? []);
    const paths = (a.data as Note[]).filter(n => n.photo_path).map(n => n.photo_path!);
    if (paths.length) { const { data } = await sb.storage.from('notes').createSignedUrls(paths, 3600); const m: Record<string, string> = {}; data?.forEach(d => { if (d.path && d.signedUrl) m[d.path] = d.signedUrl; }); setUrls(m); }
  };
  useEffect(() => { if (user) load(); }, [user]);

  const count = notes.length, done = notes.filter(n => n.status === 'done').length, pct = Math.round(count / TARGET * 100);
  const add = async () => {
    const s = parseSerial(serial);
    if (!s) return setMsg({ t: 'err', s: 'Enter two letters and seven digits, like AB 1234567.' });
    const local = notes.find(n => n.serial_norm === normalize(serial));
    if (local) { flashDup(local); return setMsg({ t: 'err', s: 'This banknote is already collected.', dup: local }); }
    setBusy(true);
    try {
      let path: string | null = null;
      if (file) { const blob = await compress(file); path = `${user.id}/${crypto.randomUUID()}.jpg`; const { error } = await sb.storage.from('notes').upload(path, blob, { contentType: 'image/jpeg' }); if (error) throw error; }
      const { data, error } = await sb.rpc('add_banknote', { p_prefix: s.prefix, p_digits: s.digits, p_photo: path, p_note: text || null });
      if (error) throw new Error(error.message.includes('TARGET_REACHED') ? 'All 200 banknotes are collected.' : error.message);
      if (!data.ok) { if (path) await sb.storage.from('notes').remove([path]); flashDup(data.existing); setMsg({ t: 'err', s: 'Duplicate rejected. Nothing was counted.', dup: data.existing }); }
      else { setFresh(data.note.id); setTimeout(() => setFresh(null), 1500); setMsg({ t: 'ok', s: `${fmt(s.prefix, s.digits)} added to cell ${pad(data.note.cell_no)}.` }); setSerial(''); setText(''); setFile(null); }
      await load();
    } catch (e: any) { setMsg({ t: 'err', s: e.message }); } finally { setBusy(false); }
  };
  const flashDup = (n: Note) => { setFlash(n.id); document.getElementById('grid')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => setFlash(null), 2000); };
  const focusAdd = () => { setSel(null); const el = document.getElementById('serial-input') as HTMLInputElement | null; el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.focus(); };
  const saveEdit = async () => {
    if (!sel || !ed) return; const s = parseSerial(ed.serial);
    if (!s) return setMsg({ t: 'err', s: 'Enter two letters and seven digits, like AB 1234567.' });
    const { error } = await sb.from('banknotes').update({ prefix: s.prefix, digits: s.digits, note: ed.note || null }).eq('id', sel.id);
    if (error) return setMsg({ t: 'err', s: error.code === '23505' ? 'Another banknote already has that serial.' : error.message });
    setEd(null); setSel(null); load();
  };
  const swapPhoto = async (f: File) => {
    if (!sel) return; try { const path = `${user.id}/${crypto.randomUUID()}.jpg`; const { error } = await sb.storage.from('notes').upload(path, await compress(f), { contentType: 'image/jpeg' }); if (error) throw error;
      await sb.from('banknotes').update({ photo_path: path }).eq('id', sel.id); if (sel.photo_path) await sb.storage.from('notes').remove([sel.photo_path]); setSel(null); load(); } catch (e: any) { setMsg({ t: 'err', s: e.message }); }
  };
  const toggle = async (n: Note) => { await sb.from('banknotes').update({ status: n.status === 'done' ? 'pending' : 'done' }).eq('id', n.id); load(); };
  const del = async (n: Note) => { if (!confirm(`Delete ${fmt(n.prefix, n.digits)}? This lowers your total.`)) return; await sb.from('banknotes').delete().eq('id', n.id); if (n.photo_path) await sb.storage.from('notes').remove([n.photo_path]); setSel(null); load(); };
  const shown = useMemo(() => notes.filter(n => (filter === 'all' || n.status === filter) && n.serial_norm.includes(normalize(q)))
    .sort((a, b) => sort === 'serial' ? a.serial_norm.localeCompare(b.serial_norm) : +new Date(b.created_at) - +new Date(a.created_at)), [notes, q, filter, sort]);
  const days = useMemo(() => { const m: Record<string, number> = {}; notes.forEach(n => { const d = n.created_at.slice(0, 10); m[d] = (m[d] || 0) + 1; }); return Object.entries(m).sort().reverse().slice(0, 7); }, [notes]);

  useEffect(() => { if (count === TARGET) setWon(true); }, [count]);
  if (user === undefined) return <p className="p-8 text-gold">Loading…</p>;
  if (!user) return <Login />;
  const reached = MILESTONES.filter(m => pct >= m);
  return (<main className="max-w-5xl mx-auto p-4 sm:p-8 space-y-6">
    <header className="flex justify-between items-center"><h1 className="font-display text-2xl text-gold">40 million UZS</h1>
      <button className="text-sm text-gold/70" onClick={() => sb.auth.signOut()}>Sign out</button></header>

    <section className="glass p-6 sm:p-10" aria-label="Progress">
      <p className="font-display text-5xl sm:text-7xl text-gold">{uzs(count * UNIT)}</p>
      <p className="text-emerald-100/70 mt-1">{count} of {TARGET} banknotes · {uzs((TARGET - count) * UNIT)} to go · {TARGET - count} left</p>
      <div className="h-2 bg-black/30 rounded-full mt-6 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-gradient-to-r from-amber-200 to-amber-500 transition-all duration-700" style={{ width: pct + '%' }} /></div>
      <p className="mt-3 text-sm text-emerald-100/70">{pct}% collected · {done} marked done{reached.length ? ` · reached ${reached[reached.length - 1]}%` : ''}</p>
      {pct >= 100 && <p className="mt-4 font-display text-2xl text-gold">40 000 000 UZS reached. Every note is accounted for.</p>}
    </section>

    <section id="grid" className={`glass p-4 sm:p-6 ${count === TARGET ? 'gold-glow' : ''}`} aria-label="Savings grid">
      <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5 sm:gap-2">
        {Array.from({ length: TARGET }, (_, i) => i + 1).map(no => { const n = notes.find(x => x.cell_no === no);
          const cls = !n ? 'cell-empty' : n.status === 'done' ? 'cell-done' : 'cell-reg';
          return (<button key={no} onClick={() => n ? setSel(n) : focusAdd()} aria-label={n ? `Cell ${pad(no)}, ${fmt(n.prefix, n.digits)}, ${n.status}` : `Cell ${pad(no)}, empty`}
            className={`cell ${cls} ${sel?.id === n?.id && n ? 'cell-sel' : ''} ${n && fresh === n.id ? 'cell-pop' : ''} ${n && flash === n.id ? 'cell-dup' : ''}`}>
            <span className="text-[10px] sm:text-xs">{pad(no)}</span>{n?.status === 'done' && <span aria-hidden>✓</span>}</button>); })}
      </div>
    </section>

    <section className="glass p-6 space-y-3" aria-label="Add banknote">
      <h2 className="font-display text-xl text-gold">Add a banknote{count < TARGET ? ` · next cell ${pad(Array.from({ length: TARGET }, (_, i) => i + 1).find(i => !notes.some(n => n.cell_no === i))!)}` : ''}</h2>
      <div className="grid sm:grid-cols-2 gap-3">
        <input id="serial-input" aria-label="Serial number" className="inp" placeholder="AB 1234567" value={serial} onChange={e => setSerial(e.target.value)} />
        <input aria-label="Note" className="inp" placeholder="Note (optional)" value={text} onChange={e => setText(e.target.value)} />
      </div>
      <input aria-label="Photo" type="file" accept="image/*" capture="environment" className="text-sm" onChange={e => setFile(e.target.files?.[0] ?? null)} />
      {file && <img alt="Preview" className="h-32 rounded-lg" src={URL.createObjectURL(file)} />}
      <button className="btn" disabled={busy} onClick={add}>{busy ? 'Saving…' : 'Add banknote'}</button>
      {msg && <div role="alert" className={msg.t === 'ok' ? 'text-emerald-300' : 'text-red-300'}>{msg.s}
        {msg.dup && <p className="text-sm text-emerald-100/80">Existing record: {fmt(msg.dup.prefix, msg.dup.digits)}, added {new Date(msg.dup.created_at).toLocaleString()}, {msg.dup.status}.</p>}</div>}
    </section>

    <section className="glass p-6 space-y-4" aria-label="Banknotes">
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search" className="inp flex-1 min-w-40" placeholder="Search serial" value={q} onChange={e => setQ(e.target.value)} />
        <select aria-label="Filter" className="inp w-auto" value={filter} onChange={e => setFilter(e.target.value as any)}><option value="all">All</option><option value="done">Done</option><option value="pending">Pending</option></select>
        <select aria-label="Sort" className="inp w-auto" value={sort} onChange={e => setSort(e.target.value as any)}><option value="date">Newest</option><option value="serial">Serial</option></select>
      </div>
      {!shown.length && <p className="text-emerald-100/60">{count ? 'No banknotes match.' : 'No banknotes yet. Add your first one above.'}</p>}
      <ul className="grid sm:grid-cols-2 gap-3">{shown.map(n => (<li key={n.id} className="flex gap-3 p-3 rounded-xl bg-black/20">
        {n.photo_path && urls[n.photo_path] ? <img alt={`Banknote ${n.serial_norm}`} src={urls[n.photo_path]} className="w-20 h-14 object-cover rounded" /> : <div className="w-20 h-14 rounded bg-black/30" />}
        <div className="flex-1 min-w-0"><p className="font-semibold tracking-wider">{fmt(n.prefix, n.digits)}</p><p className="text-xs text-emerald-100/60 truncate">{new Date(n.created_at).toLocaleDateString()}{n.note ? ' · ' + n.note : ''}</p>
          <div className="flex gap-3 text-sm mt-1"><button className="text-gold" onClick={() => toggle(n)}>{n.status === 'done' ? 'Undo done' : 'Mark done'}</button><button className="text-red-300" onClick={() => del(n)}>Delete</button></div></div></li>))}</ul>
    </section>

    <section className="grid sm:grid-cols-2 gap-6">
      <div className="glass p-6"><h2 className="font-display text-xl text-gold mb-2">Last 7 active days</h2>{days.map(([d, c]) => <p key={d} className="text-sm">{d}: {c} notes · {uzs(c * UNIT)}</p>)}{!days.length && <p className="text-sm text-emerald-100/60">Nothing yet.</p>}</div>
      <div className="glass p-6"><h2 className="font-display text-xl text-gold mb-2">Activity</h2><ul className="text-sm space-y-1 max-h-40 overflow-auto">{log.map(l => <li key={l.id}>{new Date(l.created_at).toLocaleString()}: {l.event === 'added' ? 'Added' : 'Duplicate rejected'} {l.serial_norm}</li>)}</ul></div>
    </section>

    <section className="glass p-6 flex flex-wrap gap-3 items-center" aria-label="Backup">
      <button className="btn" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([exportJson(notes)], { type: 'application/json' })); a.download = 'uzs-backup.json'; a.click(); }}>Export JSON</button>
      <label className="btn cursor-pointer">Import JSON<input type="file" accept="application/json" hidden onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { const r = await importJson(await f.text()); setMsg({ t: 'ok', s: `Imported ${r.added}. Skipped ${r.duplicates} duplicates and ${r.invalid} invalid.` }); load(); } catch (x: any) { setMsg({ t: 'err', s: x.message }); } e.target.value = ''; }} /></label>
    </section>

    {sel && (<div className="fixed inset-0 bg-black/70 grid place-items-center p-4 z-20" role="dialog" aria-modal="true" onClick={() => { setSel(null); setEd(null); }}>
      <div className="glass bg-emerald-950 w-full max-w-md p-6 space-y-3 max-h-[90vh] overflow-auto" onClick={e => e.stopPropagation()}>
        <h2 className="font-display text-2xl text-gold">Cell {pad(sel.cell_no)}</h2>
        {sel.photo_path && urls[sel.photo_path] ? <img alt={`Banknote ${sel.serial_norm}`} src={urls[sel.photo_path]} className="w-full rounded-lg" /> : <p className="text-sm text-emerald-100/60">No photo saved.</p>}
        {ed ? (<><input aria-label="Serial" className="inp" value={ed.serial} onChange={e => setEd({ ...ed, serial: e.target.value })} /><input aria-label="Note" className="inp" placeholder="Note" value={ed.note} onChange={e => setEd({ ...ed, note: e.target.value })} />
          <label className="block text-sm text-gold">Replace photo <input type="file" accept="image/*" capture="environment" onChange={e => e.target.files?.[0] && swapPhoto(e.target.files[0])} /></label>
          <div className="flex gap-3"><button className="btn" onClick={saveEdit}>Save changes</button><button className="text-gold" onClick={() => setEd(null)}>Cancel</button></div></>) : (<>
          <p className="text-xl tracking-wider">{fmt(sel.prefix, sel.digits)}</p>
          <p className="text-sm text-emerald-100/70">{uzs(UNIT)} · {sel.status === 'done' ? 'Done' : 'Pending'} · added {new Date(sel.created_at).toLocaleString()}</p>
          {sel.note && <p className="text-sm">{sel.note}</p>}
          <div className="flex flex-wrap gap-3 items-center"><button className="btn" onClick={() => toggle(sel).then(() => setSel(null))}>{sel.status === 'done' ? 'Undo done' : 'Mark done'}</button>
            <button className="text-gold" onClick={() => setEd({ serial: fmt(sel.prefix, sel.digits), note: sel.note ?? '' })}>Edit</button><button className="text-red-300" onClick={() => del(sel)}>Delete</button><button className="text-gold/70 ml-auto" onClick={() => setSel(null)}>Close</button></div></>)}
      </div></div>)}

    {won && (<div className="fixed inset-0 z-30 grid place-items-center bg-black/80 p-6 text-center" role="dialog" aria-modal="true" onClick={() => setWon(false)}>
      <div className="win glass bg-emerald-950 p-10"><p className="font-display text-6xl text-gold">200/200</p><p className="font-display text-3xl text-gold mt-2">{uzs(TARGET * UNIT)}</p>
        <p className="font-display text-3xl sm:text-5xl text-gold mt-6">MAQSADGA ERISHDINGIZ!</p><button className="btn mt-8">Close</button></div></div>)}
  </main>);
}
