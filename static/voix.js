// Appels audio par l'application : micro → 8 kHz µ-law (qualité téléphone, ~64 kbit/s) relayé par le serveur du PC
const VOIX_WORKLET = `
const BIAS = 0x84, CLIP = 32635;
function enc(v) {
  let x = Math.round(Math.max(-1, Math.min(1, v)) * 32767); const sign = x < 0 ? 0x80 : 0; if (sign) x = -x;
  if (x > CLIP) x = CLIP; x += BIAS; let e = 7;
  for (let m = 0x4000; (x & m) === 0 && e > 0; e--, m >>= 1);
  return (~(sign | (e << 4) | ((x >> (e + 3)) & 0x0F))) & 0xFF;
}
const DEC = new Float32Array(256);
for (let i = 0; i < 256; i++) { const u = ~i & 0xFF, e = (u >> 4) & 7; let x = ((((u & 0x0F) << 3) + BIAS) << e) - BIAS; DEC[i] = ((u & 0x80) ? -x : x) / 32768; }
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.r = sampleRate / 8000; this.acc = 0; this.n = 0; this.pos = 0; this.out = new Uint8Array(320); this.k = 0; this.muet = false;
    this.port.onmessage = e => { if ('muet' in e.data) this.muet = e.data.muet; }; }
  process(inp) {
    const c = inp[0] && inp[0][0]; if (!c) return true;
    for (let i = 0; i < c.length; i++) {
      this.acc += c[i]; this.n++; this.pos += 1;
      if (this.pos >= this.r) { this.pos -= this.r; this.out[this.k++] = enc(this.muet ? 0 : this.acc / this.n); this.acc = 0; this.n = 0;
        if (this.k === 320) { this.port.postMessage(this.out.slice(0)); this.k = 0; } }
    }
    return true;
  }
}
class Lecture extends AudioWorkletProcessor {
  constructor() { super(); this.L = 16000; this.buf = new Float32Array(this.L); this.w = 0; this.r = 0; this.n = 0; this.pret = false; this.pas = 8000 / sampleRate; this.f = 0;
    this.port.onmessage = e => { const d = e.data;
      for (let i = 0; i < d.length; i++) { this.buf[this.w] = DEC[d[i]]; this.w = (this.w + 1) % this.L; if (this.n < this.L - 1) this.n++; else this.r = (this.r + 1) % this.L; }
      if (this.n > 4800) { const k = this.n - 1600; this.r = (this.r + k) % this.L; this.n -= k; } // latence plafonnée
    }; }
  process(_, out) {
    const ch = out[0], o = ch[0];
    if (!this.pret) { if (this.n >= 960) this.pret = true; else { for (const c of ch) c.fill(0); return true; } }
    for (let i = 0; i < o.length; i++) {
      if (this.n < 2) { o[i] = 0; this.pret = false; continue; }
      const a = this.buf[this.r], b = this.buf[(this.r + 1) % this.L]; o[i] = a + (b - a) * this.f;
      this.f += this.pas; while (this.f >= 1) { this.f -= 1; this.r = (this.r + 1) % this.L; this.n--; }
    }
    for (let c = 1; c < ch.length; c++) ch[c].set(o);
    return true;
  }
}
registerProcessor('voix-capture', Capture); registerProcessor('voix-lecture', Lecture);`;

