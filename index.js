//// Lunaly - ER:LC bot + Lunaly+ + Theme bot + Dashboard, all in one file.
// Needs Node 20.12+ and: npm i discord.js@latest express
try { process.loadEnvFile('.env'); } catch {}
const fs = require('fs'), crypto = require('crypto'), express = require('express');
const {
  Client, GatewayIntentBits, Routes, MessageFlags: MF, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, SlashCommandBuilder, PermissionFlagsBits: P,
} = require('discord.js');
const E = process.env, BASE = (E.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const LOGO = E.LOGO_URL || '', NAME = E.SITE_NAME || 'Lunaly';
const SUPPORT = E.SUPPORT_URL || '';
const LIVE = !!E.STRIPE_KEY && E.LIVE_PAYMENTS === '1'; // real charges only when LIVE_PAYMENTS=1 in .env, otherwise everything is a free demo checkout
const REDIRECT = E.REDIRECT_URI || BASE + '/callback';
const ids = {}, clients = {}; // filled when bots log in

/* ------------- storage (data.json) ------------- */
let D = { theme: 'christmas', guilds: {} };
try { D = JSON.parse(fs.readFileSync('data.json')); } catch {}
D.wrapped ??= { at: 0, released: 0 };
const save = () => fs.writeFileSync('data.json', JSON.stringify(D, null, 1));
const gd = id => {
  const g = (D.guilds[id] ??= { key: '', plus: false, msg: '', shifts: {}, records: [] });
  g.zones ??= []; g.reminders ??= []; g.activity ??= []; g.alertCh ??= ''; g.wrapped ??= false;
  g.depts ??= []; g.apps ??= []; g.slug ??= ''; g.pub ??= false; g.showCode ??= false;
  g.about ??= ''; g.invite ??= ''; g.nick ??= ''; g.brandErr ??= ''; g.name ??= ''; g.icon ??= '';
  return g;
};

/* ------------- themes (changed by the Theme bot) ------------- */
const THEMES = {
  christmas: { n: 'Christmas', a: '#ff4d5e', b: '#2ee6a6', bg1: '#4a0a18', bg2: '#05382a', snow: 1 },
  frost: { n: 'Frost', a: '#7cc4ff', b: '#c9b6ff', bg1: '#0d2347', bg2: '#16345c', snow: 1 },
  gold: { n: 'Golden Eve', a: '#ffcf5c', b: '#ff7a59', bg1: '#3d2706', bg2: '#2a0d0d', snow: 1 },
  newyear: { n: 'Lunaly New Year 2027', a: '#ffd76a', b: '#ff5ec4', bg1: '#141a4a', bg2: '#3a0f45', snow: 0, fw: 1 },
  newyearblack: { n: 'Lunaly New Year 2027 Black', a: '#ffd76a', b: '#fff1c1', bg1: '#171205', bg2: '#0d0d0d', base: '#000000', snow: 0, fw: 1 },
  midnight: { n: 'Midnight', a: '#8b7bff', b: '#43e0ff', bg1: '#140f33', bg2: '#0a1a2e', snow: 0 },
};

/* ------------- Components V2 helpers ------------- */
const accent = () => parseInt(THEMES[D.theme].a.slice(1), 16);
const link = (l, u) => new ButtonBuilder().setLabel(l).setStyle(ButtonStyle.Link).setURL(u);
const ui = (title, body, btns) => {
  const c = new ContainerBuilder().setAccentColor(accent())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}`));
  if (body) c.addSeparatorComponents(new SeparatorBuilder()).addTextDisplayComponents(new TextDisplayBuilder().setContent(String(body).slice(0, 3500)));
  if (btns) c.addActionRowComponents(new ActionRowBuilder().addComponents(btns));
  return { flags: MF.IsComponentsV2, components: [c] };
};
const eph = m => ({ ...m, flags: m.flags | MF.Ephemeral });
const voteBtn = () => new ButtonBuilder().setCustomId('vote').setLabel('Vote').setStyle(ButtonStyle.Success);
// permissions: View Channels, Send Messages, Change Nickname, Manage Roles (needed for department roles)
const invite = id => `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot%20applications.commands&permissions=335547392`;

/* ------------- ER:LC API ------------- */
const ERR = { 2000: 'No server key was sent.', 2001: 'The server key is formatted wrong.', 2002: 'Invalid or expired server key. Copy a fresh Server Key from your ER:LC private server settings and save it again.', 2003: 'Invalid global API key. Remove or fix ERLC_GLOBAL_KEY in your .env.', 2004: 'This server key has been banned by PRC.', 9998: 'ER:LC says this resource is restricted for your server or key. Get a fresh Server Key from your private server settings and make sure the server has API access.', 3002: 'Your ER:LC server is offline (start the private server first).', 4001: 'Rate limited by ER:LC. Try again in a few seconds.' };
const apiFail = async r => {
  const t = await r.text().catch(() => ''); let c; try { c = JSON.parse(t).code; } catch {}
  if (ERR[c]) return Error(ERR[c]);
  const body = t.replace(/\s+/g, ' ').slice(0, 140) || 'empty';
  if (r.status === 403) return Error(`ER:LC rejected the request (403). Global key header: ${E.ERLC_GLOBAL_KEY ? 'SENT (remove ERLC_GLOBAL_KEY from .env)' : 'not sent'}. ER:LC said: ${body}. Re-copy your Server Key from https://erlc.link/sk and save it again.`);
  return Error(`ER:LC API ${r.status}${c ? ' (code ' + c + ')' : ''}: ${body}`);
};
const erlc = async (g, path, body) => {
  const k = gd(g).key;
  if (!k) throw Error('No ER:LC server key linked. Use `/setup` or the dashboard.');
  const h = { 'server-key': k };
  if (E.ERLC_GLOBAL_KEY) h.Authorization = E.ERLC_GLOBAL_KEY;
  let url = 'https://api.erlc.gg/v2/server', opt = { headers: h }, pick = null;
  const m = /^\/(join|kill|command)s?logs$/.exec(path);
  if (path === '/command') { url += '/command'; opt = { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }; }
  else if (path === '/players') { url += '?Players=true'; pick = 'Players'; }
  else if (m) { pick = { join: 'JoinLogs', kill: 'KillLogs', command: 'CommandLogs' }[m[1]]; url += '?' + pick + '=true'; }
  const r = await fetch(url, opt);
  if (!r.ok) throw await apiFail(r);
  const j = await r.json().catch(() => ({}));
  return pick ? (j[pick] || []) : j;
};
const nm = s => String(s).split(':')[0];
const dur = ms => `${Math.floor(ms / 36e5)}h ${Math.floor(ms % 36e5 / 6e4)}m`;

/* ------------- slash commands ------------- */
const mk = (n, d, f) => { const c = new SlashCommandBuilder().setName(n).setDescription(d); f && f(c); return c; };
const choice = (o, name, ...c) => o.setName(name).setDescription(name).setRequired(true).addChoices(...c.map(x => ({ name: x, value: x.toLowerCase() })));
const CMDS = [
  mk('setup', 'Link your ER:LC server key', c => c.addStringOption(o => o.setName('key').setDescription('ER:LC server key').setRequired(true)).setDefaultMemberPermissions(P.ManageGuild)),
  mk('server', 'Show ER:LC server info'),
  mk('players', 'List players in game'),
  mk('command', 'Run an in-game command', c => c.addStringOption(o => o.setName('cmd').setDescription('e.g. :h Hello').setRequired(true)).setDefaultMemberPermissions(P.ManageGuild)),
  mk('logs', 'Recent server logs', c => c.addStringOption(o => choice(o, 'type', 'Joins', 'Kills', 'Commands'))),
  mk('session', 'Run a session', c => c.addStringOption(o => choice(o, 'action', 'Start', 'Vote', 'End')).setDefaultMemberPermissions(P.ManageGuild)),
  mk('shift', 'Clock in / out', c => c.addStringOption(o => choice(o, 'action', 'Start', 'End', 'Stats'))),
  mk('departments', 'Show this server\'s departments'),
  mk('premium', 'Get Lunaly+ ($7.99/mo)'),
  mk('buy', 'Get a checkout link for Lunaly+ or Wrapped', c => c.addStringOption(o => choice(o, 'item', 'Plus', 'Wrapped')).setDefaultMemberPermissions(P.ManageGuild)),
  mk('cad', 'Lunaly+: open your CAD'),
  mk('sessionmsg', 'Lunaly+: custom session message', c => c.addStringOption(o => o.setName('text').setDescription('Use {code} {players} {max}').setRequired(true)).setDefaultMemberPermissions(P.ManageGuild)),
];
const votes = new Map();

