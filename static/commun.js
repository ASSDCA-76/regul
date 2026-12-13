// Adresse du serveur : la page elle-même, ou (page relais à adresse fixe) l'adresse du PC publiée sur ntfy.sh
const API = { base: '', relais: !!document.querySelector('meta[name="relais"]'), cle: null };
(function () {
  if (!API.relais) return;
  const q = new URLSearchParams(location.search); let k = q.get('k');
  try { if (k) localStorage.setItem('regul_k', k); else k = localStorage.getItem('regul_k'); } catch (e) { }
  API.cle = k || '';
  try { API.base = localStorage.getItem('regul_base_' + API.cle.split('.')[0]) || ''; } catch (e) { }
})();
API.signe = async (url, sig, secret) => {
  try {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const h = [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(url)))].map(b => b.toString(16).padStart(2, '0')).join('');
    return h.slice(0, 16) === sig;
  } catch (e) { return false; }
};
API.annonce = async () => {
  const [sujet, secret] = API.cle.split('.'); if (!sujet || !secret) return null;
  const r = await fetch('https://ntfy.sh/' + encodeURIComponent(sujet) + '/json?poll=1&since=72h', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  const l = (await r.text()).trim().split('\n');
  for (let i = l.length - 1; i >= 0; i--) {
    let m; try { m = JSON.parse(l[i]); } catch (e) { continue; }
    if (m.event !== 'message') continue;
    const [u, sig] = String(m.message || '').trim().split('#');
    if (/^https:\/\/[^\s/]+$/.test(u) && sig && await API.signe(u, sig, secret)) return u;
  }
  return null;
};
API.joignable = async b => { try { const r = await fetch(b + '/api/secours/statut', { cache: 'no-store', signal: AbortSignal.timeout(6000) }); if (!r.ok) return false; const j = await r.json(); return !!j.actif; } catch (e) { return false; } };
API.fixer = b => { API.base = b.replace(/\/$/, ''); try { localStorage.setItem('regul_base_' + API.cle.split('.')[0], API.base); } catch (e) { } };
API.etat = '';
API.diag = () => ({ cle: 'Lien incomplet : scannez le QR code de votre équipe (ou de votre poste) ou ouvrez le lien reçu par SMS.', annonce: 'Le PC n\'a pas encore annoncé son adresse : vérifiez qu\'il est démarré, avec internet, et que la page relais est enregistrée dans ses Paramètres.', reseau: 'Pas d\'accès à internet sur ce téléphone (ou service d\'annonce injoignable).', pc: 'Adresse du PC trouvée mais le PC ne répond pas : est-il allumé et connecté ?' })[API.etat] || '';
API.trouver = async () => {
  const c = []; API.etat = '';
  if (!API.cle.includes('.')) API.etat = 'cle';
  else { try { const a = await API.annonce(); if (a) c.push(a); else API.etat = 'annonce'; } catch (e) { API.etat = 'reseau'; } }
  if (API.base) c.push(API.base);
  for (const b of [...new Set(c)]) if (await API.joignable(b)) { API.fixer(b); API.etat = ''; return b; }
  if (c.length && !API.etat) API.etat = 'pc';
  return null;
};
API.pret = async attente => { if (!API.relais) return; while (!(await API.trouver())) { if (attente) attente(); await new Promise(r => setTimeout(r, 5000)); } };
API.dernier = 0;
API.relancer = async () => { if (!API.relais || Date.now() - API.dernier < 10000) return; API.dernier = Date.now(); const avant = API.base; const b = await API.trouver(); return b && b !== avant; };
// Fonctions partagées (PC et équipes)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATUTS = {
  dispo: { lib: 'Disponible', c: '#1e9e55' }, indispo: { lib: 'Indisponible', c: '#8a949c' },
  alertee: { lib: 'Alertée', c: '#e67e00' }, en_route: { lib: 'En route', c: '#1f6fd1' },
  sur_place: { lib: 'Sur place', c: '#7b3fb0' }, evacuation: { lib: 'Évacuation', c: '#c0392b' },
};
const PRIO = {
  P1: { lib: 'P1 · Urgence vitale', c: '#d62828' }, P2: { lib: 'P2 · Urgence relative', c: '#ef7d00' },
  P3: { lib: 'P3 · Sans gravité', c: '#2a9d8f' }, '': { lib: 'À évaluer', c: '#6b7280' },
};
function distM(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
  const s = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
function cap(a, b) {
  const r = Math.PI / 180, y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r);
  const x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
function capTexte(d) { return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(d / 45) % 8]; }
function fmtDist(m) { return m == null ? '–' : m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',') + ' km'; }
function fmtH(t) { return t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '–'; }
function fmtHs(t) { return t ? new Date(t).toLocaleTimeString('fr-FR') : '–'; }
function fmtDuree(ms) {
  if (ms == null || ms < 0) return '–';
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')}` : m ? `${m} min ${String(s % 60).padStart(2, '0')}` : `${s} s`;
}
function fmtCoord(lat, lng) { return lat == null ? '' : `${(+lat).toFixed(5)}, ${(+lng).toFixed(5)}`; }
function dms(v, pos, neg) {
  const t = Math.round(Math.abs(v) * 36000), d = Math.floor(t / 36000), m = Math.floor(t % 36000 / 600), s = (t % 600) / 10;
  return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(1).padStart(4, '0')}" ${v >= 0 ? pos : neg}`;
}
function fmtDMS(lat, lng) { return lat == null ? '' : `${dms(lat, 'N', 'S')}  ${dms(lng, 'E', 'O')}`; }
// Point au kilomètre k d'un parcours
function pointAuKm(p, km) {
  if (!p || !p.pts.length) return null;
  const d = km * 1000, c = p.cum;
  if (d <= 0) return p.pts[0];
  if (d >= c[c.length - 1]) return p.pts[p.pts.length - 1];
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= d) lo = m; else hi = m; }
  const f = (d - c[lo]) / ((c[hi] - c[lo]) || 1), a = p.pts[lo], b = p.pts[hi];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}