const Voix = {
  charge: false, mic: null, nodes: null, recu: 0, envoye: 0,
  disponible() { return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.AudioWorkletNode); },
  async autoriser() { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); },
  async demarrer(envoyer) {
    if (!this.disponible()) throw new Error(window.isSecureContext ? 'navigateur non compatible' : 'la page doit être ouverte en https');
    this.arreter();
    const ctx = audio();
    if (ctx.state === 'suspended') await ctx.resume();
    if (!this.charge) { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([VOIX_WORKLET], { type: 'application/javascript' }))); this.charge = true; }
    sessionAudio('play-and-record');
    this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const src = ctx.createMediaStreamSource(this.mic);
    const cap = new AudioWorkletNode(ctx, 'voix-capture');
    const lec = new AudioWorkletNode(ctx, 'voix-lecture', { numberOfInputs: 0, outputChannelCount: [2] });
    const zero = ctx.createGain(); zero.gain.value = 0;
    src.connect(cap); cap.connect(zero); zero.connect(ctx.destination); lec.connect(ctx.destination);
    cap.port.onmessage = e => { this.envoye += e.data.length; envoyer(e.data); };
    this.nodes = { src, cap, lec, zero };
  },
  // Sortie du son sur téléphone : écouteur (combiné, à l'oreille) ou haut-parleur.
  // Chrome Android ne permet pas de choisir la sortie directement, mais il la cale sur le micro choisi :
  // micro « Headset earpiece » → écouteur, micro « Speakerphone » → haut-parleur. Sur iPhone : écouteur par défaut.
  sortie: null, sorties: null,
  async detecterSorties() {
    try {
      const l = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
      const ec = l.find(d => /earpiece|écouteur|ecouteur|combiné/i.test(d.label)), hp = l.find(d => /speaker|haut-parleur/i.test(d.label));
      this.sorties = ec && hp ? { ecouteur: ec.deviceId, hp: hp.deviceId } : null;
    } catch (e) { this.sorties = null; }
    return this.sorties;
  },
  preferenceSortie() { return 'ecouteur'; }, // chaque appel commence à l'oreille, comme un appel normal
  async choisirSortie(mode) {
    if (!this.nodes || !this.sorties || !this.sorties[mode]) return false;
    const ctx = audio();
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: this.sorties[mode] }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (!this.nodes) { mic.getTracks().forEach(t => t.stop()); return false; }
    const src = ctx.createMediaStreamSource(mic);
    try { this.nodes.src.disconnect(); } catch (e) { }
    src.connect(this.nodes.cap); this.nodes.src = src;
    if (this.mic) this.mic.getTracks().forEach(t => t.stop());
    this.mic = mic; this.sortie = mode;
    return true;
  },
  recevoir(buf) { if (this.nodes) { this.recu += buf.byteLength; this.nodes.lec.port.postMessage(new Uint8Array(buf)); } },
  muet(b) { if (this.nodes) this.nodes.cap.port.postMessage({ muet: b }); },
  arreter() {
    this.sortie = null;
    if (this.nodes) { for (const n of Object.values(this.nodes)) try { n.disconnect(); } catch (e) { } this.nodes = null; }
    if (this.mic) { this.mic.getTracks().forEach(t => t.stop()); this.mic = null; sessionAudio('playback'); }
  },
};
function urlWs(qs) { return (API.base || location.origin).replace(/^http/, 'ws') + '/ws?' + qs; }