const run = async i => {
  if (i.isButton() && i.customId === 'vote') {
    const v = votes.get(i.message.id) ?? new Set(); v.add(i.user.id); votes.set(i.message.id, v);
    return i.update(ui('Session Vote', `Votes: **${v.size}**`, [voteBtn()]));
  }
  if (!i.isChatInputCommand()) return;
  if (!i.guildId) return i.reply(eph(ui('Servers only', 'Use me inside a server.')));
  const g = i.guildId, G = gd(g), n = i.commandName;
  if (['cad', 'sessionmsg'].includes(n) && !G.plus) return i.reply(eph(ui('Lunaly+ only', 'Unlock the CAD, custom session messages and more for **$7.99/mo**.', [link('Upgrade', `${BASE}/g/${g}`)])));
  try {
    if (n === 'setup') { G.key = i.options.getString('key').trim().replace(/^["']|["']$/g, ''); save(); return i.reply(eph(ui('Linked', 'Server key saved.'))); }
    if (n === 'buy') {
      const item = i.options.getString('item');
      if (item === 'plus' && G.plus) return i.reply(eph(ui('Already Lunaly+', 'This server already has **Lunaly+**.')));
      if (item === 'wrapped' && wOk(G)) return i.reply(eph(ui('Already unlocked', G.plus ? 'Wrapped is included with Lunaly+.' : 'Wrapped is already unlocked for this server.')));
      await i.deferReply({ flags: MF.Ephemeral });
      const url = await checkoutUrl(item, g, i.guild?.name || 'Server', i.channelId, i.user.id);
      const plus = item === 'plus', price = plus ? '$7.99/mo' : WLABEL;
      return i.editReply(ui(plus ? 'Lunaly+ checkout' : `Wrapped ${WY} checkout`, `${plus ? 'CAD, departments with applications, a public server page, safe zones and reminders. Lunaly also changes its name and logo in your server.' : 'Your server year in review, with music.'}\n**${price}**${plus ? '' : ' one-time'} for this server.${LIVE ? '' : '\n*Free during launch: no real payment is taken.*'}`, [link('Pay ' + price, url)]));
    }
    if (n === 'premium') return i.reply(eph(ui('Lunaly+', G.plus ? 'You already have **Lunaly+**' : 'CAD, departments with applications, a public server page & more - **$7.99/mo**.', [link(G.plus ? 'Dashboard' : 'Upgrade', `${BASE}/g/${g}`)])));
    if (n === 'cad') return i.reply(ui('Lunaly CAD', 'Warrants, BOLOs, citations & arrests.', [link('Open CAD', `${BASE}/g/${g}/cad`)]));
    if (n === 'sessionmsg') { G.msg = i.options.getString('text'); save(); return i.reply(eph(ui('Saved', G.msg))); }
    if (n === 'departments') {
      const pubUrl = G.plus && G.pub && G.slug;
      const L = G.depts.map(d => `- **${d.name}**${d.short ? ` (${d.short})` : ''} - ${d.members.length} member${d.members.length === 1 ? '' : 's'}${G.plus && d.open ? ' - applications open' : ''}`).join('\n');
      return i.reply(ui('Departments', L || 'No departments yet. Create them on the dashboard.', [link(pubUrl ? 'Public page' : 'Manage', pubUrl ? `${BASE}/s/${G.slug}` : `${BASE}/g/${g}/departments`)]));
    }
    if (n === 'shift') {
      const a = i.options.getString('action'), s = (G.shifts[i.user.id] ??= { on: 0, total: 0 });
      s.name = i.user.username;
      if (a === 'start') { if (s.on) return i.reply(eph(ui('Already clocked in'))); s.on = Date.now(); save(); return i.reply(ui('Shift started', `<@${i.user.id}> clocked in.`)); }
      if (a === 'end') { if (!s.on) return i.reply(eph(ui('Not clocked in'))); const d = Date.now() - s.on; s.total += d; s.on = 0; save(); return i.reply(ui('Shift ended', `Shift: **${dur(d)}**\nTotal: **${dur(s.total)}**`)); }
      return i.reply(eph(ui('Your shifts', `Total: **${dur(s.total)}**\nStatus: ${s.on ? 'On shift' : 'Off shift'}`)));
    }
    if (n === 'session' && i.options.getString('action') === 'vote') {
      await i.reply(ui('Session Vote', 'Votes: **0**', [voteBtn()])); return;
    }
    if (n === 'session' && i.options.getString('action') === 'end') { await erlc(g, '/command', { command: ':m Session has ended. Thanks for playing!' }).catch(() => {}); return i.reply(ui('Session Ended', 'Thanks for joining!')); }
    await i.deferReply({ flags: n === 'command' ? MF.Ephemeral : 0 });
    if (n === 'server') {
      const s = await erlc(g, '');
      return i.editReply(ui('' + s.Name, `**Players:** ${s.CurrentPlayers}/${s.MaxPlayers}\n**Join code:** \`${s.JoinKey}\`\n**Team balance:** ${s.TeamBalance ? 'On' : 'Off'}`));
    }
    if (n === 'players') {
      const p = await erlc(g, '/players');
      return i.editReply(ui(`Players (${p.length})`, p.map(x => `- **${nm(x.Player)}** - ${x.Team}${x.Callsign ? ` (${x.Callsign})` : ''}`).join('\n') || 'Nobody is in game.'));
    }
    if (n === 'command') { await erlc(g, '/command', { command: i.options.getString('cmd') }); return i.editReply(ui('Sent', `\`${i.options.getString('cmd')}\``)); }
    if (n === 'logs') {
      const t = i.options.getString('type'), l = await erlc(g, `/${t}logs`);
      const f = x => x.Killer ? `${nm(x.Killer)} -> ${nm(x.Killed)}` : x.Command ? `${nm(x.Player)}: \`${x.Command}\`` : `${nm(x.Player)} ${x.Join ? 'joined' : 'left'}`;
      return i.editReply(ui(`${t} logs`, l.slice(0, 12).map(f).join('\n') || 'No logs.'));
    }
    if (n === 'session') { // start
      const s = await erlc(g, '');
      const tpl = (G.plus && G.msg) || 'Peacetime is open! Join with code **{code}** - {players}/{max} online.';
      return i.editReply(ui('Session Started', tpl.replaceAll('{code}', s.JoinKey).replaceAll('{players}', s.CurrentPlayers).replaceAll('{max}', s.MaxPlayers)));
    }
  } catch (e) {
    const m = ui('Error', e.message);
    return i.deferred || i.replied ? i.editReply(m) : i.reply(eph(m));
  }
};

/* ------------- three bots, one process ------------- */
const boot = (key, token, cmds, handler, status) => {
  if (!token) return console.log(`[skip] ${key}: no token in .env`);
  const c = new Client({ intents: [GatewayIntentBits.Guilds] });
  clients[key] = c;
  c.once('clientReady', async () => { ids[key] = c.user.id; await c.application.commands.set(cmds.map(x => x.toJSON())); c.user.setActivity(status); console.log(`${key} online as ${c.user.tag}`); });
  c.on('interactionCreate', handler);
  c.login(token);
};
boot('base', E.LUNALY_TOKEN, CMDS, i => run(i), 'Lunaly is the best');
boot('theme', E.THEME_TOKEN, [mk('theme', 'Change the Lunaly website theme', c =>
  c.addStringOption(o => o.setName('name').setDescription('Theme').setRequired(true).addChoices(...Object.entries(THEMES).map(([v, t]) => ({ name: t.n, value: v }))))),
  mk('newyear', 'Launch Lunaly New Year 2027', c => c.addStringOption(o => choice(o, 'style', 'Color', 'Black'))),
  mk('wrapped', 'Control the Lunaly Wrapped release', c => c.addStringOption(o => choice(o, 'action', 'Countdown', 'Release', 'Reset')))],
  async i => {
    if (!i.isChatInputCommand()) return;
    if (i.user.id !== E.OWNER_ID) return i.reply(eph(ui('Owner only')));
    if (i.commandName === 'newyear') return newYearCmd(i);
    if (i.commandName === 'wrapped') return wrappedCmd(i);
    D.theme = i.options.getString('name'); D.themeAt = Date.now(); save();
    i.reply(ui('Theme updated', `Website is now **${THEMES[D.theme].n}**.`, [link('View site', BASE)]));
  }, 'Themes');

/* ------------- website ------------- */
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* ------------- New Year 2027: fireworks, banner, live theme switching ------------- */
const nyClient = () => {
  const bar = document.createElement('div');
  bar.className = 'glass';
  bar.style.cssText = 'max-width:1000px;margin:10px auto;padding:18px;text-align:center;font-size:clamp(22px,4vw,38px);font-weight:800';
  document.querySelector('main').before(bar);
  const end = new Date(2027, 0, 1).getTime();
  const tick = () => {
    const t = Math.ceil((end - Date.now()) / 1000);
    bar.textContent = t <= 0 ? '🎆 Happy New Year 2027! 🎆'
      : '✨ 2027 in ' + Math.floor(t / 86400) + 'd ' + Math.floor(t / 3600) % 24 + 'h ' + Math.floor(t / 60) % 60 + 'm ' + t % 60 + 's ✨';
  };
  tick(); setInterval(tick, 1000);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = document.createElement('canvas');
  cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:8';
  document.body.appendChild(cv);
  const g = cv.getContext('2d');
  const size = () => { cv.width = innerWidth; cv.height = innerHeight; };
  size(); addEventListener('resize', size);
  const colors = ['#ffd76a', '#ff5ec4', '#5ee6ff', '#8b7bff', '#6dffa8', '#ff6a4d', '#ffffff'];
  const pick = () => colors[Math.random() * colors.length | 0];
  let rockets = [], sparks = [], next = 0;
  const start = performance.now();
  const launch = x => rockets.push({ x: x || Math.random() * cv.width, y: cv.height, v: 9 + Math.random() * 5, top: cv.height * (.1 + Math.random() * .4), c: pick() });
  const boom = r => {
    const n = 70 + Math.random() * 60, two = pick();
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, v = Math.random() * 6 + 1;
      sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, c: i % 2 ? r.c : two });
    }
  };
  const frame = now => {
    const show = now - start < 12000;
    if (now > next) {
      for (let i = show ? 3 : 1; i > 0; i--) launch();
      next = now + (show ? 260 : 1300);
    }
    g.clearRect(0, 0, cv.width, cv.height);
    rockets = rockets.filter(r => {
      r.y -= r.v; g.globalAlpha = 1; g.fillStyle = r.c; g.fillRect(r.x, r.y, 3, 14);
      if (r.y > r.top) return true;
      boom(r); return false;
    });
    sparks = sparks.filter(p => {
      const ox = p.x, oy = p.y;
      p.x += p.vx; p.y += p.vy; p.vx *= .97; p.vy = p.vy * .97 + .07; p.life -= .014;
      g.globalAlpha = Math.max(0, p.life); g.strokeStyle = p.c; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(ox - p.vx * 2, oy - p.vy * 2); g.lineTo(p.x, p.y); g.stroke();
      return p.life > 0;
    });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  addEventListener('click', e => boom({ x: e.clientX, y: e.clientY, c: pick() }));
};
const NY_HTML = '<script>document.addEventListener("DOMContentLoaded",' + nyClient + ')</script>';
// open pages reload by themselves when the theme changes
const themeWatch = () => '<script>setInterval(function(){fetch("/api/theme").then(function(r){return r.json()}).then(function(d){if(d.v!==' + JSON.stringify(D.theme + (D.themeAt || 0)) + ')location.reload()}).catch(function(){})},5000)</script>';
const newYearCmd = async i => {
  const black = i.options.getString('style') === 'black';
  D.theme = black ? 'newyearblack' : 'newyear'; D.themeAt = Date.now(); save();
  clients.base?.user?.setActivity('Happy New Year 2027 🎆');
  const wait = () => new Promise(r => setTimeout(r, 1200));
  const frames = [
    '🚀\n　　　　🚀\n　　　　　　　　🚀',
    '💥　　　　✨\n　　　🎇\n　　　　　　　🚀',
    '🎆　✨　🎇　✨　🎆\n✨　🎉　🥳　🎉　✨\n🎇　✨　🎆　✨　🎇',
  ];
  await i.reply(ui('Get ready...', frames[0]));
  for (const f of frames.slice(1)) { await wait(); await i.editReply(ui('3... 2... 1...', f)); }
  await wait();
  await i.editReply(ui('🎆 Lunaly New Year 2027 🎆', frames[2] + '\n\nThe website is now in **' + THEMES[D.theme].n + '** style!', [link('See the fireworks', BASE)]));
};

const page = (body, u, wide) => {
  const t = THEMES[D.theme];
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(NAME)}</title>${LOGO ? `<link rel="icon" href="${esc(LOGO)}">` : ''}<style>
:root{--a:${t.a};--b:${t.b}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;min-height:100vh;color:#fff;font:16px/1.5 -apple-system,"SF Pro Display",Inter,system-ui,sans-serif;
background:radial-gradient(900px 600px at 10% 0,${t.bg1},transparent 60%),radial-gradient(900px 700px at 95% 100%,${t.bg2},transparent 60%),${t.base || '#06070a'};background-attachment:fixed}
body:before,body:after{content:"";position:fixed;width:420px;height:420px;border-radius:50%;filter:blur(90px);opacity:.35;z-index:-1}
body:before{background:var(--a);top:-120px;right:8%;animation:fl 14s ease-in-out infinite}
body:after{background:var(--b);bottom:-140px;left:6%;animation:fl 18s ease-in-out infinite reverse}
@keyframes fl{50%{transform:translate(50px,30px) scale(1.15)}}
#s{position:fixed;inset:0;pointer-events:none;z-index:5}
a{color:inherit;text-decoration:none}.mut{opacity:.7}
/* glass */
.glass{position:relative;overflow:hidden;background:linear-gradient(135deg,rgba(255,255,255,.16),rgba(255,255,255,.04));backdrop-filter:blur(28px) saturate(180%);-webkit-backdrop-filter:blur(28px) saturate(180%);border:1px solid rgba(255,255,255,.18);border-radius:26px;box-shadow:inset 0 1px 0 rgba(255,255,255,.45),inset 0 -1px 0 rgba(255,255,255,.05),0 20px 50px rgba(0,0,0,.35)}
.glass:before{content:"";position:absolute;inset:0;background:linear-gradient(120deg,rgba(255,255,255,.18),transparent 35%);pointer-events:none}
.glass.rv{transition:opacity .7s ease,transform .45s cubic-bezier(.2,.8,.2,1),box-shadow .35s,border-color .35s}
.hov:hover,.rv.in.hov:hover{transform:translateY(-7px);border-color:rgba(255,255,255,.4);box-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 26px 60px rgba(0,0,0,.45),0 0 40px -10px var(--a)}
.rv{opacity:0;transform:translateY(26px)}.rv.in{opacity:1;transform:none}
/* layout */
nav{position:sticky;top:14px;margin:14px auto;max-width:1000px;display:flex;align-items:center;gap:14px;padding:10px 20px;border-radius:999px;z-index:9;animation:dn .7s cubic-bezier(.2,.8,.2,1)}
@keyframes dn{from{transform:translateY(-40px);opacity:0}}
nav b{font-size:20px;margin-right:auto}
nav a:not(.btn){position:relative;opacity:.8;transition:opacity .2s}nav a:not(.btn):hover{opacity:1}
nav a:not(.btn):after{content:"";position:absolute;left:0;bottom:-4px;height:2px;width:0;border-radius:2px;background:linear-gradient(90deg,var(--a),var(--b));transition:width .3s}
nav a:not(.btn):hover:after{width:100%}
main{max-width:1000px;margin:30px auto;padding:0 18px;animation:fi .7s ease}@keyframes fi{from{opacity:0;transform:translateY(14px)}}
footer{max-width:1000px;margin:70px auto 36px;padding:0 18px;text-align:center}footer .row{justify-content:center}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:18px}.card{padding:22px}
.card h3{margin:8px 0 4px}.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.sec{text-align:center;font-size:34px;margin:80px 0 26px;scroll-margin-top:90px}
/* buttons */
.btn{position:relative;overflow:hidden;display:inline-block;padding:9px 18px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.1);color:#fff;cursor:pointer;font-family:inherit;font-weight:600;font-size:14px;line-height:1.5;backdrop-filter:blur(10px);transition:transform .25s cubic-bezier(.2,.8,.2,1),box-shadow .25s,background .25s}
.btn:hover{background:rgba(255,255,255,.2);transform:translateY(-3px);box-shadow:0 10px 26px rgba(0,0,0,.4)}.btn:active{transform:scale(.94);box-shadow:none}
.btn.p,.btn.p:hover{background:linear-gradient(135deg,var(--a),var(--b));border:0;color:#08110d}.btn.p:hover{filter:brightness(1.1)}
.btn:after{content:"";position:absolute;top:0;left:-120%;width:60%;height:100%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.45),transparent);transform:skewX(-20deg);transition:left .6s}
.btn:hover:after{left:140%}
.rip{position:absolute;border-radius:50%;background:rgba(255,255,255,.55);transform:scale(0);animation:rip .6s ease-out;pointer-events:none}@keyframes rip{to{transform:scale(4);opacity:0}}
/* forms and tables */
input,textarea,select{width:100%;padding:12px 14px;margin:8px 0;border-radius:16px;border:1px solid rgba(255,255,255,.2);background:rgba(0,0,0,.25);color:#fff;font:inherit;transition:border-color .2s,box-shadow .2s}
input:focus,textarea:focus,select:focus{outline:0;border-color:var(--a);box-shadow:0 0 0 4px rgba(255,255,255,.09)}
input[type=color]{padding:4px;height:46px;cursor:pointer}
.lbl{display:block;font-size:13px;opacity:.7;margin-top:8px}
td,th{padding:8px;text-align:left;border-bottom:1px solid rgba(255,255,255,.1)}table{width:100%;border-collapse:collapse}
/* bits */
.tag{font-size:12px;padding:2px 10px;border-radius:99px;background:linear-gradient(135deg,var(--a),var(--b));color:#08110d;font-weight:700;animation:pl 2.4s ease-in-out infinite}@keyframes pl{50%{box-shadow:0 0 16px var(--a)}}
.pill{display:inline-block;padding:3px 12px;border-radius:99px;font-size:12px;font-weight:700;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.08)}.pill.live{color:#2ee6a6;border-color:rgba(46,230,166,.5)}
.logo{width:32px;height:32px;border-radius:10px;object-fit:cover}.logo.big{width:110px;height:110px;border-radius:28px;display:block;margin:0 auto 18px;box-shadow:0 12px 40px rgba(0,0,0,.4);animation:bob 4s ease-in-out infinite}@keyframes bob{50%{transform:translateY(-9px)}}
.sicon{width:72px;height:72px;border-radius:22px;object-fit:cover;display:grid;place-items:center;font-weight:800;font-size:28px;color:#08110d;background:linear-gradient(135deg,var(--a),var(--b));flex:none}
.sh{display:flex;align-items:center;gap:18px;flex-wrap:wrap}.sh h1{margin:0}
.dept{border-left:4px solid var(--c,var(--a))}
.hero{text-align:center;padding:70px 20px}.hero h1{font-size:64px;margin:0}
.hero h1,.cdt{background:linear-gradient(90deg,#fff,var(--a),var(--b),#fff);background-size:200% auto;-webkit-background-clip:text;background-clip:text;color:transparent;animation:sh 6s linear infinite}@keyframes sh{to{background-position:200% center}}
.stats{text-align:center}.num{font-size:44px;font-weight:800;background:linear-gradient(135deg,var(--a),var(--b));-webkit-background-clip:text;background-clip:text;color:transparent}
.ico{width:46px;height:46px;border-radius:14px;display:grid;place-items:center;font-weight:800;font-size:20px;color:#08110d;background:linear-gradient(135deg,var(--a),var(--b));transition:transform .4s}.hov:hover .ico{transform:rotate(-10deg) scale(1.12)}
ul.ck{list-style:none;padding:0;margin:14px 0 0}ul.ck li{padding:5px 0}ul.ck li:before{content:"+";color:var(--b);font-weight:800;margin-right:10px}
.faq{display:grid;gap:12px}details{padding:16px 22px;cursor:pointer}summary{font-weight:600;list-style:none}summary::-webkit-details-marker{display:none}
summary:after{content:"+";float:right;transition:transform .3s}details[open] summary:after{transform:rotate(45deg)}details[open] summary{color:var(--a)}
details p{animation:fi .4s ease;margin:12px 0 0}
canvas#map{display:block;width:100%;border-radius:16px;background:rgba(0,0,0,.28)}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}.rv{opacity:1;transform:none}}
${WRAP_CSS}${wide ? 'main,nav{max-width:1500px}' : ''}</style></head><body>${t.snow ? '<canvas id="s"></canvas>' : ''}${t.fw ? NY_HTML : ''}${themeWatch()}
<nav class="glass"><b style="display:flex;align-items:center;gap:10px">${LOGO ? `<img class="logo" src="${esc(LOGO)}" alt="">` : ''}${esc(NAME)}</b><a href="/">Home</a><a href="/#features">Features</a><a href="/#pricing">Pricing</a><a href="/servers">Servers</a><a href="/#faq">FAQ</a>${SUPPORT ? `<a href="${esc(SUPPORT)}">Support</a>` : ''}<a href="/wrapped">Wrapped</a><a href="/dash">Dashboard</a>${u ? `<span class="mut">${esc(u.user.username)}</span>` : '<a class="btn p" href="/login">Login</a>'}</nav>
<main>${body}</main>
<footer><div class="row"><a class="btn" href="${ids.base ? invite(ids.base) : '#'}">Invite Lunaly</a>${SUPPORT ? `<a class="btn" href="${esc(SUPPORT)}">Discord server</a>` : ''}<a class="btn" href="/servers">Servers</a><a class="btn" href="/dash">Dashboard</a></div>
<p class="mut" style="margin-top:20px">${esc(NAME)} is not affiliated with Roblox or Emergency Response: Liberty County.</p></footer>
<script>const c=document.getElementById('s');if(c){const x=c.getContext('2d');let W,H;const r=()=>{W=c.width=innerWidth;H=c.height=innerHeight};r();onresize=r;
const f=Array.from({length:90},()=>({x:Math.random()*innerWidth,y:Math.random()*innerHeight,r:Math.random()*2.5+.8,v:Math.random()+.4}));
(function d(){x.clearRect(0,0,W,H);x.fillStyle='rgba(255,255,255,.8)';f.forEach(p=>{p.y+=p.v;p.x+=Math.sin(p.y/40)*.4;if(p.y>H){p.y=-5;p.x=Math.random()*W}x.beginPath();x.arc(p.x,p.y,p.r,0,7);x.fill()});requestAnimationFrame(d)})()}</script><script>
document.addEventListener('click',function(e){var b=e.target.closest('.btn');if(!b)return;var r=b.getBoundingClientRect(),d=Math.max(r.width,r.height),x=document.createElement('span');x.className='rip';x.style.cssText='width:'+d+'px;height:'+d+'px;left:'+(e.clientX-r.left-d/2)+'px;top:'+(e.clientY-r.top-d/2)+'px';b.appendChild(x);setTimeout(function(){x.remove()},600)});
var els=document.querySelectorAll('.rv');
if(!('IntersectionObserver' in window)){els.forEach(function(e){e.classList.add('in')})}else{var o=new IntersectionObserver(function(en){en.forEach(function(x){if(x.isIntersecting){x.target.classList.add('in');o.unobserve(x.target);setTimeout(function(){x.target.style.transitionDelay=''},1000)}})},{threshold:.12});els.forEach(function(e,i){e.style.transitionDelay=(i%6)*80+'ms';o.observe(e)})}
document.querySelectorAll('[data-count]').forEach(function(el){var t=+el.dataset.count,i=0;(function f(){i+=Math.max(1,Math.ceil(t/40));if(i>t)i=t;el.textContent=i;if(i<t)requestAnimationFrame(f)})()});
</script></body></html>`;
};

const S = new Map(), app = express();
const cookie = q => Object.fromEntries((q.headers.cookie || '').split(';').filter(Boolean).map(x => x.trim().split('=')));
// not logged in: remember where they were going, send them to Discord, then bring them back
const who = (q, s, nx) => {
  q.u = S.get(cookie(q).sid); if (q.u) return nx();
  s.setHeader('Set-Cookie', `nx=${encodeURIComponent(q.originalUrl)}; Path=/; Max-Age=600; SameSite=Lax`).redirect('/login');
};
const mine = (q, s, nx) => {
  q.g = q.u.guilds.find(x => x.id === q.params.id); if (!q.g) return s.sendStatus(403);
  const G = gd(q.g.id), ic = q.g.icon ? `https://cdn.discordapp.com/icons/${q.g.id}/${q.g.icon}.png?size=128` : '';
  if (G.name !== q.g.name || G.icon !== ic) { G.name = q.g.name; G.icon = ic; save(); }
  nx();
};
const stripe = async (p, b) => (await fetch('https://api.stripe.com/v1' + p, { method: 'POST', headers: { Authorization: 'Bearer ' + E.STRIPE_KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(b) })).json();

// Stripe webhook (raw body) - flips Lunaly+ on/off automatically and re-brands the bot
app.post('/stripe', express.raw({ type: '*/*' }), (q, s) => {
  const h = Object.fromEntries((q.headers['stripe-signature'] || '').split(',').map(x => x.split('=')));
  const ok = h.v1 && crypto.createHmac('sha256', E.STRIPE_WHSEC || '').update(h.t + '.' + q.body).digest('hex') === h.v1;
  if (!ok) return s.sendStatus(400);
  const ev = JSON.parse(q.body), o = ev.data.object, m = o.metadata || {}, g = m.guild;
  const paid = ev.type === 'checkout.session.async_payment_succeeded' || (ev.type === 'checkout.session.completed' && o.payment_status !== 'unpaid');
  if (g && paid) {
    const w = m.kind === 'wrapped'; if (w) gd(g).wrapped = true; else { gd(g).plus = true; brand(g).catch(() => {}); } save();
    if (m.channel) clients.base?.channels.fetch(m.channel).then(c => c?.send(ui('Payment received', `${m.user ? `<@${m.user}> ` : ''}${w ? `Lunaly Wrapped ${WY} is unlocked for this server.` : 'Lunaly+ is now active on this server. Lunaly is updating its name and logo.'}`, [link('Open dashboard', `${BASE}/g/${g}`)]))).catch(() => {});
  }
  if (g && ev.type === 'customer.subscription.deleted') { gd(g).plus = false; save(); brand(g).catch(() => {}); }
  s.sendStatus(200);
});
app.use(express.urlencoded({ extended: false }));

const feat = (i, t, d) => `<div class="glass card rv hov"><div class="ico">${i}</div><h3>${t}</h3><p class="mut">${d}</p></div>`;
const faq = (q, a) => `<details class="glass rv"><summary>${q}</summary><p class="mut">${a}</p></details>`;
const stat = (n, l) => `<div class="glass card rv hov"><div class="num" data-count="${n}">0</div><div class="mut">${l}</div></div>`;
app.get('/', (q, s) => {
  const u = S.get(cookie(q).sid), gs = Object.values(D.guilds);
  s.send(page(`
${WS().s === 'counting' || WS().s === 'ready' ? `<a href="/wrapped" style="display:block">${cdHtml()}</a><br>` : WS().s === 'live' ? `<a class="glass card rv hov" href="/wrapped" style="display:block;text-align:center;margin-bottom:20px"><span class="tag">NEW</span> &nbsp; Lunaly Wrapped ${WY} is out now. Watch it</a>` : ''}<div class="hero">${LOGO ? `<img class="logo big" src="${esc(LOGO)}" alt="">` : ''}<h1>${esc(NAME)}</h1><p class="mut" style="font-size:20px">The festive ER:LC platform for sessions, departments and moderation.</p>
<div class="row" style="justify-content:center"><a class="btn p" href="${ids.base ? invite(ids.base) : '#'}">Add to Discord</a><a class="btn" href="/servers">Browse servers</a>${SUPPORT ? `<a class="btn" href="${esc(SUPPORT)}">Support server</a>` : ''}<a class="btn" href="/dash">Dashboard</a></div></div>
<div class="grid stats">${stat(gs.length, 'Servers set up')}${stat(gs.filter(g => g.plus).length, 'Lunaly+ servers')}${stat(gs.filter(g => g.plus && g.pub).length, 'Public servers')}${stat(CMDS.length, 'Slash commands')}</div>
<h2 class="sec rv" id="features">Everything your community needs</h2>
<div class="grid">${feat('D', 'Departments', 'Create departments, set Discord roles and manage every roster from the dashboard.')}${feat('A', 'Applications', 'Players apply on your public page. You accept and Lunaly hands out the role.')}${feat('P', 'Public server page', 'Your own page on the Lunaly directory with live players, departments and open positions.')}${feat('B', 'Automatic branding', 'Upgrade to Lunaly+ and the bot changes its name and logo in your server instantly.')}${feat('S', 'Live server info', 'See players, join code and queue straight from ER:LC with /server and /players.')}${feat('V', 'Session tools', 'Start, vote on and end sessions with clean, modern Discord messages.')}${feat('T', 'Shift tracking', 'Staff clock in and out, and Lunaly keeps their total time.')}${feat('C', 'In-game commands', 'Run ER:LC commands from Discord without opening Roblox.')}${feat('L', 'Server logs', 'Check recent joins, kills and command usage in seconds.')}${feat('M', 'Live player map', 'See where everyone is in your ER:LC server, with postals and streets, updating live.')}${feat('Z', 'Safe zones', 'Draw zones on the map and get Discord alerts when players enter them.')}${feat('R', 'In-game reminders', 'Schedule hints and messages that Lunaly+ sends in game automatically.')}</div>
<h2 class="sec rv">Get started in 3 steps</h2>
<div class="grid">${feat('1', 'Invite the bot', 'Add Lunaly to your Discord server with one click.')}${feat('2', 'Link ER:LC', 'Paste your server key with /setup or on the dashboard.')}${feat('3', 'Run your community', 'Build departments, run sessions and go public. You are live.')}</div>
<h2 class="sec rv" id="pricing">Simple pricing</h2>
<div class="grid"><div class="glass card rv hov"><h3>Lunaly</h3><div class="num">Free</div><ul class="ck"><li>Server info and players</li><li>Sessions, shifts and logs</li><li>In-game commands</li><li>Up to 3 departments</li><li>Web dashboard</li></ul><div class="row"><a class="btn" href="${ids.base ? invite(ids.base) : '#'}">Add Lunaly</a></div></div>
<div class="glass card rv hov"><span class="tag">PLUS</span><h3>Lunaly+</h3><div class="num">$7.99<span class="mut" style="font-size:16px"> / month</span></div><ul class="ck"><li>Everything in Lunaly</li><li>Lunaly+ name and logo applied automatically</li><li>Public server page and directory listing</li><li>Department applications with automatic roles</li><li>Up to 25 departments</li><li>Full CAD (warrants, BOLOs, citations, arrests)</li><li>Custom session messages</li><li>Safe zones with Discord alerts</li><li>Automatic in-game reminders</li></ul><div class="row"><a class="btn p" href="/dash">Get Lunaly+</a></div></div>
<div class="glass card rv hov"><span class="tag">ONE-TIME</span><h3>Wrapped ${WY}</h3><div class="num">${WLABEL}</div><ul class="ck"><li>Animated year in review of your server</li><li>Staff hours, top staff and CAD stats</li><li>Full screen story with music</li><li>Free with Lunaly+</li></ul><div class="row"><a class="btn" href="/wrapped">Learn more</a></div></div></div>
<h2 class="sec rv" id="faq">Questions</h2>
<div class="faq">${faq('Where do I find my ER:LC server key?', 'Open your ER:LC private server settings in game and copy the Server Key, then use /setup or paste it on your dashboard.')}${faq('Do I need a second bot for Lunaly+?', 'No. Lunaly+ is the same bot. The moment you upgrade, it changes its nickname and logo to Lunaly+ in your server.')}${faq('How do departments and applications work?', 'Create departments on your dashboard and link a Discord role to each one. With Lunaly+, players apply on your public page and Lunaly gives them the role when you accept.')}${faq('Can I cancel Lunaly+?', 'Yes, any time from your server dashboard.')}${faq('Who can use the dashboard?', 'Anyone with the Manage Server permission in your Discord server.')}${SUPPORT ? faq('I need help.', `Join our <a href="${esc(SUPPORT)}" style="text-decoration:underline">support server</a> and ask.`) : ''}</div>
`, u));
});

app.get('/login', (q, s) => s.redirect(`https://discord.com/oauth2/authorize?client_id=${ids.base}&response_type=code&scope=identify%20guilds&redirect_uri=${encodeURIComponent(REDIRECT)}`));
app.get('/callback', async (q, s) => {
  try {
    const t = await (await fetch('https://discord.com/api/oauth2/token', { method: 'POST', body: new URLSearchParams({ client_id: ids.base, client_secret: E.CLIENT_SECRET, grant_type: 'authorization_code', code: q.query.code, redirect_uri: REDIRECT }) })).json();
    const H = { Authorization: 'Bearer ' + t.access_token };
    const user = await (await fetch('https://discord.com/api/users/@me', { headers: H })).json();
    const guilds = (await (await fetch('https://discord.com/api/users/@me/guilds', { headers: H })).json()).filter(g => g.owner || (BigInt(g.permissions) & 0x20n));
    const sid = crypto.randomBytes(24).toString('hex'); S.set(sid, { user, guilds });
    let nx = ''; try { nx = decodeURIComponent(cookie(q).nx || ''); } catch {}
    s.setHeader('Set-Cookie', [`sid=${sid}; HttpOnly; Path=/; Max-Age=604800; SameSite=Lax`, 'nx=; Path=/; Max-Age=0']).redirect(/^\/(?!\/)/.test(nx) ? nx : '/dash');
  } catch { s.status(500).send('Login failed'); }
});

app.get('/dash', who, (q, s) => s.send(page(`<h1>Hello, ${esc(q.u.user.global_name || q.u.user.username)}!</h1><div class="grid">${q.u.guilds.map(g => {
  const p = gd(g.id).plus;
  return `<div class="glass card rv hov"><div style="display:flex;justify-content:space-between"><span class="mut">${g.owner ? 'Owner' : 'Manager'}</span>${p ? '<span class="tag">PLUS</span>' : ''}</div><h3>${esc(g.name)}</h3>
<div class="row"><a class="btn p" href="/g/${g.id}">Dashboard</a>${p ? `<a class="btn" href="/g/${g.id}/cad">CAD</a>` : ''}</div></div>`;
}).join('')}</div>`, q.u)));

const brandCard = (G, id) => `<br><div class="glass card rv hov"><h3>Lunaly+ branding</h3><p class="mut">${G.branded ? `Active. Lunaly shows as <b>${esc(G.nick || PLUS_NICK)}</b> with the Plus logo in your server.` : 'Not applied yet. It applies automatically, or press the button.'}${G.brandErr ? `<br><span style="color:#ff8a8a">${esc(G.brandErr)}</span>` : ''}</p>
<form method="post" action="/g/${id}/brand"><input name="nick" maxlength="32" placeholder="${esc(PLUS_NICK)}" value="${esc(G.nick)}"><button class="btn p">Apply name and logo</button></form></div>`;
app.get('/g/:id', who, mine, (q, s) => {
  const G = gd(q.g.id), p = G.plus, id = q.g.id, owner = q.u.user.id === E.OWNER_ID;
  s.send(page(`<h1>${esc(q.g.name)} ${p ? '<span class="tag">PLUS</span>' : ''}</h1>${flash(q)}${tiles(id, p)}<br>
<div class="glass card rv hov"><h3>ER:LC server key</h3><form method="post" action="/g/${id}/key"><input name="key" type="password" placeholder="${G.key ? 'Saved: ' + G.key.slice(0, 4) + '...' + G.key.slice(-4) + ' (' + G.key.length + ' chars) - paste to replace' : 'Paste your server key'}"><button class="btn p">Save and test</button></form><form method="post" action="/g/${id}/key/test"><button class="btn">Test connection</button></form></div><br>
<div class="glass card rv hov"><h3>Custom session message</h3>${p ? `<form method="post" action="/g/${id}/msg"><textarea name="msg" rows="4" placeholder="Peacetime open! Code {code} - {players}/{max}">${esc(G.msg)}</textarea><button class="btn p">Save</button></form>
<div class="row"><a class="btn" href="/g/${id}/cad">Open CAD</a></div>`
    : `<p class="mut">Unlock custom session messages, departments with applications, a public server page, a full CAD and the Lunaly+ name and logo in your server.</p><form method="post" action="/g/${id}/buy"><button class="btn p">Get Lunaly+ - $7.99/mo</button></form>`}</div>
${p ? brandCard(G, id) : ''}${extraHtml(G, id)}
${p && !LIVE ? `<br><form method="post" action="/g/${id}/cancel"><button class="btn">Cancel Plus (demo)</button></form>` : ''}
${owner ? `<br><form method="post" action="/g/${id}/toggle"><button class="btn">Owner: toggle Plus</button></form>` : ''}`, q.u));
});
const testKey = async (q, s) => {
  try { const j = await erlc(q.g.id, ''); s.redirect(`/g/${q.g.id}?ok=${encodeURIComponent('Connected to ' + j.Name + ' (' + j.CurrentPlayers + '/' + j.MaxPlayers + ' players).')}`); }
  catch (e) { s.redirect(`/g/${q.g.id}?err=${encodeURIComponent(e.message)}`); }
};
app.post('/g/:id/key', who, mine, (q, s) => { if (q.body.key) { gd(q.g.id).key = q.body.key.trim().replace(/^["']|["']$/g, ''); save(); } testKey(q, s); });
app.post('/g/:id/key/test', who, mine, testKey);
app.post('/g/:id/msg', who, mine, (q, s) => { if (gd(q.g.id).plus) { gd(q.g.id).msg = q.body.msg.slice(0, 1500); save(); } s.redirect('/g/' + q.g.id); });
app.post('/g/:id/toggle', who, mine, (q, s) => { if (q.u.user.id === E.OWNER_ID) { gd(q.g.id).plus = !gd(q.g.id).plus; save(); brand(q.g.id).catch(() => {}); } s.redirect('/g/' + q.g.id); });
app.post('/g/:id/buy', who, mine, async (q, s) => {
  try { s.redirect(await checkoutUrl('plus', q.g.id, q.g.name)); } catch (e) { s.status(500).send(esc(e.message)); }
});

// Demo checkout (used only when STRIPE_KEY is empty): no real payment is taken
app.get('/g/:id/checkout', who, mine, (q, s) => {
  const id = q.g.id;
  if (gd(id).plus) return s.redirect('/g/' + id);
  s.send(page(`<h1>Lunaly+ Checkout</h1>
<div class="glass card rv hov"><h3>Order summary</h3><table><tr><td>Lunaly+ for ${esc(q.g.name)}</td><td style="text-align:right">$7.99 / month</td></tr></table>
<form method="post" action="/g/${id}/checkout"><h3>Payment method</h3>
<select name="method"><option>Credit / Debit card</option><option>PayPal</option><option>Apple Pay</option><option>Google Pay</option></select>
<label class="mut"><input type="checkbox" required style="width:auto"> I agree to the Terms and the monthly billing.</label>
<div class="row"><button class="btn p">Pay $7.99</button><a class="btn" href="/g/${id}">Cancel</a></div></form>
<p class="mut">Free during launch: no real payment is taken. Lunaly changes its name and logo in your server as soon as you pay.</p></div>`, q.u));
});
app.post('/g/:id/checkout', who, mine, (q, s) => { if (!LIVE) { Object.assign(gd(q.g.id), { plus: true, paidAt: Date.now() }); save(); brand(q.g.id).catch(() => {}); } s.redirect('/g/' + q.g.id); });
app.post('/g/:id/cancel', who, mine, (q, s) => { if (!LIVE) { gd(q.g.id).plus = false; save(); brand(q.g.id).catch(() => {}); } s.redirect('/g/' + q.g.id); });

// CAD (Lunaly+ only): three panel dashboard - profile + online players | create log + live activity | incident logs
const plusOnly = (q, s, nx) => gd(q.params.id).plus ? nx() : s.redirect('/g/' + q.params.id);
const CAD_TYPES = ['Warrant', 'BOLO', 'Citation', 'Arrest', 'Warning', 'Note'];
const CAD_CSS = `
.cad{max-width:1500px;margin:0 auto}.cadhead{display:flex;align-items:center;gap:14px;flex-wrap:wrap}.cadhead h1{margin:8px 0 18px}
.cadgrid{display:grid;grid-template-columns:330px minmax(0,1fr) 400px;gap:18px;align-items:start}.col{display:grid;gap:18px;min-width:0}
@media(max-width:1150px){.cadgrid{grid-template-columns:1fr 1fr}}@media(max-width:760px){.cadgrid{grid-template-columns:1fr}}
.ph{display:flex;align-items:center;gap:10px;margin-bottom:12px}.ph h3{margin:0;flex:1}.grip{opacity:.35;letter-spacing:-3px;font-weight:800}
.pr{display:flex;align-items:center;gap:14px}.pr b{font-size:20px;display:block}
.av{width:58px;height:58px;border-radius:50%;object-fit:cover;background:linear-gradient(135deg,var(--a),var(--b));display:grid;place-items:center;font-weight:800;color:#08110d;font-size:22px;flex:none;position:relative}
.avw{position:relative;flex:none}.dot{position:absolute;right:0;bottom:0;width:15px;height:15px;border-radius:50%;border:3px solid #17191f;background:#8a8f98}.dot.on{background:#2ee6a6;box-shadow:0 0 10px #2ee6a6}
.shift{width:100%;margin-top:16px;padding:13px;border-radius:14px;border:1px solid rgba(46,230,166,.5);background:rgba(46,230,166,.14);color:#2ee6a6;font-family:inherit;font-weight:700;font-size:15px;cursor:pointer;transition:all .25s}
.shift:hover{background:rgba(46,230,166,.24);transform:translateY(-2px)}.shift.end{border-color:rgba(255,106,106,.55);background:rgba(255,106,106,.14);color:#ff8a8a}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 4px}.chip input{display:none}
.chip span{display:inline-block;padding:9px 18px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.07);cursor:pointer;font-size:14px;font-weight:600;transition:all .2s}
.chip span:hover{background:rgba(255,255,255,.14)}.chip input:checked+span{border-color:var(--a);background:rgba(255,255,255,.18);box-shadow:0 0 0 3px rgba(255,255,255,.06),0 0 20px -4px var(--a)}
.t-warrant{color:#ff8a8a}.t-bolo{color:#ffb454}.t-citation{color:#ffd24d}.t-arrest{color:#7cc4ff}.t-warning{color:#ffb454}.t-note{color:#43e0ff}
.pill[class*=t-]{border-color:currentColor}
.ol,.fd{max-height:330px;overflow:auto}
.row2{display:flex;align-items:center;gap:10px;padding:10px 12px;margin:8px 0;border-radius:14px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);cursor:pointer;font-size:14px;transition:all .2s}
.row2:hover{background:rgba(255,255,255,.14);transform:translateX(3px)}.row2 .cs{color:rgba(255,255,255,.55);font-size:12px;min-width:46px}.row2 b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.team{padding:2px 10px;border-radius:8px;font-size:12px;font-weight:700;border:1px solid currentColor}
.fr{display:flex;gap:10px;align-items:center;padding:9px 12px;margin:6px 0;border-radius:12px;background:rgba(255,255,255,.06);font-size:14px}
.fr .k{font-size:11px;font-weight:800;letter-spacing:.5px;min-width:74px}.fr b{font-weight:600}.fr .mut{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fr em{font-style:normal;opacity:.6;font-size:12px}
.k-joined{color:#2ee6a6}.k-left{color:#ff8a8a}.k-kill{color:#ff6a4d}.k-command{color:#7cc4ff}
#recs{max-height:640px;overflow:auto}
.rec{padding:14px 16px;margin:12px 0;border-radius:18px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.12)}
.rh{display:flex;align-items:center;gap:10px}.rh .mut{font-size:12px}.rh form{margin-left:auto}
.x{background:none;border:0;color:#fff;opacity:.5;font-size:24px;line-height:1;cursor:pointer;margin:0;padding:0 4px;width:auto}.x:hover{opacity:1}
.who{display:flex;align-items:center;gap:10px;margin:10px 0}.who i{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-style:normal;font-weight:800;color:#08110d;background:linear-gradient(135deg,var(--a),var(--b))}
.why{padding:10px 14px;border-radius:12px;background:rgba(0,0,0,.28)}.why small{font-size:12px}.why p{margin:4px 0 0;font:14px ui-monospace,Menlo,monospace;word-break:break-word}
.by{font-size:13px;margin-top:10px}
`;
const CAD_JS = `(function(){
var root=document.getElementById('cad'),id=root.dataset.id,ol=document.getElementById('ol'),fd=document.getElementById('fd'),cs=document.getElementById('cs'),oc=document.getElementById('oc'),dl=document.getElementById('online');
var col={Police:'#4da3ff',Sheriff:'#c8a15a',Fire:'#ff6a4d',DOT:'#ffd24d',Civilian:'#cfd3da',Jail:'#ff9f40'};
function esc(t){return String(t==null?'':t).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function ago(s){return s<60?s+'s':s<3600?Math.floor(s/60)+'m':Math.floor(s/3600)+'h'}
function render(d){
  cs.textContent='ER:LC connected';cs.className='pill live';oc.textContent=d.players.length;
  ol.innerHTML=d.players.map(function(p){var c=col[p.team]||'#aaa';return '<div class="row2" data-n="'+esc(p.name)+'"><span class="cs">'+esc(p.callsign||'-')+'</span><b>'+esc(p.name)+'</b><span class="team" style="color:'+c+'">'+esc(p.team)+'</span></div>'}).join('')||'<p class="mut">Nobody is in game.</p>';
  dl.innerHTML=d.players.map(function(p){return '<option value="'+esc(p.name)+'">'}).join('');
  fd.innerHTML=d.feed.map(function(f){return '<div class="fr"><span class="k k-'+f.k+'">'+f.k.toUpperCase()+'</span><b>'+esc(f.who)+'</b><span class="mut">'+esc(f.text)+'</span><em>'+ago(f.ago)+'</em></div>'}).join('')||'<p class="mut">No activity yet.</p>';
}
function tick(){fetch('/g/'+id+'/api/cad').then(function(r){return r.json()}).then(function(d){
  if(d.error){cs.textContent='Not connected';cs.className='pill';ol.innerHTML='<p class="mut">'+esc(d.error)+'</p>';fd.innerHTML='';return}render(d)}).catch(function(){cs.textContent='Offline';cs.className='pill'})}
ol.addEventListener('click',function(e){var r=e.target.closest('.row2');if(r){var i=document.getElementById('cadname');i.value=r.dataset.n;i.focus()}});
var sq=document.getElementById('sq'),cnt=document.getElementById('cnt');
function filt(){var q=sq.value.toLowerCase(),a=document.querySelectorAll('.rec'),n=0;a.forEach(function(r){var m=r.dataset.q.indexOf(q)>-1;r.style.display=m?'':'none';if(m)n++});cnt.textContent=n+' shown of '+a.length}
sq.oninput=filt;filt();tick();setInterval(tick,8000);
})();`;
// one ER:LC call for players + join/kill/command logs
const cadLive = async g => {
  const k = gd(g).key;
  if (!k) throw Error('No ER:LC server key linked. Add it on the server dashboard.');
  const h = { 'server-key': k }; if (E.ERLC_GLOBAL_KEY) h.Authorization = E.ERLC_GLOBAL_KEY;
  const r = await fetch('https://api.erlc.gg/v2/server?Players=true&JoinLogs=true&KillLogs=true&CommandLogs=true', { headers: h });
  if (!r.ok) throw await apiFail(r);
  const j = await r.json(), now = Date.now() / 1000;
  const feed = [
    ...(j.JoinLogs || []).map(x => ({ t: x.Timestamp, k: x.Join ? 'joined' : 'left', who: nm(x.Player), text: '' })),
    ...(j.KillLogs || []).map(x => ({ t: x.Timestamp, k: 'kill', who: nm(x.Killer), text: 'killed ' + nm(x.Killed) })),
    ...(j.CommandLogs || []).map(x => ({ t: x.Timestamp, k: 'command', who: nm(x.Player), text: x.Command })),
  ].filter(x => x.t).sort((a, b) => b.t - a.t).slice(0, 25).map(x => ({ k: x.k, who: x.who, text: x.text, ago: Math.max(0, Math.round(now - x.t)) }));
  return { players: (j.Players || []).map(norm), feed };
};
app.get('/g/:id/api/cad', who, mine, plusOnly, async (q, s) => {
  try { s.json(await cadLive(q.g.id)); } catch (e) { s.status(500).json({ error: e.message }); }
});
app.get('/g/:id/cad', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), id = q.g.id, u = q.u.user, me = G.shifts[u.id], on = !!(me && me.on);
  const av = u.avatar ? `<img class="av" src="https://cdn.discordapp.com/avatars/${esc(u.id)}/${esc(u.avatar)}.png?size=128" alt="">` : `<div class="av">${esc((u.username || '?')[0].toUpperCase())}</div>`;
  const chips = CAD_TYPES.map((t, k) => `<label class="chip"><input type="radio" name="type" value="${t}"${k === 0 ? ' checked' : ''}><span class="t-${t.toLowerCase()}">${t}</span></label>`).join('');
  const cards = G.records.map((r, i) => `<div class="rec" data-q="${esc([r.name, r.details, r.type, r.by].join(' ').toLowerCase())}"><div class="rh"><span class="pill t-${esc(String(r.type).toLowerCase())}">${esc(r.type)}</span><span class="mut">${r.t ? when(r.t) : ''}</span><form method="post" action="/g/${id}/cad/del"><input type="hidden" name="i" value="${i}"><button class="x" title="Delete">&times;</button></form></div>
<div class="who"><i>${esc(String(r.name || '?')[0].toUpperCase())}</i><b>${esc(r.name)}</b></div>${r.details ? `<div class="why"><small class="mut">Reason</small><p>${esc(r.details)}</p></div>` : ''}<div class="by mut">by ${esc(r.by)}</div></div>`).join('') || '<p class="mut">No records yet. Create one to get started.</p>';
  const status = on ? `On shift for ${dur(Date.now() - me.on)}` : `Off shift${me && me.total ? ' - ' + dur(me.total) + ' total' : ''}`;
  s.send(page(`<style>${CAD_CSS}</style><div class="cad" id="cad" data-id="${id}">
<div class="cadhead"><h1>CAD <span class="mut" style="font-size:18px">${esc(q.g.name)}</span></h1><span class="pill" id="cs">Connecting...</span></div>${flash(q)}
<div class="cadgrid">
<div class="col">
<div class="glass card"><div class="ph"><h3>Profile</h3><span class="grip">&#8942;&#8942;</span></div><div class="pr"><div class="avw">${av}<span class="dot${on ? ' on' : ''}"></span></div><div><b>${esc(u.global_name || u.username)}</b><span class="mut">${q.g.owner ? 'Owner' : 'Manager'} - ${status}</span></div></div>
<form method="post" action="/g/${id}/cad/shift"><button class="shift${on ? ' end' : ''}">${on ? 'End Shift' : 'Start Shift'}</button></form></div>
<div class="glass card"><div class="ph"><h3>Online</h3><span class="pill" id="oc">0</span></div><div class="ol" id="ol"><p class="mut">Loading...</p></div></div>
</div>
<div class="col">
<form class="glass card" method="post" action="/g/${id}/cad"><div class="ph"><h3>Create Incident Log</h3><span class="grip">&#8942;&#8942;</span></div><div class="chips">${chips}</div>
<span class="lbl">Roblox username *</span><input id="cadname" name="name" list="online" placeholder="Search by username (click a player on the left)" required maxlength="40" autocomplete="off"><datalist id="online"></datalist>
<span class="lbl">Reason</span><textarea name="details" rows="4" maxlength="500" placeholder="Reason for this log"></textarea><button class="btn p">Add log</button></form>
<div class="glass card"><div class="ph"><h3>Live Activity</h3><span class="pill live">LIVE</span></div><div class="fd" id="fd"><p class="mut">Loading...</p></div></div>
</div>
<div class="col">
<div class="glass card"><div class="ph"><h3>Incident Logs</h3><span class="grip">&#8942;&#8942;</span></div><input id="sq" placeholder="Search by username, type, reason or moderator..."><p class="mut" id="cnt" style="margin:0 0 6px;font-size:13px"></p><div id="recs">${cards}</div></div>
</div>
</div></div><script>${CAD_JS}</script>`, q.u, true));
});
app.post('/g/:id/cad', who, mine, plusOnly, (q, s) => {
  const b = q.body, name = String(b.name || '').trim().slice(0, 40);
  if (name) { gd(q.g.id).records.unshift({ type: CAD_TYPES.includes(b.type) ? b.type : 'Note', name, details: String(b.details || '').slice(0, 500), by: q.u.user.username, t: Date.now() }); save(); }
  s.redirect(`/g/${q.g.id}/cad`);
});
app.post('/g/:id/cad/del', who, mine, plusOnly, (q, s) => { gd(q.g.id).records.splice(+q.body.i, 1); save(); s.redirect(`/g/${q.g.id}/cad`); });
app.post('/g/:id/cad/shift', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), v = (G.shifts[q.u.user.id] ??= { on: 0, total: 0 });
  v.name = q.u.user.username; if (v.on) { v.total += Date.now() - v.on; v.on = 0; } else v.on = Date.now();
  save(); s.redirect(`/g/${q.g.id}/cad`);
});


const LIVE_JS = `
(function(){
var root=document.getElementById('live'),id=root.dataset.id,cv=document.getElementById('map'),cx=cv.getContext('2d'),tb=document.getElementById('tb'),info=document.getElementById('info');
var col={Police:'#4da3ff',Sheriff:'#c8a15a',Fire:'#ff6a4d',DOT:'#ffd24d',Civilian:'#ffffff',Jail:'#ff9f40'};
function esc(t){return String(t).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function draw(d){
  var W=cv.width,H=cv.height;cx.clearRect(0,0,W,H);
  var P=d.players.filter(function(p){return p.x!==null}),xs=[],zs=[];
  P.forEach(function(p){xs.push(p.x);zs.push(p.z)});
  d.zones.forEach(function(z){xs.push(z.x-z.r,z.x+z.r);zs.push(z.z-z.r,z.z+z.r)});
  if(!xs.length){cx.fillStyle='rgba(255,255,255,.6)';cx.font='16px sans-serif';cx.fillText('No location data yet.',20,30);return}
  var x0=Math.min.apply(null,xs),x1=Math.max.apply(null,xs),z0=Math.min.apply(null,zs),z1=Math.max.apply(null,zs);
  var k=Math.min((W-80)/((x1-x0)||1),(H-80)/((z1-z0)||1)),ox=(W-(x1-x0)*k)/2,oy=(H-(z1-z0)*k)/2;
  function X(x){return ox+(x-x0)*k}function Y(z){return oy+(z-z0)*k}
  d.zones.forEach(function(z){cx.beginPath();cx.arc(X(z.x),Y(z.z),z.r*k,0,7);cx.fillStyle='rgba(46,230,166,.14)';cx.fill();cx.strokeStyle='rgba(46,230,166,.8)';cx.lineWidth=2;cx.stroke();cx.fillStyle='#2ee6a6';cx.font='12px sans-serif';cx.fillText(z.name,X(z.x)-20,Y(z.z)-z.r*k-6)});
  P.forEach(function(p){cx.beginPath();cx.arc(X(p.x),Y(p.z),6,0,7);cx.fillStyle=col[p.team]||'#aaa';cx.fill();cx.strokeStyle='rgba(0,0,0,.5)';cx.lineWidth=1.5;cx.stroke();cx.fillStyle='#fff';cx.font='11px sans-serif';cx.fillText(p.name,X(p.x)+9,Y(p.z)+4)});
}
function render(d){
  info.innerHTML='<b>'+esc(d.name||'Server')+'</b> &nbsp; '+d.cur+'/'+d.max+' players &nbsp; Queue: '+d.queue+' &nbsp; Code: <b>'+esc(d.code||'-')+'</b>';
  tb.innerHTML=d.players.map(function(p){var loc=(p.postal||p.street)?('Postal '+esc(p.postal||'?')+' - '+esc(p.street||'Unknown street')):'Unknown';return '<tr><td>'+esc(p.name)+'</td><td>'+esc(p.team)+'</td><td>'+esc(p.callsign||'-')+'</td><td>'+loc+'</td><td>'+esc(p.zones.join(', ')||'-')+'</td></tr>'}).join('')||'<tr><td colspan="5">Nobody is in game.</td></tr>';
  draw(d);
}
function tick(){fetch('/g/'+id+'/api/live').then(function(r){return r.json()}).then(function(d){if(d.error){info.textContent=d.error;return}render(d)}).catch(function(){info.textContent='Could not reach the server.'})}
tick();setInterval(tick,8000);
})();`;

/* ------------- dashboard tools ------------- */
const rid = () => crypto.randomBytes(3).toString('hex');
const flash = q => q.query.ok ? `<div class="glass card" style="margin-bottom:16px">${esc(q.query.ok)}</div>` : q.query.err ? `<div class="glass card" style="margin-bottom:16px;border-color:#ff6a6a">${esc(q.query.err)}</div>` : '';
const go = (s, id, path, k, m) => s.redirect(`/g/${id}/${path}?${k}=${encodeURIComponent(m)}`);
const act = (G, by, text) => { G.activity.unshift({ t: Date.now(), by, text }); G.activity = G.activity.slice(0, 40); };
const sub = (q, title, inner) => page(`<div class="row" style="margin:0 0 10px"><a class="btn" href="/g/${q.g.id}">Back</a></div><h1>${title} <span class="mut" style="font-size:18px">${esc(q.g.name)}</span></h1>${inner}`, q.u);
const when = t => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const tile = (id, p, href, name, desc, plusOnlyTile) => plusOnlyTile && !p
  ? `<div class="glass card rv hov" style="opacity:.8"><span class="tag">PLUS</span><h3>${name}</h3><p class="mut">${desc}</p><form method="post" action="/g/${id}/buy"><button class="btn">Unlock</button></form></div>`
  : `<a class="glass card rv hov" href="/g/${id}/${href}" style="display:block"><h3>${name}</h3><p class="mut">${desc}</p></a>`;
const tiles = (id, p) => `<div class="grid">${[
  ['departments', 'Departments', 'Create departments, link roles and manage rosters.'],
  ['applications', 'Applications', 'Review applicants. Accepted members get their role automatically.', 1],
  ['public', 'Public Page', 'Put your server on the Lunaly directory.', 1],
  ['live', 'Live Players', 'See where everyone is in your ER:LC server.'],
  ['mod', 'Mod Panel', 'Send hints, messages, PMs, kicks and bans.'],
  ['logs', 'Server Logs', 'Joins, kills and command usage.'],
  ['shifts', 'Shifts', 'Staff shift time leaderboard.'],
  ['zones', 'Safe Zones', 'Draw zones and get alerts when players enter.', 1],
  ['reminders', 'In-game Reminders', 'Automatic hints and messages on a timer.', 1],
  ['cad', 'CAD', 'Warrants, BOLOs, citations and arrests.', 1],
  ['wrapped', 'Wrapped ' + WY, 'Your server year in review, with music.'],
].map(t => tile(id, p, t[0], t[1], t[2], t[3])).join('')}</div>`;
const extraHtml = (G, id) => !G.plus ? '' : `<br><div class="glass card"><h3>Alerts channel</h3><p class="mut">Safe zone alerts and new department applications are posted here. Turn on Developer Mode in Discord, right click the channel and copy its ID.</p>
<form method="post" action="/g/${id}/alert"><input name="ch" placeholder="Channel ID" value="${esc(G.alertCh)}"><button class="btn p">Save</button></form></div><br>
<div class="glass card"><h3>Recent activity</h3>${G.activity.length ? `<table>${G.activity.slice(0, 10).map(a => `<tr><td class="mut">${when(a.t)}</td><td>${esc(a.by)}</td><td>${esc(a.text)}</td></tr>`).join('')}</table>` : '<p class="mut">Nothing yet.</p>'}</div>`;
app.post('/g/:id/alert', who, mine, plusOnly, (q, s) => { gd(q.g.id).alertCh = String(q.body.ch || '').replace(/\D/g, '').slice(0, 25); save(); s.redirect('/g/' + q.g.id); });

// live data from the ER:LC v2 API (includes player locations)
const norm = p => { const L = p.Location || {}; return { name: nm(p.Player), team: p.Team || 'Unknown', perm: p.Permission || '', callsign: p.Callsign || '', x: L.LocationX ?? null, z: L.LocationZ ?? null, postal: L.PostalCode || '', street: L.StreetName || '', building: L.BuildingNumber || '' }; };
const live = async g => {
  const k = gd(g).key;
  if (!k) throw Error('No ER:LC server key linked. Add it on the server dashboard.');
  const h = { 'server-key': k }; if (E.ERLC_GLOBAL_KEY) h.Authorization = E.ERLC_GLOBAL_KEY;
  const r = await fetch('https://api.erlc.gg/v2/server?Players=true&Queue=true', { headers: h });
  if (!r.ok) throw await apiFail(r);
  const j = await r.json();
  return { name: j.Name, cur: j.CurrentPlayers, max: j.MaxPlayers, code: j.JoinKey, queue: Array.isArray(j.Queue) ? j.Queue.length : 0, players: (j.Players || []).map(norm) };
};
const inZ = (p, z) => p.x !== null && Math.hypot(p.x - z.x, p.z - z.z) <= z.r;

app.get('/g/:id/api/live', who, mine, async (q, s) => {
  try {
    const G = gd(q.g.id), L = await live(q.g.id), zs = G.plus ? G.zones : [];
    L.players.forEach(p => p.zones = zs.filter(z => inZ(p, z)).map(z => z.name));
    s.json({ ...L, zones: zs });
  } catch (e) { s.status(500).json({ error: e.message }); }
});
app.get('/g/:id/live', who, mine, (q, s) => s.send(sub(q, 'Live Players', `<div id="live" data-id="${q.g.id}">
<div class="glass card" id="info">Loading...</div><br>
<div class="glass card"><canvas id="map" width="960" height="520"></canvas><p class="mut">Top-down plot of every player. Safe zones (Lunaly+) show as green circles. Updates every 8 seconds.</p></div><br>
<div class="glass card" style="overflow-x:auto"><table><thead><tr><th>Player</th><th>Team</th><th>Callsign</th><th>Location</th><th>Zone</th></tr></thead><tbody id="tb"></tbody></table></div></div>
<script>${LIVE_JS}</script>`)));

// mod panel (free)
const mf = (id, type, title, t, x) => `<form class="glass card" method="post" action="/g/${id}/mod"><h3>${title}</h3><input type="hidden" name="type" value="${type}">${t ? '<input name="target" placeholder="Roblox username" required maxlength="20">' : ''}${x ? `<input name="text" placeholder="${x}" required maxlength="200">` : ''}<button class="btn p">Send</button></form>`;
app.get('/g/:id/mod', who, mine, (q, s) => { const id = q.g.id; s.send(sub(q, 'Mod Panel', `${flash(q)}<div class="grid">${mf(id, 'h', 'Hint', 0, 'Hint text')}${mf(id, 'm', 'Server message', 0, 'Message text')}${mf(id, 'pm', 'Private message', 1, 'Message')}${mf(id, 'kick', 'Kick', 1)}${mf(id, 'ban', 'Ban', 1)}${mf(id, 'unban', 'Unban', 1)}${mf(id, 'raw', 'Custom command', 0, ':command here')}</div>`)); });
app.post('/g/:id/mod', who, mine, async (q, s) => {
  const G = gd(q.g.id), { type, target = '', text = '' } = q.body, t = String(text).replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  try {
    if (target && !/^[A-Za-z0-9_]{1,20}$/.test(target)) throw Error('Invalid Roblox username.');
    const C = { h: ':h ' + t, m: ':m ' + t, pm: `:pm ${target} ${t}`, kick: ':kick ' + target, ban: ':ban ' + target, unban: ':unban ' + target, raw: t };
    const cmd = C[type];
    if (!cmd || (!t && ['h', 'm', 'pm', 'raw'].includes(type)) || (!target && ['pm', 'kick', 'ban', 'unban'].includes(type))) throw Error('Missing fields.');
    if (type === 'raw' && !t.startsWith(':')) throw Error('Commands start with ":".');
    await erlc(q.g.id, '/command', { command: cmd });
    act(G, q.u.user.username, 'Ran ' + cmd.slice(0, 80)); save();
    go(s, q.g.id, 'mod', 'ok', 'Sent: ' + cmd);
  } catch (e) { go(s, q.g.id, 'mod', 'err', e.message); }
});

// logs (free)
app.get('/g/:id/logs', who, mine, async (q, s) => {
  const t = ['join', 'kill', 'command'].includes(q.query.type) ? q.query.type : 'join', id = q.g.id;
  const line = x => x.Killer ? `${nm(x.Killer)} killed ${nm(x.Killed)}` : x.Command ? `${nm(x.Player)} ran ${x.Command}` : `${nm(x.Player)} ${x.Join ? 'joined' : 'left'}`;
  let rows;
  try { rows = (await erlc(id, `/${t}logs`)).slice(0, 60).map(x => `<tr><td class="mut">${when((x.Timestamp || 0) * 1000)}</td><td>${esc(line(x))}</td></tr>`).join('') || '<tr><td>No logs.</td></tr>'; }
  catch (e) { rows = `<tr><td>${esc(e.message)}</td></tr>`; }
  s.send(sub(q, 'Server Logs', `<div class="row" style="margin:0 0 16px">${['join', 'kill', 'command'].map(x => `<a class="btn ${x === t ? 'p' : ''}" href="/g/${id}/logs?type=${x}">${x[0].toUpperCase() + x.slice(1)}s</a>`).join('')}</div><div class="glass card" style="overflow-x:auto"><table>${rows}</table></div>`));
});

// shifts (free)
app.get('/g/:id/shifts', who, mine, (q, s) => {
  const id = q.g.id, R = Object.entries(gd(id).shifts).sort((a, b) => b[1].total - a[1].total);
  s.send(sub(q, 'Shifts', `${flash(q)}<div class="glass card" style="overflow-x:auto"><table><tr><th>#</th><th>Staff</th><th>Total time</th><th>Status</th></tr>${R.map(([u, v], i) => `<tr><td>${i + 1}</td><td>${esc(v.name || u)}</td><td>${dur(v.total + (v.on ? Date.now() - v.on : 0))}</td><td>${v.on ? '<span class="tag">On shift</span>' : '<span class="mut">Off</span>'}</td></tr>`).join('') || '<tr><td colspan=4 class="mut">No shifts yet. Staff use /shift start.</td></tr>'}</table></div>
<br><form method="post" action="/g/${id}/shifts/reset" class="glass card"><label class="mut"><input type="checkbox" required style="width:auto"> Reset everyone's shift time to zero</label><div class="row"><button class="btn">Reset shifts</button></div></form>`));
});
app.post('/g/:id/shifts/reset', who, mine, (q, s) => { const G = gd(q.g.id); for (const v of Object.values(G.shifts)) { v.total = 0; if (v.on) v.on = Date.now(); } act(G, q.u.user.username, 'Reset shifts'); save(); go(s, q.g.id, 'shifts', 'ok', 'Shifts reset.'); });

// safe zones (Lunaly+)
const ALERT = { never: 'No alerts', any: 'Alert when anyone enters', civ: 'Alert when civilians enter' };
app.get('/g/:id/zones', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), id = q.g.id;
  s.send(sub(q, 'Safe Zones', `${flash(q)}<form class="glass card" method="post" action="/g/${id}/zones"><h3>Add a zone</h3>
<select id="pl"><option value="">Fill X and Z from a player's current position...</option></select>
<input name="name" placeholder="Zone name (e.g. Police HQ)" required maxlength="40">
<div class="row"><input id="zx" name="x" type="number" step="any" placeholder="X" required style="flex:1"><input id="zz" name="z" type="number" step="any" placeholder="Z" required style="flex:1"><input name="r" type="number" placeholder="Radius (150)" style="flex:1"></div>
<select name="alert"><option value="never">${ALERT.never}</option><option value="any">${ALERT.any}</option><option value="civ">${ALERT.civ}</option></select>
<button class="btn p">Add zone</button><p class="mut">Alerts post to your alerts channel set on the server dashboard.</p></form><br>
<div class="glass card" style="overflow-x:auto"><table><tr><th>Name</th><th>X / Z</th><th>Radius</th><th>Alerts</th><th></th></tr>${G.zones.map(z => `<tr><td>${esc(z.name)}</td><td>${Math.round(z.x)} / ${Math.round(z.z)}</td><td>${z.r}</td><td>${ALERT[z.alert]}</td><td><form method="post" action="/g/${id}/zones/${z.id}/del"><button class="btn">Delete</button></form></td></tr>`).join('') || '<tr><td colspan=5 class="mut">No zones yet.</td></tr>'}</table></div>
<script>fetch('/g/${id}/api/live').then(function(r){return r.json()}).then(function(d){var s=document.getElementById('pl');(d.players||[]).forEach(function(p){if(p.x===null)return;var o=document.createElement('option');o.textContent=p.name+' (Postal '+(p.postal||'?')+')';o.dataset.x=p.x;o.dataset.z=p.z;s.appendChild(o)})}).catch(function(){});
document.getElementById('pl').onchange=function(){var o=this.selectedOptions[0];if(o&&o.dataset.x){document.getElementById('zx').value=o.dataset.x;document.getElementById('zz').value=o.dataset.z}};</script>`));
});
app.post('/g/:id/zones', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), b = q.body, x = +b.x, z = +b.z;
  if (!b.name || b.x === '' || b.z === '' || !isFinite(x) || !isFinite(z) || G.zones.length >= 25) return go(s, q.g.id, 'zones', 'err', 'Check the name and coordinates (max 25 zones).');
  G.zones.push({ id: rid(), name: b.name.slice(0, 40), x, z, r: Math.min(5000, Math.max(10, +b.r || 150)), alert: ALERT[b.alert] ? b.alert : 'never' });
  act(G, q.u.user.username, 'Added zone ' + b.name.slice(0, 40)); save(); go(s, q.g.id, 'zones', 'ok', 'Zone added.');
});
app.post('/g/:id/zones/:zid/del', who, mine, plusOnly, (q, s) => { const G = gd(q.g.id); G.zones = G.zones.filter(z => z.id !== q.params.zid); save(); go(s, q.g.id, 'zones', 'ok', 'Zone deleted.'); });

// in-game reminders (Lunaly+)
const RN = new Map();
app.get('/g/:id/reminders', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), id = q.g.id, b = (r, a, l) => `<form method="post" action="/g/${id}/rem/${r.id}/${a}" style="display:inline"><button class="btn">${l}</button></form>`;
  s.send(sub(q, 'In-game Reminders', `${flash(q)}<form class="glass card" method="post" action="/g/${id}/reminders"><h3>New reminder</h3>
<select name="kind"><option value="m">Server message (:m)</option><option value="h">Hint (:h)</option></select>
<input name="text" placeholder="Reminder text" required maxlength="200"><input name="mins" type="number" min="1" max="720" placeholder="Repeat every (minutes)" required>
<button class="btn p">Add reminder</button></form><br>
<div class="glass card" style="overflow-x:auto"><table><tr><th>Text</th><th>Type</th><th>Every</th><th>Status</th><th></th></tr>${G.reminders.map(r => `<tr><td>${esc(r.text)}</td><td>${r.kind}</td><td>${r.mins} min</td><td>${r.on ? '<span class="tag">On</span>' : '<span class="mut">Off</span>'}</td><td>${b(r, 'toggle', r.on ? 'Pause' : 'Resume')} ${b(r, 'send', 'Send now')} ${b(r, 'del', 'Delete')}</td></tr>`).join('') || '<tr><td colspan=5 class="mut">No reminders yet.</td></tr>'}</table></div>`));
});
app.post('/g/:id/reminders', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), b = q.body, t = String(b.text || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
  if (!t || G.reminders.length >= 20) return go(s, q.g.id, 'reminders', 'err', 'Enter text (max 20 reminders).');
  G.reminders.push({ id: rid(), kind: b.kind === 'h' ? ':h' : ':m', text: t, mins: Math.min(720, Math.max(1, +b.mins || 10)), on: true });
  act(G, q.u.user.username, 'Added reminder'); save(); go(s, q.g.id, 'reminders', 'ok', 'Reminder added.');
});
app.post('/g/:id/rem/:rid/:a', who, mine, plusOnly, async (q, s) => {
  const id = q.params.id, G = gd(id), r = G.reminders.find(x => x.id === q.params.rid);
  if (!r) return go(s, id, 'reminders', 'err', 'Not found.');
  if (q.params.a === 'send') { try { await erlc(id, '/command', { command: r.kind + ' ' + r.text }); return go(s, id, 'reminders', 'ok', 'Sent.'); } catch (e) { return go(s, id, 'reminders', 'err', e.message); } }
  if (q.params.a === 'toggle') { r.on = !r.on; RN.delete(id + r.id); }
  if (q.params.a === 'del') G.reminders = G.reminders.filter(x => x !== r);
  save(); go(s, id, 'reminders', 'ok', 'Done.');
});