// Projection d'un point sur un parcours : distance au tracé et kilomètre correspondant
function projeter(p, pt) {
  if (!p || p.pts.length < 2) return null;
  const k = Math.cos(pt[0] * Math.PI / 180), M = 111320;
  let best = { d: Infinity, km: 0 };
  for (let i = 1; i < p.pts.length; i++) {
    const a = p.pts[i - 1], b = p.pts[i];
    const ax = (a[1] - pt[1]) * k * M, ay = (a[0] - pt[0]) * M, bx = (b[1] - pt[1]) * k * M, by = (b[0] - pt[0]) * M;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const x = ax + t * dx, y = ay + t * dy, d = Math.hypot(x, y);
    if (d < best.d) best = { d, km: (p.cum[i - 1] + t * (p.cum[i] - p.cum[i - 1])) / 1000 };
  }
  return best;
}
// Alerte sonore (Web Audio, sans fichier)
let _ctx = null;
function sessionAudio(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) { } } // iPhone : 'playback' = son même avec le bouton silencieux
function audio() { if (!_ctx) sessionAudio('playback'); if (!_ctx) { try { _ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } } if (_ctx.state === 'suspended') _ctx.resume(); return _ctx; }
function bip(freqs = [880, 660], duree = 0.18, vol = 0.25) {
  const c = audio(); if (!c) return;
  let t = c.currentTime;
  for (const f of freqs) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'square'; o.frequency.value = f; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + duree);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + duree); t += duree + 0.04;
  }
}
const COUCHES_CARTE = {
  plan: { nom: 'Plan IGN', direct: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', attr: '© IGN Géoplateforme' },
  ortho: { nom: 'Photos aériennes', direct: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', attr: '© IGN Géoplateforme' },
  osm: { nom: 'OpenStreetMap', direct: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© contributeurs OpenStreetMap' },
};
const POI_TYPES = {
  pc: { lib: 'PC / Poste de commandement', ic: 'PC', c: '#1C1C68' }, ps: { lib: 'Poste de secours', ic: '✚', c: '#d62828' },
  ravito: { lib: 'Ravitaillement', ic: 'R', c: '#2a9d8f' }, acces: { lib: 'Accès véhicules / point de rendez-vous', ic: '🚑', c: '#1f6fd1' },
  signaleur: { lib: 'Signaleur / croisement', ic: 'S', c: '#e67e00' }, dsa: { lib: 'Défibrillateur (DSA)', ic: '⚡', c: '#1e9e55' },
  helico: { lib: 'Zone de poser hélicoptère', ic: 'H', c: '#7b3fb0' }, autre: { lib: 'Autre', ic: '•', c: '#555' },
};
// Photo : réduction à 1600 px max, JPEG (envoi rapide en 4G)
function photoCompressee(fichier, max = 1600, q = 0.8) {
  return new Promise((ok, ko) => {
    const url = URL.createObjectURL(fichier), img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      ok(c.toDataURL('image/jpeg', q));
    };
    img.onerror = () => { URL.revokeObjectURL(url); ko(new Error('Image illisible')); };
    img.src = url;
  });
}

// File d'attente des actions quand le réseau est coupé (transmises automatiquement au retour du réseau)
function FileAttente(cle, envoyerFn, apres) {
  const lire = () => { try { return JSON.parse(localStorage.getItem(cle) || '[]'); } catch (e) { return []; } };
  const ecrire = l => { try { localStorage.setItem(cle, JSON.stringify(l)); } catch (e) { } };
  let enCours = false;
  const f = {
    taille: () => lire().length,
    ajouter(corps) { const l = lire(); l.push(corps); ecrire(l); },
    async vider() {
      if (enCours) return; const l = lire(); if (!l.length) return; enCours = true;
      try {
        while (l.length) {
          try { await envoyerFn(l[0]); } catch (e) { if (!e.code) throw e; } // erreur métier : abandonnée
          l.shift(); ecrire(l);
        }
        if (apres) apres();
      } catch (e) { /* toujours hors réseau */ }
      enCours = false;
    },
  };
  setInterval(() => f.vider(), 5000);
  return f;
}
const uidc = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Bascule automatique vers le PC de secours quand le PC principal ne répond plus
const SECOURS = {
  memoriser(url) { if (url) try { localStorage.setItem('secours_url', url); } catch (e) { } },
  url() { try { return localStorage.getItem('secours_url'); } catch (e) { return null; } },
  enCours: false,
  async verifier() {
    const u = this.url(); if (API.relais || !u || this.enCours || u === location.origin) return false;
    try { const r = await fetch(u + '/api/secours/statut', { cache: 'no-store' }); const j = await r.json(); return !!(j.secours && j.actif); } catch (e) { return false; }
  },
  async migrer(url, cleFile, chemin) {
    url = url || this.url(); if (!url || this.enCours || url === location.origin) return; this.enCours = true;
    const b = document.createElement('div');
    b.style.cssText = 'position:fixed;inset:0;z-index:9000;background:#1C1C68;color:#fff;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;font:700 20px Arial';
    b.textContent = '🛟 Le PC Secours a changé de poste : reconnexion automatique…'; document.body.appendChild(b);
    try { // les actions en attente partent vers le PC de secours avant la bascule
      const l = JSON.parse(localStorage.getItem(cleFile) || '[]');
      for (const c of l) { try { await fetch(url + chemin, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) }); } catch (e) { } }
      localStorage.removeItem(cleFile);
    } catch (e) { }
    if (API.relais) { API.fixer(url); location.reload(); return; }
    const q = new URLSearchParams(location.search); q.set('reprise', '1');
    location.href = url + location.pathname + '?' + q.toString();
  },
};
// Diagnostic du téléphone (contrôle d'ouverture au PC)
async function diagnostic(S) {
  let micro = 'inconnu';
  try { if (navigator.permissions) micro = (await navigator.permissions.query({ name: 'microphone' })).state; } catch (e) { }
  return { micro, gps: !!(S.pos && (!S.pos.t || Date.now() - S.pos.t < 120000)), son: !!(_ctx && _ctx.state === 'running'), veille: !!S.wl, son_test: S.sonTest ?? null };
}

