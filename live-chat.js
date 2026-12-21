(() => {
  const DAY = 864e5;
  const css = `
  .lc-fab{position:fixed;right:20px;bottom:calc(20px + env(safe-area-inset-bottom,0px));z-index:400;width:56px;height:56px;border:0;border-radius:50%;background:var(--grad-orange);color:#fff;cursor:pointer;box-shadow:var(--sh-orange);display:grid;place-items:center}
  .lc-dot{position:absolute;top:2px;right:2px;width:13px;height:13px;border-radius:50%;background:#3AD07A;border:2px solid var(--bg)}
  .lc-box{position:fixed;right:20px;bottom:calc(88px + env(safe-area-inset-bottom,0px));z-index:400;width:min(360px,calc(100vw - 24px));height:min(520px,calc(100dvh - 120px));display:flex;flex-direction:column;background:var(--panel);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--sh-lg);overflow:hidden;color:var(--text)}
  .lc-box [hidden],.lc-box[hidden],.lc-dot[hidden]{display:none!important}
  .lc-head{display:flex;align-items:center;gap:10px;padding:14px 16px;background:var(--panel-2);border-bottom:1px solid var(--border);font:700 15px Sora,sans-serif}
  .lc-head span{flex:1}
  .lc-head button{background:none;border:0;color:var(--text-dim);font-size:20px;cursor:pointer;padding:0 4px}
  .lc-menu{padding:16px;display:grid;gap:10px}
  .lc-opt{text-align:left;padding:14px;border-radius:12px;border:1px solid var(--border);background:var(--panel-2);color:var(--text);font:700 14.5px Manrope,sans-serif;cursor:pointer}
  .lc-opt small{display:block;margin-top:4px;font-weight:600;color:#3AD07A}
  .lc-opt:disabled{opacity:.5;cursor:default}
  .lc-opt:disabled small{color:var(--text-dim)}
  .lc-chat{flex:1;min-height:0;display:flex;flex-direction:column}
  .lc-log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px;font-size:14px}
  .lc-msg{max-width:82%;padding:9px 13px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--panel-2);border:1px solid var(--border);align-self:flex-start}
  .lc-msg.me{align-self:flex-end;background:var(--grad-orange);border-color:transparent;color:#fff}
  .lc-note{color:var(--text-dim);text-align:center;font-size:12.5px;padding:0 12px}
  .lc-row{display:flex;gap:8px;padding:10px;border-top:1px solid var(--border)}
  .lc-row input{flex:1;min-width:0;background:var(--bg-elev);border:1px solid var(--border);border-radius:10px;padding:10px 12px;color:var(--text);font:16px Manrope,sans-serif}
  .lc-row button,.lc-login{border:0;border-radius:10px;padding:10px 16px;background:var(--grad-orange);color:#fff;font:700 14px Manrope,sans-serif;cursor:pointer}`;

  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
  document.body.insertAdjacentHTML('beforeend', `
  <button class="lc-fab" type="button" aria-label="Open support chat">
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/></svg>
    <span class="lc-dot" hidden></span>
  </button>
  <div class="lc-box" role="dialog" aria-label="Support chat" hidden>
    <div class="lc-head"><button type="button" class="lc-back" aria-label="Back" hidden>‹</button><span class="lc-title">Support</span><button type="button" class="lc-close" aria-label="Close">×</button></div>
    <div class="lc-menu">
      <button type="button" class="lc-opt lc-team">Live Team<small>● Active</small></button>
      <button type="button" class="lc-opt" disabled>AI Agent<small>Offline</small></button>
    </div>
    <div class="lc-chat" hidden>
      <div class="lc-log" aria-live="polite"></div>
      <div class="lc-note lc-status"></div>
      <button type="button" class="lc-login" hidden style="margin:12px">Sign in to chat</button>
      <form class="lc-row"><input maxlength="1000" placeholder="Write a message" aria-label="Message"><button>Send</button></form>
    </div>
  </div>`);

  const $ = s => document.querySelector(s);
  const fab = $('.lc-fab'), box = $('.lc-box'), dot = $('.lc-dot'), menu = $('.lc-menu'), chat = $('.lc-chat');
  const back = $('.lc-back'), log = $('.lc-log'), status = $('.lc-status'), form = $('.lc-row'), input = form.querySelector('input'), login = $('.lc-login');
  let user = null, timer = null, delay = 3000;

  const storeKey = () => 'eb_chat_' + user.id;
  const load = () => {
    try { return JSON.parse(localStorage.getItem(storeKey()) || '[]').filter(m => Date.now() - m.t < DAY); }
    catch { return []; }
  };
  const save = list => { try { localStorage.setItem(storeKey(), JSON.stringify(list.slice(-100))); } catch {} };
  const wipe = () => { try { Object.keys(localStorage).filter(k => k.startsWith('eb_chat_')).forEach(k => localStorage.removeItem(k)); } catch {} };
  const chatOpen = () => !box.hidden && !chat.hidden && !document.hidden;

  function render() {
    log.textContent = '';
    const list = user ? load() : [];
    if (user && !list.length) log.innerHTML = '<div class="lc-note">Send a message. Our team will reply here.</div>';
    list.forEach(m => {
      const el = document.createElement('div');
      el.className = 'lc-msg' + (m.me ? ' me' : '');
      el.textContent = m.text;
      log.appendChild(el);
    });
    log.scrollTop = log.scrollHeight;
  }

  async function checkUser() {
    try {
      const res = await fetch('/api/auth/me');
      if (res.ok) user = (await res.json()).user || null;
      else if (res.status === 401) { user = null; wipe(); }
    } catch {}
    login.hidden = !!user;
    form.hidden = !user;
  }

  async function fetchReplies() {
    if (!user) return;
    const list = load();
    const after = Math.max(0, ...list.map(m => m.id || 0));
    const res = await fetch('/api/chat/messages?after=' + after);
    if (!res.ok) return;
    const { messages } = await res.json();
    const fresh = load();
    const added = messages.filter(m => !fresh.some(x => x.id === m.id));
    if (!added.length) return;
    save(fresh.concat(added.map(m => ({ id: m.id, text: m.body, t: m.created_at }))));
    delay = 3000;
    if (chatOpen()) render(); else dot.hidden = false;
  }

  // Checks only while the chat is visible; slows down when quiet
  function poll(wait = 0) {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!chatOpen() || !user) return;
      try { await fetchReplies(); } catch {}
      delay = Math.min(delay * 1.2, 20000);
      poll(delay);
    }, wait);
  }

  function show(view) {
    menu.hidden = view !== 'menu';
    chat.hidden = view !== 'chat';
    back.hidden = view !== 'chat';
    $('.lc-title').textContent = view === 'chat' ? 'Live Team' : 'Support';
  }

  fab.onclick = () => { box.hidden = !box.hidden; if (!box.hidden) { delay = 3000; poll(); } };
  $('.lc-close').onclick = () => { box.hidden = true; };
  back.onclick = () => show('menu');
  $('.lc-team').onclick = async () => {
    show('chat'); dot.hidden = true; status.textContent = '';
    await checkUser(); render(); delay = 3000; poll();
  };
  login.onclick = () => { box.hidden = true; show('menu'); document.getElementById('topSignInBtn')?.click(); };
  document.addEventListener('visibilitychange', () => { if (chatOpen()) poll(); });
  document.addEventListener('click', e => { if (e.target.closest('[id*="logout" i],[id*="signout" i]')) { wipe(); user = null; box.hidden = true; show('menu'); } }, true);

  form.onsubmit = async e => {
    e.preventDefault();
    const text = input.value.trim(), btn = form.querySelector('button');
    if (!text || btn.disabled) return;
    btn.disabled = true; status.textContent = 'Sending…';
    try {
      const res = await fetch('/api/chat/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Message not sent. Try again.');
      save(load().concat({ me: true, text, t: Date.now() }));
      input.value = ''; status.textContent = ''; render(); delay = 3000; poll(3000);
    } catch (err) { status.textContent = err.message; }
    btn.disabled = false;
  };

  // One check on page load, to flag replies that arrived while away
  (async () => { await checkUser(); if (user && load().length) fetchReplies().catch(() => {}); })();
})();