/* ------------- Departments, applications, public server pages ------------- */
const DCOL = c => /^#[0-9a-f]{6}$/i.test(c) ? c : '#7cc4ff';
const slugify = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'server';
const depLimit = G => G.plus ? 25 : 3;
const dfields = d => `<input name="name" placeholder="Department name (e.g. Police Department)" required maxlength="40" value="${esc(d.name)}">
<div class="row" style="margin:0"><input name="short" placeholder="Short tag (PD)" maxlength="6" value="${esc(d.short)}" style="flex:1"><input name="color" type="color" value="${DCOL(d.color)}" style="flex:0 0 90px"></div>
<textarea name="desc" rows="2" maxlength="300" placeholder="What does this department do?">${esc(d.desc)}</textarea>
<input name="role" placeholder="Discord role ID given on acceptance (optional)" maxlength="25" value="${esc(d.role)}">
<textarea name="qs" rows="3" maxlength="600" placeholder="Application questions, one per line (max 5)">${esc((d.questions || []).join('\n'))}</textarea>
<label class="mut"><input type="checkbox" name="open" style="width:auto"${d.open ? ' checked' : ''}> Applications open (Lunaly+)</label>`;
const readDept = b => ({
  name: String(b.name || '').trim().slice(0, 40), short: String(b.short || '').trim().slice(0, 6).toUpperCase(), color: DCOL(b.color),
  desc: String(b.desc || '').trim().slice(0, 300), role: String(b.role || '').replace(/\D/g, '').slice(0, 25),
  questions: String(b.qs || '').split('\n').map(x => x.trim().slice(0, 150)).filter(Boolean).slice(0, 5), open: b.open === 'on',
});
// give or take a Discord role (needs Manage Roles, and the Lunaly role must sit above the department role)
const roleSet = async (gid, uid, role, add) => {
  if (!role) return;
  const c = clients.base; if (!c) throw Error('The bot is offline.');
  try { await c.rest[add ? 'put' : 'delete'](Routes.guildMemberRole(gid, uid, role), { reason: 'Lunaly departments' }); }
  catch (e) {
    if (e.code === 50013) throw Error('Lunaly cannot manage that role. Give it Manage Roles and move the Lunaly role above the department role.');
    if (e.code === 10011 || e.code === 10007) throw Error('Role or member not found. Check the role ID and that the person is in your server.');
    throw Error('Discord refused the role change.');
  }
};
const deptCard = (id, d) => `<div class="glass card dept" style="--c:${DCOL(d.color)}"><div class="row" style="margin:0 0 8px"><span class="tag" style="background:${DCOL(d.color)}">${esc(d.short || 'DEPT')}</span><span class="mut">${d.members.length} member${d.members.length === 1 ? '' : 's'}</span></div>
<form method="post" action="/g/${id}/depts/${d.id}">${dfields(d)}<button class="btn p">Save</button></form>
<details style="padding:14px 0 0"><summary>Roster</summary>
<form method="post" action="/g/${id}/depts/${d.id}/add" class="row"><input name="uid" placeholder="Add member by Discord user ID" style="flex:1;margin:0"><button class="btn">Add</button></form>
<table>${d.members.map(m => `<tr><td>${esc(m.name)}</td><td class="mut">${when(m.t)}</td><td><form method="post" action="/g/${id}/depts/${d.id}/rm"><input type="hidden" name="uid" value="${esc(m.uid)}"><button class="btn">Remove</button></form></td></tr>`).join('') || '<tr><td class="mut">Nobody yet.</td></tr>'}</table></details>
<form method="post" action="/g/${id}/depts/${d.id}/del"><button class="btn" style="margin-top:12px">Delete department</button></form></div>`;
app.get('/g/:id/departments', who, mine, (q, s) => {
  const G = gd(q.g.id), id = q.g.id;
  s.send(sub(q, 'Departments', `${flash(q)}${G.plus ? '' : '<div class="glass card" style="margin-bottom:16px"><p class="mut" style="margin:0">Free servers get up to 3 departments with manual rosters. Lunaly+ unlocks applications, automatic roles, a public page and up to 25 departments.</p></div>'}
${G.depts.length < depLimit(G) ? `<form class="glass card" method="post" action="/g/${id}/depts"><h3>New department</h3>${dfields({ color: '#7cc4ff', open: true, questions: [] })}<button class="btn p">Create department</button></form><br>` : `<div class="glass card"><p class="mut" style="margin:0">Department limit reached (${depLimit(G)}).</p></div><br>`}
<div class="grid">${G.depts.map(d => deptCard(id, d)).join('')}</div>`));
});
app.post('/g/:id/depts', who, mine, (q, s) => {
  const G = gd(q.g.id), d = readDept(q.body);
  if (!d.name || G.depts.length >= depLimit(G)) return go(s, q.g.id, 'departments', 'err', `Enter a name. Limit: ${depLimit(G)} departments.`);
  G.depts.push({ id: rid(), ...d, members: [] });
  act(G, q.u.user.username, 'Created department ' + d.name); save(); go(s, q.g.id, 'departments', 'ok', 'Department created.');
});
const deptOf = q => gd(q.g.id).depts.find(x => x.id === q.params.did);
app.post('/g/:id/depts/:did', who, mine, (q, s) => {
  const d = deptOf(q), n = readDept(q.body);
  if (d && n.name) { Object.assign(d, n); act(gd(q.g.id), q.u.user.username, 'Edited department ' + n.name); save(); }
  go(s, q.g.id, 'departments', 'ok', d ? 'Saved.' : 'Department not found.');
});
app.post('/g/:id/depts/:did/del', who, mine, (q, s) => {
  const G = gd(q.g.id), d = deptOf(q);
  if (d) { G.depts = G.depts.filter(x => x !== d); G.apps = G.apps.filter(a => a.dept !== d.id); act(G, q.u.user.username, 'Deleted department ' + d.name); save(); }
  go(s, q.g.id, 'departments', 'ok', 'Department deleted.');
});
app.post('/g/:id/depts/:did/add', who, mine, async (q, s) => {
  const G = gd(q.g.id), d = deptOf(q), uid = String(q.body.uid || '').replace(/\D/g, '');
  if (!d || !uid) return go(s, q.g.id, 'departments', 'err', 'Enter a Discord user ID.');
  if (d.members.some(m => m.uid === uid)) return go(s, q.g.id, 'departments', 'err', 'Already in this department.');
  let name = uid; try { const u = await clients.base.users.fetch(uid); name = u.globalName || u.username; } catch { return go(s, q.g.id, 'departments', 'err', 'That Discord user ID was not found.'); }
  d.members.push({ uid, name, t: Date.now() });
  let warn = ''; try { await roleSet(q.g.id, uid, d.role, true); } catch (e) { warn = ' But ' + e.message; }
  act(G, q.u.user.username, `Added ${name} to ${d.name}`); save();
  go(s, q.g.id, 'departments', warn ? 'err' : 'ok', `${name} added to ${d.name}.${warn}`);
});
app.post('/g/:id/depts/:did/rm', who, mine, async (q, s) => {
  const G = gd(q.g.id), d = deptOf(q), uid = String(q.body.uid || '');
  if (!d) return go(s, q.g.id, 'departments', 'err', 'Department not found.');
  const m = d.members.find(x => x.uid === uid); d.members = d.members.filter(x => x !== m);
  let warn = ''; try { await roleSet(q.g.id, uid, d.role, false); } catch (e) { warn = ' But ' + e.message; }
  if (m) act(G, q.u.user.username, `Removed ${m.name} from ${d.name}`); save();
  go(s, q.g.id, 'departments', warn ? 'err' : 'ok', `Member removed.${warn}`);
});