// Test de sonnerie : joue l'alarme d'alerte puis demande si elle a été entendue
async function testerSonnerie() {
  audio();
  for (let k = 0; k < 3; k++) { bip([988, 784, 988, 784], .18, .5); if (navigator.vibrate) navigator.vibrate([400, 150, 400]); await new Promise(r => setTimeout(r, 1500)); }
  return confirm('Avez-vous bien entendu la sonnerie ?\n\nOK = oui\nAnnuler = non (montez le volume MULTIMÉDIA, désactivez « Ne pas déranger », puis refaites le test)');
}

// Notifications push : alertes reçues téléphone verrouillé
function estIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function estAppliInstallee() { return window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches); }
function lierManifeste() {
  if (API.relais) return; // page relais : l'icône d'écran d'accueil garde l'adresse de la page (avec son code)
  let l = document.querySelector('link[rel=manifest]');
  if (!l) { l = document.createElement('link'); l.rel = 'manifest'; document.head.appendChild(l); }
  const q = new URLSearchParams(location.search); q.delete('reprise'); q.delete('notif');
  l.href = '/manifest.webmanifest?u=' + encodeURIComponent(location.pathname + '?' + q.toString());
}
// À appeler depuis un appui de l'utilisateur. Renvoie 'ok' | 'refuse' | 'ios' | 'non' | 'erreur'
async function abonnerNotifications(vapid, envoyer) {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return 'non';
  if (!('PushManager' in window) || !('Notification' in window)) return estIOS() && !estAppliInstallee() ? 'ios' : 'non';
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') return 'refuse';
  try {
    const reg = await navigator.serviceWorker.register(API.relais ? 'sw.js' : '/sw.js'); await navigator.serviceWorker.ready;
    const cle = Uint8Array.from(atob(vapid.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options && sub.options.applicationServerKey) { const k = new Uint8Array(sub.options.applicationServerKey); if (k.length !== cle.length || k.some((v, i) => v !== cle[i])) { await sub.unsubscribe(); sub = null; } }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: cle });
    await envoyer(sub.toJSON());
    return 'ok';
  } catch (e) { console.warn('Notifications', e); return 'erreur'; }
}
function texteNotif(etat) {
  return {
    ok: '🔔 Alertes écran verrouillé : <b>activées</b>. Vous pouvez verrouiller le téléphone, les alertes arrivent en notification.',
    refuse: '🔕 Notifications refusées : autorisez-les pour ce site dans les réglages du navigateur, puis touchez « Activer ».',
    ios: '📱 Sur iPhone : touchez <b>Partager</b> ⬆ puis <b>« Sur l\'écran d\'accueil »</b>, ouvrez l\'icône « PC Secours » et activez les notifications. Sinon, gardez cette page ouverte.',
    non: '🔕 Ce navigateur ne reçoit pas les alertes écran verrouillé : gardez la page ouverte (Chrome recommandé sur Android).',
    erreur: '🔕 Activation impossible pour le moment (réseau ?). Réessayez.',
  }[etat] || '🔔 Activez les alertes pour les recevoir téléphone verrouillé.';
}

