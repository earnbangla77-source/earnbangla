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
  .lc-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:10px 12px 0;padding:3px;border-radius:10px;background:var(--panel-2);border:1px solid var(--border)}
  .lc-tabs button{border:0;border-radius:8px;padding:7px;background:none;color:var(--text-dim);font:700 12.5px Manrope,sans-serif;cursor:pointer}
  .lc-tabs button[aria-selected="true"]{background:var(--grad-orange);color:#fff}
  .lc-ai{flex:1;display:grid;place-content:center;padding:24px;text-align:center;color:var(--text-dim);font-size:13.5px}
  .lc-box.lc-off .lc-ava::after{background:var(--text-dim)}
  .lc-box{touch-action:pan-y}
  .lc-chat{flex:1;min-height:0;display:flex;flex-direction:column}
  .lc-log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px;font-size:14px}
  .lc-msg{max-width:82%;padding:9px 13px;border-radius:14px;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--panel-2);border:1px solid var(--border);align-self:flex-start}
  .lc-msg.me{align-self:flex-end;background:var(--grad-orange);border-color:transparent;color:#fff}
  .lc-note{color:var(--text-dim);text-align:center;font-size:12.5px;padding:0 12px}
  .lc-row{display:flex;gap:8px;padding:10px;border-top:1px solid var(--border)}
  .lc-row input{flex:1;min-width:0;background:var(--bg-elev);border:1px solid var(--border);border-radius:10px;padding:10px 12px;color:var(--text);font:16px Manrope,sans-serif}
  .lc-row button,.lc-login{border:0;border-radius:10px;padding:10px 16px;background:var(--grad-orange);color:#fff;font:700 14px Manrope,sans-serif;cursor:pointer}
  .lc-head small{display:block;margin-top:2px;font:600 12px Manrope,sans-serif;color:var(--text-dim)}
  .lc-ava{position:relative;width:36px;height:36px;border-radius:50%;background:var(--grad-orange);color:#fff;display:grid;place-items:center;font:700 13px Sora,sans-serif}
  .lc-ava::after{content:"";position:absolute;right:0;bottom:0;width:9px;height:9px;border-radius:50%;background:#3AD07A;border:2px solid var(--panel-2)}
  .lc-wrap{position:relative;flex:1;min-height:0;display:flex;flex-direction:column}
  .lc-log{scrollbar-width:none;-ms-overflow-style:none;line-height:1.45}
  .lc-log::-webkit-scrollbar{display:none}
  .lc-msg{flex:none;border-radius:16px 16px 16px 4px}
  .lc-msg.me{border-radius:16px 16px 4px 16px}
  .lc-time{display:block;margin-top:3px;font-size:10.5px;opacity:.65;text-align:right}
  .lc-wait{align-self:flex-end;color:var(--text-dim);font-size:11.5px}
  .lc-typing{align-self:flex-start;display:flex;gap:4px;padding:13px 14px;border-radius:16px 16px 16px 4px;background:var(--panel-2);border:1px solid var(--border)}
  .lc-typing i{width:6px;height:6px;border-radius:50%;background:var(--text-dim);animation:lc-bounce 1.2s infinite}
  .lc-typing i:nth-child(2){animation-delay:.15s}
  .lc-typing i:nth-child(3){animation-delay:.3s}
  @keyframes lc-bounce{0%,60%,100%{transform:none;opacity:.4}30%{transform:translateY(-4px);opacity:1}}
  @media (prefers-reduced-motion:reduce){.lc-typing i{animation:none}}
  .lc-down{position:absolute;right:12px;bottom:10px;width:34px;height:34px;border-radius:50%;border:1px solid var(--border);background:var(--panel-2);color:var(--text);cursor:pointer;display:grid;place-items:center;box-shadow:var(--sh-lg)}
  .lc-row .lc-send{width:44px;padding:0;display:grid;place-items:center;flex:none}`;

  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);
  document.body.insertAdjacentHTML('beforeend', `
  <button class="lc-fab" type="button" aria-label="Open support chat">
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/></svg>
    <span class="lc-dot" hidden></span>
  </button>
  <div class="lc-box" role="dialog" aria-label="Support chat" hidden>
    <div class="lc-head"><div class="lc-ava" aria-hidden="true">EB</div><span><span class="lc-title">Live Team</span><small class="lc-sub">● Active now</small></span><button type="button" class="lc-close" aria-label="Close">×</button></div>
    <div class="lc-tabs" role="tablist">
      <button type="button" role="tab" class="lc-team" aria-selected="true">Live Team</button>
      <button type="button" role="tab" class="lc-agent" aria-selected="false">AI Agent</button>
    </div>
    <div class="lc-ai" hidden>AI Agent is offline right now.<br>Please use Live Team.</div>
    <div class="lc-chat">
      <div class="lc-wrap"><div class="lc-log" aria-live="polite"></div><button type="button" class="lc-down" aria-label="Scroll to latest message" hidden><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg></button></div>
      <div class="lc-note lc-status"></div>
      <button type="button" class="lc-login" hidden style="margin:12px">Sign in to chat</button>
      <form class="lc-row"><input maxlength="1000" placeholder="Write a message" aria-label="Message"><button class="lc-send" aria-label="Send"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/></svg></button></form>
    </div>
  </div>`);

  const $ = s => document.querySelector(s);
  const fab = $('.lc-fab'), box = $('.lc-box'), dot = $('.lc-dot'), ai = $('.lc-ai'), chat = $('.lc-chat');
  const log = $('.lc-log'), status = $('.lc-status'), form = $('.lc-row'), input = form.querySelector('input'), login = $('.lc-login');
  let user = null, timer = null, delay = 3000, typingTimers = [];
  const down = $('.lc-down');
  const TYPING_AFTER = 2000, TYPING_FOR = 8000;
  const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  const toBottom = () => { log.scrollTop = log.scrollHeight; down.hidden = true; };
  log.addEventListener('scroll', () => { down.hidden = atBottom(); });
  down.onclick = toBottom;
  const add = (cls, text) => {
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    log.appendChild(el);
    return el;
  };

  const storeKey = () => 'eb_chat_' + user.id;
  const load = () => {
    try { return JSON.parse(localStorage.getItem(storeKey()) || '[]').filter(m => Date.now() - m.t < DAY); }
    catch { return []; }
  };
  const save = list => { try { localStorage.setItem(storeKey(), JSON.stringify(list.slice(-100))); } catch {} };
  const wipe = () => { try { Object.keys(localStorage).filter(k => k.startsWith('eb_chat_')).forEach(k => localStorage.removeItem(k)); } catch {} };
  const chatOpen = () => !box.hidden && !chat.hidden && !document.hidden;

  function render(stick = atBottom()) {
    const top = log.scrollTop;
    typingTimers.forEach(clearTimeout);
    typingTimers = [];
    log.textContent = '';
    const list = user ? load() : [];
    if (user && !list.length) add('lc-note', 'Send a message. Our team will reply here.');
    list.forEach(m => {
      const el = add('lc-msg' + (m.me ? ' me' : ''), m.text);
      const time = document.createElement('span');
      time.className = 'lc-time';
      time.textContent = new Date(m.t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      el.appendChild(time);
    });
    // Waiting for a reply: typing dots first, then a short note
    const last = list[list.length - 1];
    if (last && last.me) {
      const age = Date.now() - last.t, end = TYPING_AFTER + TYPING_FOR;
      if (age >= end) add('lc-wait', "We'll reply very shortly.");
      else {
        if (age >= TYPING_AFTER) add('lc-typing', '').innerHTML = '<i></i><i></i><i></i>';
        typingTimers.push(setTimeout(render, (age < TYPING_AFTER ? TYPING_AFTER : end) - age));
      }
    }
    log.scrollTop = stick ? log.scrollHeight : top;
    down.hidden = atBottom();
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
    const team = view === 'team';
    chat.hidden = !team;
    ai.hidden = team;
    box.classList.toggle('lc-off', !team);
    $('.lc-team').setAttribute('aria-selected', team);
    $('.lc-agent').setAttribute('aria-selected', !team);
    $('.lc-title').textContent = team ? 'Live Team' : 'AI Agent';
    $('.lc-sub').textContent = team ? '● Active now' : 'Offline';
  }

  async function openTeam() {
    show('team'); dot.hidden = true; status.textContent = '';
    await checkUser(); render(true); delay = 3000; poll();
  }

  fab.onclick = () => { box.hidden = !box.hidden; if (!box.hidden) openTeam(); };
  $('.lc-close').onclick = () => { box.hidden = true; };
  $('.lc-team').onclick = openTeam;
  $('.lc-agent').onclick = () => show('agent');
  // Swipe left for AI Agent, right for Live Team
  let startX = 0, startY = 0;
  box.addEventListener('touchstart', e => { startX = e.touches[0].clientX; startY = e.touches[0].clientY; }, { passive: true });
  box.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - startX, dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5 || e.target === input) return;
    if (dx < 0) show('agent'); else if (chat.hidden) openTeam();
  }, { passive: true });
  login.onclick = () => { box.hidden = true; document.getElementById('topSignInBtn')?.click(); };
  document.addEventListener('visibilitychange', () => { if (chatOpen()) poll(); });
  document.addEventListener('click', e => { if (e.target.closest('[id*="logout" i],[id*="signout" i]')) { wipe(); user = null; box.hidden = true; } }, true);

  form.onsubmit = async e => {
    e.preventDefault();
    const text = input.value.trim(), btn = form.querySelector('button');
    if (!text || btn.disabled) return;
    btn.disabled = true; status.textContent = 'Sending…';
    try {
      const res = await fetch('/api/chat/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Message not sent. Try again.');
      save(load().concat({ me: true, text, t: Date.now() }));
      input.value = ''; status.textContent = ''; render(true); delay = 3000; poll(3000);
    } catch (err) { status.textContent = err.message; }
    btn.disabled = false;
  };

  // One check on page load, to flag replies that arrived while away
  (async () => { await checkUser(); if (user && load().length) fetchReplies().catch(() => {}); })();
})();