// applications inbox (Lunaly+)
app.get('/g/:id/applications', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), id = q.g.id;
  const card = a => {
    const d = G.depts.find(x => x.id === a.dept) || { name: 'Deleted department', color: '#999' };
    return `<div class="glass card dept" style="--c:${DCOL(d.color)}"><div class="row" style="margin:0"><b>${esc(a.name)}</b><span class="tag" style="background:${DCOL(d.color)}">${esc(d.name)}</span><span class="mut">${when(a.t)}</span></div>
${a.answers.map(x => `<p style="margin:10px 0 0"><span class="mut">${esc(x.q)}</span><br>${esc(x.a)}</p>`).join('')}
${a.status === 'pending' ? `<div class="row"><form method="post" action="/g/${id}/apps/${a.id}/accept"><button class="btn p">Accept</button></form><form method="post" action="/g/${id}/apps/${a.id}/deny"><button class="btn">Deny</button></form></div>` : `<p class="mut" style="margin:10px 0 0">${a.status === 'accepted' ? 'Accepted' : 'Denied'} by ${esc(a.by)}</p>`}</div>`;
  };
  const pend = G.apps.filter(a => a.status === 'pending'), done = G.apps.filter(a => a.status !== 'pending').slice(0, 30);
  s.send(sub(q, 'Applications', `${flash(q)}<h3>Pending (${pend.length})</h3><div class="grid">${pend.map(card).join('') || '<div class="glass card"><p class="mut" style="margin:0">No pending applications.</p></div>'}</div>
${done.length ? `<h3 style="margin-top:30px">Recent decisions</h3><div class="grid">${done.map(card).join('')}</div>` : ''}${G.pub && G.slug ? '' : `<p class="mut" style="margin-top:24px">Players apply on your public page. <a href="/g/${id}/public" style="text-decoration:underline">Turn it on</a>.</p>`}`));
});
app.post('/g/:id/apps/:aid/:a', who, mine, plusOnly, async (q, s) => {
  const G = gd(q.g.id), a = G.apps.find(x => x.id === q.params.aid), d = a && G.depts.find(x => x.id === a.dept);
  if (!a || a.status !== 'pending') return go(s, q.g.id, 'applications', 'err', 'Application not found.');
  const dm = (t, m) => clients.base?.users.fetch(a.uid).then(u => u.send(ui(t, m))).catch(() => {});
  a.by = q.u.user.username;
  if (q.params.a === 'deny') {
    a.status = 'denied'; act(G, a.by, `Denied ${a.name} for ${d ? d.name : 'a department'}`); save();
    dm('Application update', `Your application to **${d ? d.name : 'a department'}** in **${G.name}** was not accepted this time.`);
    return go(s, q.g.id, 'applications', 'ok', 'Application denied.');
  }
  a.status = 'accepted'; let warn = '';
  if (d) {
    if (!d.members.some(m => m.uid === a.uid)) d.members.push({ uid: a.uid, name: a.name, t: Date.now() });
    try { await roleSet(q.g.id, a.uid, d.role, true); } catch (e) { warn = e.message; }
  }
  act(G, a.by, `Accepted ${a.name} into ${d ? d.name : 'a department'}`); save();
  dm('Application accepted', `Welcome to **${d ? d.name : 'the department'}** in **${G.name}**!`);
  go(s, q.g.id, 'applications', warn ? 'err' : 'ok', warn ? 'Accepted, but ' + warn : 'Accepted' + (d && d.role ? ' and role assigned.' : '.'));
});