// ---------- Bilan de l'équipe de secours (transmission au PC ; la fiche complète reste saisie dans MyDPS)
const BILAN = {
  conscience: { conscient: 'Conscient, orienté', confus: 'Conscient, confus / somnolent', inconscient: 'INCONSCIENT' },
  respiration: { normale: 'Respiration normale', difficile: 'DÉTRESSE RESPIRATOIRE', absente: 'NE RESPIRE PAS' },
  circulation: { rien: 'Pas d\'hémorragie', controlee: 'Hémorragie contrôlée', non_controlee: 'HÉMORRAGIE NON CONTRÔLÉE' },
  params: [['fr', 'FR', '/min'], ['fc', 'FC', '/min'], ['pa', 'PA', ''], ['spo2', 'SpO2', '%'], ['temp', 'T°', '°C'], ['glyc', 'Glycémie', 'g/l'], ['eva', 'Douleur', '/10']],
  gestes: ['PLS', 'RCP / DAE', 'Compression / pansement compressif', 'Garrot', 'Immobilisation', 'Maintien tête / collier', 'Pansement / désinfection', 'Couverture de survie', 'Resucrage', 'Oxygène', 'Froid / glace'],
  demandes: ['Médecin sur place', 'Avis médecin par téléphone', 'Évacuation VPSP', 'Moyen de relevage / brancard', 'Renfort équipe', 'Rapatriement au PC', 'Laissé sur place / reprend la course'],
};
function detresseBilan(b) { return b.conscience === 'inconscient' || ['difficile', 'absente'].includes(b.respiration) || b.circulation === 'non_controlee' || (b.gestes || []).includes('RCP / DAE') || (b.demandes || []).includes('Médecin sur place'); }
function lignesBilan(b) {
  const v = b.victime || {}, p = b.params || {};
  return [
    ['Victime', [v.sexe, v.age && v.age + ' ans', v.dossard && 'dossard ' + v.dossard, v.nom].filter(Boolean).join(' · ')],
    ['Plainte / circonstances', b.plainte],
    ['Fonctions vitales', [BILAN.conscience[b.conscience], BILAN.respiration[b.respiration], BILAN.circulation[b.circulation]].filter(Boolean).join(' · ')],
    ['Paramètres', BILAN.params.filter(([k]) => p[k]).map(([k, l, u]) => `${l} ${p[k]}${u}`).join(' · ')],
    ['Lésions / signes', b.lesions],
    ['Gestes réalisés', (b.gestes || []).join(', ')],
    ['Demande', (b.demandes || []).join(', ')],
    ['Remarques / évolution', b.remarques],
  ].filter(x => x[1]);
}