// ---------- côté appelant (signaleur, équipe)
// Un appel décroché survit à une coupure réseau ou à un rechargement de la page : le serveur le garde 90 s
// et le téléphone s'y reconnecte (automatiquement, ou par « Reprendre l'appel » après un rechargement).
const cleAppel = qs => 'appel_actif_' + qs;
function appelMemorise(qs) { try { const a = JSON.parse(localStorage.getItem(cleAppel(qs)) || 'null'); return a && Date.now() - a.t < 85000 ? a : null; } catch (e) { return null; } }
const Appel = {
  etat: 'fin', ws: null, cb: null, id: null, qs: '',
  memoriser() { try { localStorage.setItem(cleAppel(this.qs), JSON.stringify({ id: this.id, t: Date.now(), tel: this.tel || '' })); } catch (e) { } },
  oublier() { try { localStorage.removeItem(cleAppel(this.qs)); } catch (e) { } },
  lancer(qs, extra, cb, repriseId, tel) {
    this.cb = cb; this.qs = qs; this.extra = extra; this.tel = tel; this.id = repriseId || null; this.etat = 'connexion'; cb(repriseId ? 'reconnexion' : 'connexion');
    this.connecter(repriseId ? { type: 'reprendre', id: repriseId } : Object.assign({ type: 'appel' }, extra));
    clearInterval(this.ping);
    this.ping = setInterval(() => { if (this.ws && this.ws.readyState === 1) this.ws.send('{"type":"ping"}'); if (this.etat === 'en_ligne') this.memoriser(); }, 10000);
    Voix.demarrer(b => { if (this.etat === 'en_ligne' && this.ws && this.ws.readyState === 1) this.ws.send(b); })
      .then(async () => {
        if (this.etat === 'fin') return Voix.arreter();
        if (await Voix.detecterSorties()) { try { await Voix.choisirSortie(Voix.preferenceSortie()); } catch (e) { } if (this.etat === 'en_ligne' || this.etat === 'sonne') this.cb('sortie'); }
      }).catch(e => this.echec('micro', e.message));
  },
  connecter(premier) {
    let ws;
    try { ws = this.ws = new WebSocket(urlWs(this.qs)); } catch (e) { return this.coupure(); }
    ws.binaryType = 'arraybuffer';
    const delai = setTimeout(() => { if (this.ws === ws && ws.readyState !== 1) { ws.onclose = null; try { ws.close(); } catch (e) { } this.coupure(); } }, 7000);
    ws.onopen = () => { clearTimeout(delai); ws.send(JSON.stringify(premier)); };
    ws.onmessage = ev => {
      if (typeof ev.data !== 'string') return Voix.recevoir(ev.data);
      const m = JSON.parse(ev.data);
      if (m.type === 'sonne') { this.id = m.id; this.etat = 'sonne'; this.cb('sonne'); }
      else if (m.type === 'aucun_pc') this.echec('aucun_pc');
      else if (m.type === 'sans_reponse') this.echec('sans_reponse');
      else if (m.type === 'decroche') { const rep = this.etat === 'reconnexion' || m.reprise; this.etat = 'en_ligne'; this.essais = 0; this.memoriser(); this.cb('en_ligne', Object.assign({ reprise: rep }, m)); }
      else if (m.type === 'video') { Video.demande = !!m.on; if (!m.on) Video.arreter(true); majSlotVideo(); if (m.on && navigator.vibrate) try { navigator.vibrate([200, 100, 200]); } catch (e) { } }
      else if (m.type === 'fin') { const r = this.etat === 'reconnexion' ? 'introuvable' : m.raison; this.terminer(); this.cb('fin', Object.assign({}, m, { raison: r })); }
    };
    ws.onclose = () => { clearTimeout(delai); if (this.ws === ws && this.etat !== 'fin') this.coupure(); };
  },
  // coupure : un appel décroché tente de se reconnecter pendant 80 s, sinon échec
  coupure() {
    if (this.etat === 'fin') return;
    if (!this.id || !['en_ligne', 'reconnexion'].includes(this.etat)) return this.echec('reseau');
    if (this.etat !== 'reconnexion') { this.etat = 'reconnexion'; this.t0Rec = Date.now(); this.cb('reconnexion'); }
    if (Date.now() - this.t0Rec > 80000) return this.echec('coupure');
    clearTimeout(this.minRec); this.minRec = setTimeout(() => { if (this.etat === 'reconnexion') this.connecter({ type: 'reprendre', id: this.id }); }, 2500);
  },
  echec(raison, msg) { if (this.etat === 'fin') return; this.terminer(); this.cb('echec', { raison, msg }); },
  raccrocher() { if (this.ws && this.ws.readyState === 1) this.ws.send('{"type":"raccrocher"}'); this.terminer(); this.cb('fin', {}); },
  terminer() {
    Video.arreter(); Video.demande = false;
    this.etat = 'fin'; Voix.arreter(); clearInterval(this.ping); clearTimeout(this.minRec); this.oublier();
    const w = this.ws; this.ws = null; if (w) { w.onclose = null; try { setTimeout(() => w.close(), 300); } catch (e) { } }
  },
};
// Après un rechargement de la page pendant un appel : proposer de reprendre la communication (un appui est nécessaire pour le son)
function proposerRepriseAppel({ qs, tel = '' }) {
  const a = appelMemorise(qs); if (!a || document.getElementById('ecranAppel')) return false;
  tel = tel || a.tel || '';
  const d = document.createElement('div'); d.id = 'ecranAppel';
  d.style.cssText = 'position:fixed;inset:0;z-index:6000;background:#1C1C68;color:#fff;display:flex;flex-direction:column;justify-content:center;gap:14px;padding:24px;text-align:center';
  d.innerHTML = `<h2>📞 Votre appel avec le PC Secours a été interrompu</h2><p>Le régulateur reste en ligne quelques instants.</p>
    <button id="bRep" style="font:inherit;font-size:22px;font-weight:800;border:none;border-radius:14px;padding:22px;background:#1e9e55;color:#fff">🎧 Reprendre l'appel</button>
    ${tel ? `<a href="tel:${tel}" style="display:block;background:#fff;color:#1C1C68;border-radius:14px;padding:16px;font-size:18px;font-weight:700;text-decoration:none">📞 Appeler par téléphone</a>` : ''}
    <button id="bIgn" style="font:inherit;font-size:16px;border:2px solid #fff;border-radius:14px;padding:12px;background:transparent;color:#fff">Ne pas reprendre</button>`;
  document.body.appendChild(d);
  document.getElementById('bRep').onclick = () => { audio(); d.remove(); appelerPC({ qs, tel, reprise: a.id }); };
  document.getElementById('bIgn').onclick = () => { try { localStorage.removeItem(cleAppel(qs)); } catch (e) { } d.remove(); };
  setTimeout(() => { if (d.isConnected && !appelMemorise(qs)) { d.remove(); } }, 86000);
  if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
  return true;
}
// Écran d'appel plein écran. tel = numéro du PC pour la bascule en appel téléphonique classique.
function appelerPC({ qs, extra = {}, tel = '', reprise = null }) {
  if (document.getElementById('ecranAppel')) return;
  const d = document.createElement('div'); d.id = 'ecranAppel';
  d.style.cssText = 'position:fixed;inset:0;z-index:6000;background:#1C1C68;color:#fff;display:flex;flex-direction:column;justify-content:center;gap:14px;padding:24px;text-align:center;overflow:auto';
  document.body.appendChild(d);
  let sonnerie = null, chrono = null;
  const btn = (id, txt, st) => `<button id="${id}" style="font:inherit;font-size:20px;font-weight:700;border:none;border-radius:14px;padding:18px;cursor:pointer;${st}">${txt}</button>`;
  const lienTel = tel ? `<a href="tel:${tel}" style="display:block;background:#fff;color:#1C1C68;border-radius:14px;padding:18px;font-size:20px;font-weight:700;text-decoration:none">📞 Appeler par téléphone</a>` : '';
  // bouton « haut-parleur » : affiché quand le téléphone permet de choisir (Chrome Android)
  const majSortie = () => {
    const b = document.getElementById('bSortie'), c = document.getElementById('consSon');
    const hp = Voix.sortie === 'hp';
    if (c) c.textContent = Voix.sorties ? (hp ? 'Haut-parleur activé. En cas d\'écho, baissez le volume.' : 'Portez le téléphone à l\'oreille, comme un appel normal.') : 'Parlez près du téléphone. En cas d\'écho, baissez le volume, ou utilisez des écouteurs.';
    if (!b) return;
    b.style.display = Voix.sorties ? '' : 'none';
    b.textContent = hp ? '📱 Repasser à l\'oreille (écouteur)' : '🔊 Mettre le haut-parleur';
    b.onclick = async () => { b.disabled = true; try { await Voix.choisirSortie(hp ? 'ecouteur' : 'hp'); } catch (e) { alert('Changement impossible : ' + e.message); } b.disabled = false; majSortie(); };
  };
  const fermer = () => { clearInterval(sonnerie); clearInterval(chrono); d.remove(); };
  const afficher = (etat, info = {}) => {
    if (etat === 'sortie') return majSortie();
    const slot = document.getElementById('slotAppel'); if (slot) slot.remove(); // conservé : sélecteur photo éventuellement ouvert
    afficher2(etat, info);
    const neuf = document.getElementById('slotAppel'); if (slot && neuf) neuf.replaceWith(slot);
    if (typeof window.slotAppel === 'function') window.slotAppel();
  };
  const afficher2 = (etat, info = {}) => {
    clearInterval(sonnerie); clearInterval(chrono); d.style.background = '#1C1C68';
    if (etat === 'connexion') d.innerHTML = `<h2>📞 Connexion au PC Secours…</h2>` + btn('bRac', 'Annuler', 'background:#d62828;color:#fff');
    else if (etat === 'reconnexion') {
      d.style.background = '#8a4b00';
      d.innerHTML = `<h2>📶 Connexion perdue</h2><p>Reconnexion à l'appel en cours… Le régulateur reste en ligne.</p><div id="slotAppel"></div>` + (tel ? '<p style="font-size:14px">Si ça ne revient pas :</p>' + lienTel : '') + btn('bRac', 'Raccrocher', 'background:#d62828;color:#fff');
    }
    else if (etat === 'sonne') {
      d.innerHTML = `<h2>📞 Ça sonne au PC Secours…</h2><p>Restez sur cet écran.</p>` + btn('bRac', 'Raccrocher', 'background:#d62828;color:#fff');
      bip([440, 480], .5, .06); sonnerie = setInterval(() => bip([440, 480], .5, .06), 3000);
    } else if (etat === 'en_ligne') {
      const t0 = Date.now();
      d.innerHTML = `<h2>🎧 En ligne avec le PC Secours</h2><div>${esc(info.op || '')}</div><div id="chronoA" style="font-size:36px;font-weight:800">0 s</div>
        ${info.reprise ? '<p style="background:#1e9e55;border-radius:10px;padding:8px">✔ Appel repris</p>' : ''}<p id="consSon" style="font-size:14px;opacity:.85"></p><div id="slotVideo"></div><div id="slotAppel"></div>` + btn('bSortie', '', 'background:#fff;color:#1C1C68;display:none') + btn('bMuet', '🔇 Couper mon micro', 'background:#fff;color:#1C1C68') + btn('bRac', 'Raccrocher', 'background:#d62828;color:#fff');
      majSortie(); majSlotVideo();
      chrono = setInterval(() => { const c = document.getElementById('chronoA'); if (c) c.textContent = fmtDuree(Date.now() - t0); }, 1000);
      let m = false; document.getElementById('bMuet').onclick = e => { m = !m; Voix.muet(m); e.target.textContent = m ? '🎙 Rétablir mon micro' : '🔇 Couper mon micro'; };
    } else if (etat === 'echec') {
      const txt = { reseau: 'Connexion internet insuffisante.', aucun_pc: 'Aucun poste de régulation n\'est connecté.', sans_reponse: 'Le PC ne répond pas (lignes occupées).', coupure: 'La communication a été coupée.', micro: 'Micro inaccessible : ' + (info.msg || 'autorisez le micro pour ce site.') }[info.raison] || 'Appel impossible.';
      d.style.background = '#d62828';
      d.innerHTML = `<h2>⚠ ${esc(txt)}</h2>${tel ? '<p>Appelez le PC par le téléphone :</p>' : ''}${lienTel}` + btn('bRe', 'Réessayer par internet', 'background:transparent;color:#fff;border:2px solid #fff') + btn('bFer', 'Fermer', 'background:transparent;color:#fff;border:2px solid #fff');
      document.getElementById('bRe').onclick = () => { fermer(); appelerPC({ qs, extra, tel }); };
      document.getElementById('bFer').onclick = fermer;
      if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
      return;
    } else if (etat === 'fin') { d.innerHTML = info.raison === 'introuvable' ? `<h2>L'appel a été terminé par le PC</h2>${tel ? '<p>Rappelez si besoin :</p>' + lienTel : ''}` + btn('bFer', 'Fermer', 'background:transparent;color:#fff;border:2px solid #fff') : '<h2>Appel terminé</h2>';
      if (info.raison === 'introuvable') { document.getElementById('bFer').onclick = fermer; d.querySelectorAll('a').forEach(x => x.addEventListener('click', fermer)); } else setTimeout(fermer, 1200);
      return; }
    const r = document.getElementById('bRac'); if (r) r.onclick = () => Appel.raccrocher();
  };
  Appel.lancer(qs, extra, afficher, reprise, tel);
}