// public page settings (Lunaly+)
app.get('/g/:id/public', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), id = q.g.id;
  s.send(sub(q, 'Public Page', `${flash(q)}<form class="glass card" method="post" action="/g/${id}/public"><h3>Your page on the Lunaly directory</h3>
<label class="mut"><input type="checkbox" name="pub" style="width:auto"${G.pub ? ' checked' : ''}> List my server publicly</label>
<span class="lbl">Page address</span><input name="slug" maxlength="30" placeholder="my-server" value="${esc(G.slug || slugify(q.g.name))}">
<span class="lbl">About</span><textarea name="about" rows="4" maxlength="500" placeholder="Tell people what your server is about">${esc(G.about)}</textarea>
<span class="lbl">Discord invite link</span><input name="invite" maxlength="80" placeholder="https://discord.gg/..." value="${esc(G.invite)}">
<label class="mut"><input type="checkbox" name="showCode" style="width:auto"${G.showCode ? ' checked' : ''}> Show the ER:LC join code publicly</label>
<button class="btn p">Save</button></form>
${G.pub && G.slug ? `<br><div class="glass card"><p style="margin:0">Your page: <a href="/s/${esc(G.slug)}" style="text-decoration:underline">${esc(BASE)}/s/${esc(G.slug)}</a></p></div>` : ''}`));
});
app.post('/g/:id/public', who, mine, plusOnly, (q, s) => {
  const G = gd(q.g.id), b = q.body, slug = slugify(b.slug || q.g.name), inv = String(b.invite || '').trim();
  if (Object.entries(D.guilds).some(([k, v]) => k !== q.g.id && v.slug === slug)) return go(s, q.g.id, 'public', 'err', 'That page address is taken. Pick another.');
  if (inv && !/^https:\/\/(discord\.gg|discord\.com\/invite)\/[\w-]+$/.test(inv)) return go(s, q.g.id, 'public', 'err', 'Use a Discord invite link like https://discord.gg/yourcode');
  Object.assign(G, { slug, pub: b.pub === 'on', about: String(b.about || '').trim().slice(0, 500), invite: inv, showCode: b.showCode === 'on' });
  act(G, q.u.user.username, G.pub ? 'Published the public page' : 'Saved the public page'); save(); pubTick();
  go(s, q.g.id, 'public', 'ok', 'Saved.');
});