// ---------- Vocabulaire du dispositif : « signaleur » et « coureur » deviennent les mots choisis
// (bénévole, agent, point d'alerte… / participant, spectateur…). Appliqué à tout le texte affiché.
const VOC = { poste: 'signaleur', participant: 'coureur' };
function pluriel(m) { const w = String(m).split(' '); w[0] = /[sxz]$/i.test(w[0]) ? w[0] : w[0] + 's'; return w.join(' '); }
function vocTexte(t) {
  let o = String(t);
  const maj = (m, x) => m === m.toUpperCase() ? x.toUpperCase() : m[0] === m[0].toUpperCase() ? x[0].toUpperCase() + x.slice(1) : x;
  if (VOC.poste === 'bénévole') o = o.replace(/Bénévole \/ signaleur/g, 'Bénévole').replace(/bénévole \/ signaleur/g, 'bénévole');
  if (VOC.poste !== 'signaleur') o = o.replace(/(?<![\/\w.-])(signaleur)(s?)\b/gi, (m, a, pl) => maj(a, pl ? pluriel(VOC.poste) : VOC.poste));
  if (VOC.participant !== 'coureur') o = o.replace(/(?<![\/\w.-])(coureur|coureuse)(s?)\b/gi, (m, a, pl) => maj(a, pl ? pluriel(VOC.participant) : VOC.participant));
  return o;
}
const VOC_RE = /signaleu|coureu/i;
function vocNoeud(n) {
  if (VOC.poste === 'signaleur' && VOC.participant === 'coureur') return;
  if (n.nodeType === 3) { if (VOC_RE.test(n.nodeValue)) { const v = vocTexte(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; } return; }
  if (n.nodeType !== 1 || n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.tagName === 'TEXTAREA') return;
  for (const at of ['title', 'placeholder', 'aria-label']) { const v = n.getAttribute && n.getAttribute(at); if (v && VOC_RE.test(v)) n.setAttribute(at, vocTexte(v)); }
  const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let x; while ((x = w.nextNode())) {
    if (x.nodeType === 3) { if (VOC_RE.test(x.nodeValue) && !(x.parentNode && /^(SCRIPT|STYLE|TEXTAREA)$/.test(x.parentNode.tagName))) x.nodeValue = vocTexte(x.nodeValue); }
    else for (const at of ['title', 'placeholder', 'aria-label']) { const v = x.getAttribute(at); if (v && VOC_RE.test(v)) x.setAttribute(at, vocTexte(v)); }
  }
}
let vocObs = null;
function definirVocabulaire(v) {
  if (!v) return;
  const p = v.poste || 'signaleur', r = v.participant || 'coureur';
  if (p === VOC.poste && r === VOC.participant) return;
  // mots déjà remplacés à l'écran avec l'ancien vocabulaire : on recharge la page pour repartir du texte d'origine
  if (VOC.poste !== 'signaleur' || VOC.participant !== 'coureur') { location.reload(); return; }
  VOC.poste = p; VOC.participant = r;
  if (!vocObs) {
    vocObs = new MutationObserver(l => { for (const m of l) { if (m.type === 'characterData') vocNoeud(m.target); else m.addedNodes.forEach(vocNoeud); } });
    vocObs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }
  vocNoeud(document.body);
  document.title = vocTexte(document.title);
}