// ---------- appel du PC vers le téléphone (équipe, poste)
// appel = { id, op, t } fourni par l'état du téléphone ; null quand l'appel est terminé côté PC.
const AppelPC = { id: null, d: null, son: null, refuses: new Set() };
function majAppelEntrant({ qs, appel, tel = '', position = () => ({}), refuser }) {
  if (!appel) {
    if (AppelPC.d) { const manque = AppelPC.id; AppelPC.d.innerHTML = '<h2>📞 Appel du PC manqué</h2><p>Rappelez le PC avec le bouton « Appeler le PC Secours ».</p>'; clearInterval(AppelPC.son); const d = AppelPC.d; AppelPC.d = null; AppelPC.id = null; setTimeout(() => d.remove(), 4000); }
    return;
  }
  if (AppelPC.id === appel.id || AppelPC.refuses.has(appel.id) || Appel.etat !== 'fin' || document.getElementById('ecranAppel')) return;
  AppelPC.id = appel.id;
  const d = AppelPC.d = document.createElement('div'); d.id = 'ecranAppelPC';
  d.style.cssText = 'position:fixed;inset:0;z-index:6500;background:#1C1C68;color:#fff;display:flex;flex-direction:column;justify-content:center;gap:16px;padding:24px;text-align:center';
  d.innerHTML = `<div style="font-size:54px">📞</div><h2 style="margin:0">Le PC Secours vous appelle</h2><div style="opacity:.85">${esc(appel.op || '')}</div>
    <button id="bDecPC" style="font:inherit;font-size:24px;font-weight:800;border:none;border-radius:14px;padding:22px;background:#1e9e55;color:#fff">🎧 Décrocher</button>
    <button id="bRefPC" style="font:inherit;font-size:18px;font-weight:700;border:none;border-radius:14px;padding:14px;background:#d62828;color:#fff">Refuser</button>`;
  document.body.appendChild(d);
  const sonner = () => { bip([988, 784, 988, 784], .16, .5); if (navigator.vibrate) try { navigator.vibrate([500, 200, 500]); } catch (e) { } };
  sonner(); AppelPC.son = setInterval(sonner, 2500);
  const fermer = () => { clearInterval(AppelPC.son); d.remove(); AppelPC.d = null; };
  d.querySelector('#bDecPC').onclick = () => { audio(); fermer(); appelerPC({ qs, extra: Object.assign({ type: 'repondre', id: appel.id }, position() || {}), tel }); };
  d.querySelector('#bRefPC').onclick = () => { AppelPC.refuses.add(appel.id); fermer(); AppelPC.id = null; if (refuser) refuser(appel.id); };
}