// public pages (no login needed to look)
const PUB = new Map(); // live player counts for public servers, refreshed in the background
const pubGuild = slug => Object.entries(D.guilds).find(([, v]) => v.plus && v.pub && v.slug === slug);
const sIcon = G => G.icon ? `<img class="sicon" src="${esc(G.icon)}" alt="">` : `<div class="sicon">${esc((G.name || '?')[0].toUpperCase())}</div>`;
app.get('/servers', (q, s) => {
  const u = S.get(cookie(q).sid), L = Object.entries(D.guilds).filter(([, g]) => g.plus && g.pub && g.slug);
  s.send(page(`<div class="hero" style="padding:40px 20px 10px"><h1>Servers</h1><p class="mut" style="font-size:20px">ER:LC communities running on ${esc(NAME)}.</p></div>
<div class="grid">${L.map(([id, g]) => { const st = PUB.get(id); return `<a class="glass card rv hov" href="/s/${esc(g.slug)}" style="display:block"><div class="sh" style="gap:14px">${sIcon(g)}<div><h3 style="margin:0">${esc(g.name)}</h3><span class="mut">${st ? st.cur + '/' + st.max + ' in game' : 'Status unavailable'}</span></div></div>
<p class="mut">${esc((g.about || 'An ER:LC community on Lunaly.').slice(0, 110))}</p><div class="row" style="margin:0"><span class="pill">${g.depts.length} department${g.depts.length === 1 ? '' : 's'}</span>${g.depts.some(d => d.open) ? '<span class="pill live">Hiring</span>' : ''}</div></a>`; }).join('') || '<div class="glass card"><p class="mut" style="margin:0">No public servers yet. Get Lunaly+ and publish yours first.</p></div>'}</div>`, u));
});
app.get('/s/:slug', (q, s) => {
  const u = S.get(cookie(q).sid), f = pubGuild(q.params.slug);
  if (!f) return s.status(404).send(page('<div class="hero"><h1>Not found</h1><p class="mut">This server page does not exist.</p><a class="btn p" href="/servers">Browse servers</a></div>', u));
  const [id, G] = f, st = PUB.get(id), on = Object.values(G.shifts).filter(v => v.on).length;
  s.send(page(`${flash(q)}<div class="glass card"><div class="sh">${sIcon(G)}<div><h1>${esc(G.name)}</h1><div class="row" style="margin:6px 0 0"><span class="tag">PLUS</span>${st ? `<span class="pill live">${st.cur}/${st.max} in game</span>` : '<span class="pill">Status unavailable</span>'}<span class="pill">${on} staff on shift</span>${G.showCode && st && st.code ? `<span class="pill">Code ${esc(st.code)}</span>` : ''}</div></div>
${G.invite ? `<div class="row" style="margin:0 0 0 auto"><a class="btn p" href="${esc(G.invite)}">Join Discord</a></div>` : ''}</div>${G.about ? `<p class="mut" style="margin:18px 0 0">${esc(G.about)}</p>` : ''}</div>
<h2 class="sec rv" style="margin-top:50px">Departments</h2>
<div class="grid">${G.depts.map(d => `<div class="glass card rv hov dept" style="--c:${DCOL(d.color)}"><span class="tag" style="background:${DCOL(d.color)}">${esc(d.short || 'DEPT')}</span><h3>${esc(d.name)}</h3><p class="mut">${esc(d.desc)}</p><div class="row"><span class="pill">${d.members.length} member${d.members.length === 1 ? '' : 's'}</span>${d.open ? `<a class="btn p" href="/s/${esc(G.slug)}/apply/${d.id}">Apply</a>` : '<span class="pill">Applications closed</span>'}</div></div>`).join('') || '<div class="glass card"><p class="mut" style="margin:0">No departments yet.</p></div>'}</div>`, u));
});
app.get('/s/:slug/apply/:did', who, (q, s) => {
  const f = pubGuild(q.params.slug), d = f && f[1].depts.find(x => x.id === q.params.did);
  if (!d || !d.open) return s.redirect('/servers');
  const G = f[1];
  s.send(page(`<div class="row" style="margin:0 0 10px"><a class="btn" href="/s/${esc(G.slug)}">Back</a></div><h1>Apply: ${esc(d.name)}</h1>${flash(q)}
<form class="glass card dept" style="--c:${DCOL(d.color)}" method="post"><p class="mut">Applying as <b>${esc(q.u.user.global_name || q.u.user.username)}</b> to ${esc(G.name)}. You must be in their Discord server.</p>
${d.questions.map((x, i) => `<span class="lbl">${esc(x)}</span><textarea name="a${i}" rows="3" maxlength="800" required></textarea>`).join('') || '<p class="mut">No questions. Just send it in.</p>'}
<button class="btn p">Submit application</button></form>`, q.u));
});
app.post('/s/:slug/apply/:did', who, async (q, s) => {
  const f = pubGuild(q.params.slug), d = f && f[1].depts.find(x => x.id === q.params.did);
  if (!d || !d.open) return s.redirect('/servers');
  const [id, G] = f, uid = q.u.user.id, back = m => s.redirect(`/s/${G.slug}/apply/${d.id}?err=${encodeURIComponent(m)}`);
  if (G.apps.some(a => a.uid === uid && a.dept === d.id && a.status === 'pending')) return back('You already have a pending application for this department.');
  if (d.members.some(m => m.uid === uid)) return back('You are already in this department.');
  try { await clients.base.rest.get(Routes.guildMember(id, uid)); } catch { return back('Join the Discord server first' + (G.invite ? ': ' + G.invite : '.')); }
  const a = { id: rid(), dept: d.id, uid, name: q.u.user.global_name || q.u.user.username, t: Date.now(), status: 'pending', answers: d.questions.map((x, i) => ({ q: x, a: String(q.body['a' + i] || '').trim().slice(0, 800) })) };
  G.apps.unshift(a); G.apps = G.apps.slice(0, 300); save();
  if (G.alertCh) clients.base?.channels.fetch(G.alertCh).then(c => c?.send(ui('New application', `**${a.name}** applied to **${d.name}**.`, [link('Review', `${BASE}/g/${id}/applications`)]))).catch(() => {});
  s.redirect(`/s/${G.slug}?ok=${encodeURIComponent('Application sent to ' + d.name + '. You will get a DM when staff decide.')}`);
});
const pubTick = async () => {
  for (const [id, G] of Object.entries(D.guilds)) {
    if (!(G.plus && G.pub && G.slug && G.key)) continue;
    try { const L = await live(id); PUB.set(id, { cur: L.cur, max: L.max, code: L.code }); } catch { PUB.delete(id); }
  }
};
setInterval(pubTick, 45000); setTimeout(pubTick, 5000);

// background workers: reminders every 15s, safe zone alerts every 20s
setInterval(() => {
  const t = Date.now();
  for (const [id, G] of Object.entries(D.guilds)) {
    if (!G.plus || !G.key) continue;
    for (const r of G.reminders || []) {
      if (!r.on) continue;
      const k = id + r.id; if (!RN.has(k)) RN.set(k, t + r.mins * 60000);
      if (t < RN.get(k)) continue;
      RN.set(k, t + r.mins * 60000);
      erlc(id, '/command', { command: r.kind + ' ' + r.text }).catch(() => {});
    }
  }
}, 15000);
const seen = new Map();
setInterval(async () => {
  for (const [id, G] of Object.entries(D.guilds)) {
    const zs = (G.zones || []).filter(z => z.alert !== 'never');
    if (!G.plus || !G.key || !G.alertCh || !zs.length) continue;
    try {
      const L = await live(id), now = new Set(), prev = seen.get(id);
      for (const z of zs) for (const p of L.players) {
        if (!inZ(p, z) || (z.alert === 'civ' && p.team !== 'Civilian')) continue;
        const k = z.id + ':' + p.name; now.add(k);
        if (prev && !prev.has(k)) {
          const ch = await clients.base?.channels.fetch(G.alertCh).catch(() => null);
          ch?.send(ui('Safe zone alert', `**${p.name}** (${p.team}) entered **${z.name}**\nPostal ${p.postal || '?'} - ${p.street || 'Unknown street'}`)).catch(() => {});
        }
      }
      seen.set(id, now);
    } catch {}
  }
}, 20000);

/* ------------- Wrapped (countdown, release command, story with music, payments) ------------- */
const WY = new Date().getFullYear();
const WP = +E.WRAPPED_CENTS || 299, WLABEL = '$' + (WP / 100).toFixed(2), WMUSIC = E.WRAPPED_MUSIC_URL || '';
const wOk = G => G.plus || G.wrapped;
// state: soon (not started) | counting | ready (countdown done, waiting for /wrapped Release) | live
const WS = () => {
  const w = D.wrapped, n = Date.now();
  if (w.released) return { s: 'live', ms: 0 };
  if (!w.at) return { s: 'soon', ms: 0 };
  return n >= w.at ? { s: 'ready', ms: 0 } : { s: 'counting', ms: w.at - n };
};
// owner command on the Theme bot: /wrapped Countdown | Release | Reset
const wrappedCmd = i => {
  const a = i.options.getString('action'), w = D.wrapped;
  if (a === 'countdown') { D.wrapped = { at: Date.now() + 30 * 60000, released: 0 }; save(); return i.reply(ui('Countdown started', '**30 minutes** until release.\nWhen it hits zero, run `/wrapped Release`.', [link('Open countdown', BASE + '/wrapped')])); }
  if (a === 'release') { D.wrapped = { at: w.at || Date.now(), released: Date.now() }; save(); return i.reply(ui('Wrapped is live', `Lunaly Wrapped ${WY} is out. Everyone can watch it now.`, [link('Watch Wrapped', BASE + '/wrapped')])); }
  D.wrapped = { at: 0, released: 0 }; save();
  return i.reply(eph(ui('Wrapped reset', 'Back to "coming soon".')));
};

const WRAP_CSS = `
.cdt{font-size:clamp(64px,15vw,160px);font-weight:800;line-height:1;font-variant-numeric:tabular-nums;margin:18px 0}
#wv{position:fixed;inset:0;z-index:100;color:#fff;overflow:hidden;cursor:pointer;user-select:none;-webkit-user-select:none}
#wc{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.wbars{position:absolute;top:14px;left:14px;right:14px;display:flex;gap:5px;z-index:3}
.wbars span{flex:1;height:4px;border-radius:4px;background:rgba(255,255,255,.25);overflow:hidden}
.wbars b{display:block;height:100%;width:0;background:#fff}
.wbars .d b{width:100%}.wbars .a b{animation:wfill linear forwards}
@keyframes wfill{to{width:100%}}
.wtop{position:absolute;top:30px;right:14px;display:flex;gap:8px;z-index:3}
.wb{padding:7px 14px;border-radius:99px;border:1px solid rgba(255,255,255,.25);background:rgba(0,0,0,.3);color:#fff;font-family:inherit;font-weight:600;font-size:13px;cursor:pointer;backdrop-filter:blur(8px)}
.wst{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:80px 24px 40px;z-index:2}
.ws{max-width:900px;width:100%}
.ws>*{opacity:0;animation:wup .85s cubic-bezier(.2,.8,.2,1) forwards}
.ws>*:nth-child(2){animation-delay:.25s}.ws>*:nth-child(3){animation-delay:.7s}.ws>*:nth-child(4){animation-delay:1.1s}.ws>*:nth-child(5){animation-delay:1.4s}
@keyframes wup{from{opacity:0;transform:translateY(42px) scale(.96)}to{opacity:1;transform:none}}
.wk{font-size:clamp(18px,3.2vw,30px);font-weight:600;color:rgba(255,255,255,.88);margin:0 0 10px}
.wsub{font-size:clamp(16px,2.6vw,26px);color:rgba(255,255,255,.8);margin:14px 0 0}
.wh{font-size:clamp(46px,11vw,128px);line-height:1;margin:0;font-weight:800}
.wn{font-size:clamp(80px,24vw,230px);line-height:1;font-weight:800;font-variant-numeric:tabular-nums}
.wn small{font-size:.22em;font-weight:700;margin-left:.2em;color:#fff}
.wg{display:inline-block;background:linear-gradient(90deg,#fff,var(--a),var(--b),#fff);background-size:200% auto;-webkit-background-clip:text;background-clip:text;color:transparent;animation:sh 5s linear infinite}
.wl{list-style:none;padding:0;margin:20px auto 0;max-width:640px;text-align:left}
.wl li{display:flex;align-items:center;gap:16px;padding:14px 22px;margin:10px 0;border-radius:20px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.18);backdrop-filter:blur(10px);font-size:clamp(18px,3vw,28px);opacity:0;animation:wup .7s cubic-bezier(.2,.8,.2,1) forwards}
.wl span{font-weight:800;color:var(--b);width:1.4em}.wl b{flex:1}.wl em{font-style:normal;opacity:.8}
@media(prefers-reduced-motion:reduce){.ws>*,.wl li{opacity:1!important}}
`;

// countdown box (shared by /wrapped and the server Wrapped page)
const CD_JS = `(function(){var el=document.getElementById('cd');if(!el)return;
var t=el.querySelector('.cdt'),l=el.querySelector('.cdl'),dl=0,st='soon';
function setS(s,ms){st=s;dl=Date.now()+ms}
function p2(n){return (n<10?'0':'')+n}
function r(){
  if(st==='soon'){t.textContent='--:--';l.textContent='Wrapped is coming soon';return}
  var ms=st==='counting'?Math.max(0,dl-Date.now()):0,s=Math.ceil(ms/1000);
  t.textContent=p2(Math.floor(s/60))+':'+p2(s%60);
  if(ms>0){var m=Math.ceil(ms/60000);l.textContent=(ms<=60000?'Less than a minute':m+(m===1?' minute':' minutes'))+' until release'}
  else l.textContent='Countdown finished. Release incoming...';
}
function poll(){fetch('/api/wrapped').then(function(x){return x.json()}).then(function(d){if(d.s==='live'){location.reload();return}setS(d.s,d.ms||0)}).catch(function(){})}
setS(el.dataset.s,+el.dataset.ms);r();setInterval(r,250);setInterval(poll,3000);
})();`;
const cdHtml = () => { const w = WS(); return `<div class="glass card hero" id="cd" data-s="${w.s}" data-ms="${w.ms}"><span class="tag">WRAPPED ${WY}</span><div class="cdt">--:--</div><p class="cdl mut" style="font-size:20px;margin:0"></p></div><script>${CD_JS}</script>`; };

// the story player: full screen slides, count-up numbers, confetti, and a generated music track (or WRAPPED_MUSIC_URL)
const WRAP_JS = `(function(){
var T=window.WT;
function esc(t){return String(t==null?'':t).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function Music(url){
  var api={beat:null},ctx,master,timer,step=0,nx=0,aud=null,noise,spb=60/112/4,chords=[[57,60,64],[53,57,60],[48,52,55],[55,59,62]];
  function fr(m){return 440*Math.pow(2,(m-69)/12)}
  function tone(t,m,d,ty,v){var o=ctx.createOscillator(),g=ctx.createGain();o.type=ty;o.frequency.value=fr(m);g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(v,t+0.02);g.gain.exponentialRampToValueAtTime(0.0001,t+d);o.connect(g);g.connect(master);o.start(t);o.stop(t+d+0.05)}
  function kick(t){var o=ctx.createOscillator(),g=ctx.createGain();o.frequency.setValueAtTime(150,t);o.frequency.exponentialRampToValueAtTime(40,t+0.15);g.gain.setValueAtTime(0.8,t);g.gain.exponentialRampToValueAtTime(0.0001,t+0.28);o.connect(g);g.connect(master);o.start(t);o.stop(t+0.3)}
  function hat(t){var s=ctx.createBufferSource(),f=ctx.createBiquadFilter(),g=ctx.createGain();s.buffer=noise;f.type='highpass';f.frequency.value=7000;g.gain.setValueAtTime(0.12,t);g.gain.exponentialRampToValueAtTime(0.0001,t+0.05);s.connect(f);f.connect(g);g.connect(master);s.start(t);s.stop(t+0.06)}
  function sched(i,t){
    var bar=Math.floor(i/16),p=i%16,c=chords[bar%4];
    if(p===0)c.forEach(function(m){tone(t,m,spb*16,'sine',0.05)});
    if(bar>=1&&p%4===0){kick(t);if(api.beat)setTimeout(function(){api.beat&&api.beat()},Math.max(0,(t-ctx.currentTime)*1000))}
    if(bar>=1&&p%4===2)hat(t);
    if(p%2===0)tone(t,c[(p/2)%3]+12,spb*1.8,'triangle',0.07);
    if(bar>=2&&p%4===1)tone(t,c[(p+1)%3]+24,spb*1.2,'sine',0.04);
    if(p===0||p===6||p===8||p===14)tone(t,c[0]-12,spb*2,'sine',0.22);
  }
  api.start=function(){
    if(url){aud=new Audio(url);aud.loop=true;aud.volume=0.8;aud.play().catch(function(){});return}
    var AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    ctx=new AC();master=ctx.createGain();master.gain.setValueAtTime(0.0001,ctx.currentTime);master.gain.exponentialRampToValueAtTime(0.5,ctx.currentTime+1.5);
    var cp=ctx.createDynamicsCompressor();master.connect(cp);cp.connect(ctx.destination);
    noise=ctx.createBuffer(1,Math.floor(ctx.sampleRate*0.5),ctx.sampleRate);var d=noise.getChannelData(0);for(var i=0;i<d.length;i++)d[i]=Math.random()*2-1;
    step=0;nx=ctx.currentTime+0.1;
    timer=setInterval(function(){while(nx<ctx.currentTime+0.25){sched(step,nx);nx+=spb;step++}},50);
  };
  api.mute=function(m){if(aud)aud.muted=m;if(master)master.gain.setTargetAtTime(m?0.0001:0.5,ctx.currentTime,0.05)};
  api.stop=function(){
    clearInterval(timer);if(aud){aud.pause();aud=null}
    if(ctx){var c=ctx,g=master;g.gain.setTargetAtTime(0.0001,c.currentTime,0.12);setTimeout(function(){c.close()},900);ctx=null}
  };
  return api;
}
function play(slides,m){
  if(document.getElementById('wv')){m.stop();return}
  var DUR=5600,cur=-1,tm,alive=true,pulse=0,muted=false,P=[],A=[],W,H;
  var ov=document.createElement('div');ov.id='wv';
  ov.innerHTML='<canvas id="wc"></canvas><div class="wbars">'+slides.map(function(){return '<span><b></b></span>'}).join('')+'</div><div class="wtop"><button class="wb" id="wm">Sound on</button><button class="wb" id="wx">Close</button></div><div class="wst"></div>';
  document.body.appendChild(ov);document.body.style.overflow='hidden';
  var st=ov.querySelector('.wst'),bars=[].slice.call(ov.querySelectorAll('.wbars span')),cv=ov.querySelector('#wc'),g=cv.getContext('2d');
  function rs(){W=cv.width=innerWidth;H=cv.height=innerHeight}rs();addEventListener('resize',rs);
  for(var k=0;k<50;k++)A.push({x:Math.random()*W,y:Math.random()*H,r:1+Math.random()*3,v:.2+Math.random()*.6});
  function burst(n){var cs=[T.a,T.b,'#ffffff'];for(var k=0;k<n;k++){var a=Math.random()*6.283,s=4+Math.random()*10;P.push({x:W/2,y:H*.42,vx:Math.cos(a)*s,vy:Math.sin(a)*s-5,r:2+Math.random()*4,c:cs[k%3],l:1})}}
  function loop(){
    if(!alive)return;g.clearRect(0,0,W,H);g.globalAlpha=.35;g.fillStyle='#fff';
    A.forEach(function(p){p.y-=p.v;if(p.y<-5){p.y=H+5;p.x=Math.random()*W}g.beginPath();g.arc(p.x,p.y,p.r*(1+pulse*.6),0,7);g.fill()});
    P=P.filter(function(p){return p.l>0});
    P.forEach(function(p){p.x+=p.vx;p.y+=p.vy;p.vy+=.25;p.vx*=.99;p.l-=.011;g.globalAlpha=Math.max(0,p.l);g.fillStyle=p.c;g.beginPath();g.arc(p.x,p.y,p.r,0,7);g.fill()});
    g.globalAlpha=1;pulse*=.9;requestAnimationFrame(loop);
  }
  function cnt(el,v){var t0=performance.now()+350,dec=v%1?1:0;(function f(now){var p=Math.min(1,Math.max(0,(now-t0)/1400)),e=1-Math.pow(1-p,3);el.textContent=(v*e).toLocaleString(undefined,{minimumFractionDigits:dec,maximumFractionDigits:dec});if(p<1&&alive)requestAnimationFrame(f)})(performance.now())}
  function show(i){
    clearTimeout(tm);cur=i;var s=slides[i],x=[20,80,50,12,88][i%5],y=[0,100,25,90,10][i%5],h;
    ov.style.background='radial-gradient(900px 650px at '+x+'% '+y+'%,'+T.a+'77,transparent 60%),radial-gradient(900px 700px at '+(100-x)+'% '+(100-y)+'%,'+T.b+'55,transparent 60%),'+T.bg1;
    bars.forEach(function(b,k){b.className=k<i?'d':k===i?'a':'';b.firstChild.style.animationDuration=DUR+'ms'});
    if(s.t==='stat')h='<p class="wk">'+esc(s.top)+'</p><div class="wn"><span class="wg" id="wcv">0</span>'+(s.suffix?'<small>'+esc(s.suffix)+'</small>':'')+'</div><p class="wsub">'+esc(s.sub)+'</p>';
    else if(s.t==='list')h='<p class="wk">'+esc(s.top)+'</p><ol class="wl">'+s.items.map(function(it,k){return '<li style="animation-delay:'+(.5+k*.2)+'s"><span>'+(k+1)+'</span><b>'+esc(it[0])+'</b><em>'+esc(it[1])+'</em></li>'}).join('')+'</ol>';
    else if(s.t==='outro')h='<p class="wk">'+esc(s.top||'')+'</p><h1 class="wh"><span class="wg">'+esc(s.title)+'</span></h1><p class="wsub">'+esc(s.sub||'')+'</p><div class="row" style="justify-content:center"><button class="btn p" id="wrp">Replay</button><button class="btn" id="wcl">Close</button></div>';
    else h='<p class="wk">'+esc(s.top||'')+'</p><h1 class="wh"><span class="wg">'+esc(s.title)+'</span></h1><p class="wsub">'+esc(s.sub||'')+'</p>';
    st.innerHTML='<div class="ws">'+h+'</div>';
    if(s.t==='stat')cnt(st.querySelector('#wcv'),+s.n||0);
    burst(i===0||s.t==='outro'?140:70);
    var rp=st.querySelector('#wrp');if(rp){rp.onclick=function(){show(0)};st.querySelector('#wcl').onclick=close}
    if(s.t!=='outro'&&i<slides.length-1)tm=setTimeout(function(){show(cur+1)},DUR);
  }
  function go(i){if(i<0)i=0;if(i>=slides.length)return;show(i)}
  function kd(e){if(e.key==='Escape')close();else if(e.key==='ArrowRight'||e.key===' ')go(cur+1);else if(e.key==='ArrowLeft')go(cur-1)}
  function close(){if(!alive)return;alive=false;clearTimeout(tm);m.stop();ov.remove();document.body.style.overflow='';document.removeEventListener('keydown',kd);removeEventListener('resize',rs)}
  m.beat=function(){if(!alive)return;pulse=1;st.animate([{transform:'scale(1.025)'},{transform:'scale(1)'}],{duration:260})};
  ov.onclick=function(e){if(e.target.closest('button'))return;if(e.clientX<innerWidth*.3)go(cur-1);else go(cur+1)};
  ov.querySelector('#wx').onclick=close;
  ov.querySelector('#wm').onclick=function(){muted=!muted;m.mute(muted);this.textContent=muted?'Sound off':'Sound on'};
  document.addEventListener('keydown',kd);loop();show(0);
}
// started inside the click so browsers allow the audio
document.addEventListener('click',function(e){
  var b=e.target.closest('[data-wp]');if(!b||b.disabled)return;
  var m=Music(b.dataset.music||'');m.start();b.disabled=true;
  fetch(b.dataset.wp).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(sl){b.disabled=false;play(sl,m)}).catch(function(){b.disabled=false;m.stop();alert('Could not load Wrapped. Try again.')});
});
})();`;
const wrapAssets = () => { const t = THEMES[D.theme]; return `<script>window.WT=${JSON.stringify({ a: t.a, b: t.b, bg1: t.bg1, bg2: t.bg2 })};${WRAP_JS}</script>`; };
const playBtn = (url, label) => `<button class="btn p" data-wp="${url}" data-music="${esc(WMUSIC)}">${label}</button>`;