// ---------- vidéo en direct vers le PC (pendant un appel) : images JPEG envoyées en continu
const Video = {
  actif: false, demande: false, flux: null, n: 0, err: '',
  async demarrer() {
    if (this.actif) return;
    if (!window.urlVideo) return;
    try { this.flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }); }
    catch (e) { this.err = 'Caméra refusée ou indisponible'; majSlotVideo(); return; }
    this.actif = true; this.err = ''; majSlotVideo();
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = this.flux; try { await v.play(); } catch (e) { }
    const c = document.createElement('canvas'), ctx = c.getContext('2d');
    const boucle = async () => {
      if (!this.actif) return;
      const w = v.videoWidth || 640, h = v.videoHeight || 480, k = Math.min(1, 560 / Math.max(w, h));
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      try { ctx.drawImage(v, 0, 0, c.width, c.height); } catch (e) { }
      const t0 = Date.now();
      try {
        const r = await fetch(window.urlVideo(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ img: c.toDataURL('image/jpeg', 0.55) }) });
        if (r.status === 409) { this.arreter(); return; }
        this.n++;
      } catch (e) { }
      setTimeout(boucle, Math.max(60, 260 - (Date.now() - t0)));
    };
    boucle();
  },
  arreter(silencieux) {
    if (!this.actif) return;
    this.actif = false; if (this.flux) this.flux.getTracks().forEach(t => t.stop()); this.flux = null;
    if (!silencieux && window.urlVideo) fetch(window.urlVideo(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fin: true }) }).catch(() => { });
    majSlotVideo();
  },
};
function majSlotVideo() {
  const z = document.getElementById('slotVideo'); if (!z) return;
  if (Video.actif) {
    z.innerHTML = `<div style="position:relative;margin:6px auto;max-width:260px"><video id="apVid" muted playsinline autoplay style="width:100%;border-radius:12px;background:#000"></video><span style="position:absolute;left:8px;top:8px;background:#D62828;color:#fff;font:700 12px Arial;padding:2px 8px;border-radius:999px">● EN DIRECT</span></div>
      <button id="bVidStop" style="font:inherit;font-size:16px;font-weight:700;border:none;border-radius:12px;padding:12px;background:#fff;color:#1C1C68;width:100%">⏹ Arrêter la vidéo</button>`;
    const v = document.getElementById('apVid'); if (v && Video.flux) { v.srcObject = Video.flux; v.play().catch(() => { }); }
    document.getElementById('bVidStop').onclick = () => Video.arreter();
  } else {
    z.innerHTML = `<button id="bVidGo" style="font:inherit;font-size:${Video.demande ? 19 : 15}px;font-weight:700;border:none;border-radius:12px;padding:${Video.demande ? 16 : 10}px;width:100%;${Video.demande ? 'background:#ffd60a;color:#000' : 'background:rgba(255,255,255,.15);color:#fff'}">🎥 ${Video.demande ? 'Le PC demande la vidéo – Activer la caméra' : 'Montrer en vidéo au PC'}</button>${Video.err ? `<div style="font-size:13px;margin-top:4px">${Video.err}</div>` : ''}`;
    document.getElementById('bVidGo').onclick = () => Video.demarrer();
  }
}