// slide data
const shiftMs = G => Object.values(G.shifts).reduce((a, v) => a + v.total + (v.on ? Date.now() - v.on : 0), 0);
const hrs = ms => Math.round(ms / 36e4) / 10;
const globalSlides = () => {
  const gs = Object.values(D.guilds), S = [{ t: 'intro', top: NAME, title: `Wrapped ${WY}`, sub: 'Your year in Lunaly. Turn it up.' }];
  const add = (top, n, suffix, sub) => n > 0 && S.push({ t: 'stat', top, n, suffix, sub });
  add('This year Lunaly powered', gs.length, ' servers', 'running ER:LC sessions like pros');
  add('Staff clocked in for', hrs(gs.reduce((a, g) => a + shiftMs(g), 0)), ' hours', 'of patrols, moderation and chaos');
  add('Communities built', gs.reduce((a, g) => a + (g.depts || []).length, 0), ' departments', 'each with its own roster and roles');
  add('Your CAD teams logged', gs.reduce((a, g) => a + (g.records || []).length, 0), ' records', 'warrants, BOLOs, citations and arrests');
  add('Lunaly+ servers', gs.filter(g => g.plus).length, '', 'leveling up their communities');
  add('Safe zones drawn on the map', gs.reduce((a, g) => a + (g.zones || []).length, 0), '', 'keeping every city in check');
  S.push({ t: 'outro', title: "That's a wrap", sub: `Thank you for a great ${WY}. See you in ${WY + 1}.` });
  return S;
};
const serverSlides = (G, name) => {
  const top = Object.values(G.shifts).map(v => [v.name || 'Staff', v.total + (v.on ? Date.now() - v.on : 0)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const types = {}; G.records.forEach(r => { types[r.type] = (types[r.type] || 0) + 1; });
  const tt = Object.entries(types).sort((a, b) => b[1] - a[1]);
  const S = [{ t: 'intro', top: name, title: `Wrapped ${WY}`, sub: 'Your server, your year.' }];
  const add = (top, n, suffix, sub) => n > 0 && S.push({ t: 'stat', top, n, suffix, sub });
  add('Your staff clocked in for', hrs(shiftMs(G)), ' hours', `across ${Object.keys(G.shifts).length} staff members`);
  if (top.length) S.push({ t: 'list', top: 'Your top staff', items: top.map(([n, ms]) => [n, dur(ms)]) });
  add('You built', G.depts.length, ' departments', 'each with its own roster');
  add('Members across your departments', G.depts.reduce((a, d) => a + d.members.length, 0), '', 'serving your community');
  add('Your CAD logged', G.records.length, ' records', tt[0] ? `Most common: ${tt[0][0]} (${tt[0][1]})` : '');
  if (tt.length > 1) S.push({ t: 'list', top: 'Your CAD breakdown', items: tt.slice(0, 5).map(([k, v]) => [k, v + ' records']) });
  add('You protected your city with', G.zones.length, ' safe zones', 'drawn right on the live map');
  add('Lunaly+ reminders set up', G.reminders.length, '', 'so nobody could say they did not know');
  add('Actions logged in the dashboard', G.activity.length, '', 'recent mod and admin activity');
  if (S.length === 1) S.push({ t: 'intro', top: 'Your story starts now', title: 'Just getting going', sub: 'Use /shift, departments, the CAD and safe zones, then come back next year.' });
  S.push({ t: 'outro', title: "That's a wrap", sub: `Thanks for running ${name} with ${NAME} in ${WY}.` });
  return S;
};

app.get('/api/theme', (q, s) => s.set('Cache-Control', 'no-store').json({ v: D.theme + (D.themeAt || 0) }));
app.get('/api/wrapped', (q, s) => s.set('Cache-Control', 'no-store').json(WS()));
app.get('/api/wrapped/global', (q, s) => WS().s === 'live' ? s.json(globalSlides()) : s.sendStatus(403));
app.get('/g/:id/api/wrapped', who, mine, (q, s) => { const G = gd(q.g.id); return WS().s === 'live' && wOk(G) ? s.json(serverSlides(G, q.g.name)) : s.sendStatus(403); });

app.get('/wrapped', (q, s) => {
  const u = S.get(cookie(q).sid), w = WS();
  if (w.s !== 'live') return s.send(page(`<div class="hero" style="padding-bottom:20px"><h1>Wrapped ${WY}</h1><p class="mut" style="font-size:20px">Your year in Lunaly is almost here.</p></div>${cdHtml()}`, u));
  const list = u ? `<div class="grid">${u.guilds.map(g => {
    const G = gd(g.id), un = wOk(G);
    return `<div class="glass card rv hov"><div style="display:flex;justify-content:space-between"><span class="mut">${g.owner ? 'Owner' : 'Manager'}</span>${un ? '<span class="tag">UNLOCKED</span>' : ''}</div><h3>${esc(g.name)}</h3>
<div class="row">${un ? playBtn(`/g/${g.id}/api/wrapped`, 'Play Wrapped') : `<a class="btn p" href="/g/${g.id}/wrapped">Unlock ${WLABEL}</a>`}</div></div>`;
  }).join('') || '<div class="glass card"><p class="mut">You do not manage any servers.</p></div>'}</div>` : '<div class="glass card"><p class="mut">Log in to watch the Wrapped for your own server.</p><div class="row"><a class="btn p" href="/login">Login</a></div></div>';
  s.send(page(`${wrapAssets()}<div class="hero"><h1>Wrapped ${WY}</h1><p class="mut" style="font-size:20px">It is out. Turn your sound on.</p><div class="row" style="justify-content:center">${playBtn('/api/wrapped/global', 'Watch Lunaly Wrapped')}</div></div>
<h2 class="sec">Your server's Wrapped</h2>${list}`, u));
});

app.get('/g/:id/wrapped', who, mine, (q, s) => {
  const G = gd(q.g.id), id = q.g.id, live = WS().s === 'live', un = wOk(G);
  const card = un
    ? `<div class="glass card"><span class="tag">UNLOCKED</span><h3>Your server's Wrapped</h3><p class="mut">${live ? 'It is out. Turn your sound on and press play.' : 'It becomes playable here the moment it releases.'}</p>${live ? `<div class="row">${playBtn(`/g/${id}/api/wrapped`, 'Play Wrapped')}</div>` : ''}</div>`
    : `<div class="glass card"><h3>Unlock Wrapped ${WY}</h3><div class="num">${WLABEL}</div><p class="mut">One-time payment for ${esc(q.g.name)}.</p><ul class="ck"><li>Animated year in review of your server</li><li>Staff hours, top staff, CAD stats and more</li><li>Full screen story with music</li><li>Free with Lunaly+</li></ul><form method="post" action="/g/${id}/wrapped/buy"><button class="btn p">Unlock for ${WLABEL}</button></form></div>`;
  s.send(sub(q, `Wrapped ${WY}`, `${flash(q)}${live ? '' : cdHtml() + '<br>'}${live && un ? wrapAssets() : ''}${card}`));
});

// payments: one-time Stripe checkout (demo checkout when STRIPE_KEY is empty). Lunaly+ servers get it free.
// one checkout for both the website and the /buy command (demo checkout when STRIPE_KEY is empty)
const checkoutUrl = async (kind, id, name, ch, user) => {
  if (!LIVE) return kind === 'plus' ? `${BASE}/g/${id}/checkout` : `${BASE}/g/${id}/wrapped/checkout`;
  const plus = kind === 'plus', back = plus ? `${BASE}/g/${id}` : `${BASE}/g/${id}/wrapped`;
  const b = {
    mode: plus ? 'subscription' : 'payment', 'line_items[0][quantity]': 1, 'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': plus ? 799 : WP,
    'line_items[0][price_data][product_data][name]': plus ? `Lunaly+ (${name})` : `Lunaly Wrapped ${WY} (${name})`,
    success_url: plus ? back : back + '?ok=' + encodeURIComponent('Payment received. It can take a few seconds to unlock, refresh if needed.'), cancel_url: back,
    'metadata[guild]': id, 'metadata[kind]': plus ? 'plus' : 'wrapped',
  };
  if (ch) b['metadata[channel]'] = ch;
  if (user) b['metadata[user]'] = user;
  if (plus) { b['line_items[0][price_data][recurring][interval]'] = 'month'; b['subscription_data[metadata][guild]'] = id; }
  const r = await stripe('/checkout/sessions', b);
  if (!r.url) throw Error('Stripe error: ' + (r.error?.message || 'no checkout link returned'));
  return r.url;
};
app.post('/g/:id/wrapped/buy', who, mine, async (q, s) => {
  const id = q.g.id;
  if (wOk(gd(id))) return s.redirect(`/g/${id}/wrapped`);
  try { s.redirect(await checkoutUrl('wrapped', id, q.g.name)); } catch (e) { s.status(500).send(esc(e.message)); }
});
app.get('/g/:id/wrapped/checkout', who, mine, (q, s) => {
  const id = q.g.id;
  if (wOk(gd(id))) return s.redirect(`/g/${id}/wrapped`);
  s.send(page(`<h1>Wrapped Checkout</h1>
<div class="glass card rv hov"><h3>Order summary</h3><table><tr><td>Lunaly Wrapped ${WY} for ${esc(q.g.name)}</td><td style="text-align:right">${WLABEL} one-time</td></tr></table>
<form method="post" action="/g/${id}/wrapped/checkout"><h3>Payment method</h3>
<select name="method"><option>Credit / Debit card</option><option>PayPal</option><option>Apple Pay</option><option>Google Pay</option></select>
<label class="mut"><input type="checkbox" required style="width:auto"> I agree to the Terms.</label>
<div class="row"><button class="btn p">Pay ${WLABEL}</button><a class="btn" href="/g/${id}/wrapped">Cancel</a></div></form>
<p class="mut">Free during launch: no real payment is taken.</p></div>`, q.u));
});
app.post('/g/:id/wrapped/checkout', who, mine, (q, s) => { if (!LIVE) { gd(q.g.id).wrapped = true; save(); } s.redirect(`/g/${q.g.id}/wrapped`); });


/* ------------- Lunaly+ branding: same bot, Plus nickname and logo in that server (automatic on upgrade) ------------- */
let PLUS_AVATAR = '';
const PLUS_NICK = E.PLUS_NICK || 'Lunaly+';
const loadPlusLogo = async () => {
  try { PLUS_AVATAR = 'data:image/png;base64,' + fs.readFileSync('plus-logo.png').toString('base64'); return; } catch {}
  if (E.PLUS_LOGO_URL) try { const r = await fetch(E.PLUS_LOGO_URL), b = Buffer.from(await r.arrayBuffer()); PLUS_AVATAR = `data:${(r.headers.get('content-type') || 'image/png').split(';')[0]};base64,` + b.toString('base64'); } catch {}
};
const brand = async id => {
  const c = clients.base; if (!c) throw Error('The bot is offline.');
  if (!PLUS_AVATAR) await loadPlusLogo();
  const G = gd(id), on = G.plus, body = { nick: on ? (G.nick || PLUS_NICK) : null };
  if (on ? PLUS_AVATAR : true) body.avatar = on ? PLUS_AVATAR : null;
  try { await c.rest.patch(Routes.guildMember(id, '@me'), { body }); G.branded = on; G.brandErr = ''; save(); }
  catch (e) {
    const m = e.code === 50013 ? 'Lunaly needs the Change Nickname permission. Give it that permission in Server Settings > Roles, or re-invite it with the Invite button on the home page, then press Apply again.'
      : [10004, 10007, 50001].includes(e.code) ? 'Lunaly is not in that server yet. Invite it first.'
      : 'Discord refused the change: ' + (e.message || e);
    G.branded = false; G.brandErr = m; save(); throw Error(m);
  }
};
clients.base?.once('clientReady', async () => {
  await loadPlusLogo();
  for (const [id, G] of Object.entries(D.guilds)) if (G.plus && !G.branded && clients.base.guilds.cache.has(id)) { await brand(id).catch(e => console.log('[brand]', id, e.message)); await new Promise(r => setTimeout(r, 1500)); }
});
clients.base?.on('guildCreate', g => { if (gd(g.id).plus) brand(g.id).catch(() => {}); });
app.post('/g/:id/brand', who, mine, plusOnly, async (q, s) => {
  const G = gd(q.g.id);
  if (q.body.nick !== undefined) { G.nick = String(q.body.nick).trim().slice(0, 32); save(); }
  try { await brand(q.g.id); go(s, q.g.id, '', 'ok', `Done. Lunaly now shows as "${G.nick || PLUS_NICK}"${PLUS_AVATAR ? ' with the Plus logo' : ' (no plus-logo.png found, so the logo was not changed)'} in your server.`); }
  catch (e) { go(s, q.g.id, '', 'err', e.message); }
});

if (E.ERLC_GLOBAL_KEY) console.log('Note: ERLC_GLOBAL_KEY is set and sent with every ER:LC request. Remove it if you get 403 errors.');
app.listen(E.PORT || 3000, () => console.log('Dashboard on ' + BASE));
