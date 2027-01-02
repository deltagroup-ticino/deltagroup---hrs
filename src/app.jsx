// ╔══════════════════════════════════════════════════════════════════╗
// ║  DELTAgroup HRS — Rapporto Giornaliero v1.0                     ║
// ║  App per JAS · Impiego HRS Stadio                               ║
// ╚══════════════════════════════════════════════════════════════════╝

const SUPABASE_URL = "https://golheevkvfqcpgovnawj.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdvbGhlZXZrdmZxY3Bnb3ZuYXdqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyNDIwODMsImV4cCI6MjA4OTgxODA4M30.M6S4oxVB112VBj9CZ8ZSFW79Kz7rJGs9tk1qpGhneWI";
const TELEGRAM_BOT_TOKEN = "8669589385:AAGeMup74PCzf6ms7WRHWBK9AMMfVEGdxzw";
const TELEGRAM_CHAT_ID = "8378245455";
const PIN_JAS   = "052026";   // Responsabile impiego
const PIN_ADMIN = "101318";   // Amministratore (sola lettura)
const CHANGELOG_LS_KEY = "deltagroup-hrs-changelog-read-ids";
const HRS_PREFIX = "HRS - Stadio";
const ORANGE = "#f97316";
const ORANGE_DARK = "#ea580c";
const APP_VERSION = "v1.5";

// Ambiente di build: 'prova' = versione di prova servita dal Captiva
// (ramo claude/due-aziende, script ~/nasa-ops/hrs-prova.sh con
// VITE_HRS_ENV=prova). Nell'app ufficiale resta vuoto.
const HRS_ENV = (import.meta.env && import.meta.env.VITE_HRS_ENV) || '';
const IS_PROVA = HRS_ENV === 'prova';
// Quanti giorni indietro cercare i rapporti mancanti (turni pianificati senza rapporto).
const GIORNI_INDIETRO = 30;
// Allegati massimi per sezione del rapporto (foto del lavoro svolto o PDF).
const MAX_FILE_SEZIONE = 5;
// Bucket storage degli allegati di sezione.
const BUCKET_SEZIONI = 'hrs-sezioni';

import { useState, useEffect, useCallback, useRef } from "react";

// ── SUPABASE ──────────────────────────────────────────────────────────────────
let _sb = null;
async function sb() {
  if (_sb) return _sb;
  if (!window.supabase) {
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js';
      s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }
  _sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  return _sb;
}

// ── TELEGRAM ──────────────────────────────────────────────────────────────────
async function sendTelegram(text) {
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text, parse_mode: 'HTML' })
    });
  } catch (e) { console.warn('Telegram:', e); }
}

// ── UTILS ─────────────────────────────────────────────────────────────────────
// Genera un UUID v4 semplice (senza dipendenze esterne).
const generaUuid = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
};
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const yesterdayIso = () => { const d = new Date(); d.setDate(d.getDate()-1); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// Un turno conta per la sua giornata solo se esisteva gia' quando la giornata
// era in corso. I turni che PLAN crea a posteriori — la validazione d'ufficio
// del rapporto HRS li inserisce sul giorno gia' passato, con from_hrs_extra —
// non devono riaprire in HRS una giornata chiusa e gia' rapportata.
// I turni di oggi e dei giorni futuri passano sempre: il collegamento con la
// pianificazione resta attivo in tempo reale.
// Nelle giornate riaperte (sotto) passano anche i turni che l'ufficio scrive
// dopo — i nomi TPS rimessi a posto — ma mai quelli nati dal rapporto stesso.
export const turnoDelGiorno = s => !s || !s.created_at || String(s.created_at).slice(0,10) <= s.date
  || (giornataRiaperta(s.date) && !s.from_hrs_extra);

// ── Giornate riaperte a mano (Paolo, 28.12.2026) ─────────────────────────
// Di regola un rapporto gia' inviato si corregge entro 7 giorni. Queste
// giornate sono fuori termine, ma l'ufficio ha chiesto che JAS le possa
// rifare: finche' stanno in questo elenco, nell'archivio compare il
// bottone "Modifica" anche per loro. Tolte da qui, torna la regola dei
// 7 giorni per tutti.
// 01.01.2027: tutto dicembre 2026. L'ufficio rimette a posto i nomi TPS di
// quei giorni e JAS chiude i rapporti dopo, col metodo di sempre.
const GIORNATE_RIAPERTE = { dal: '2026-12-01', al: '2026-12-31' };
export const giornataRiaperta = (dataIso) => {
  const d = String(dataIso || '');
  return d >= GIORNATE_RIAPERTE.dal && d <= GIORNATE_RIAPERTE.al;
};

// ── Personale interinale (Paolo 07.12.2026) ──────────────────────────────
// In PLAN l'agenzia e' un collaboratore solo (oggi la TPS): i nomi delle
// persone che manda si scrivono sul turno, nel campo "Operatori". Qui ogni
// nome diventa una riga a se': "TPS - Rossi Vasco", con le sue ore e la sua
// area, e il nominativo finisce sul foglio del cliente.
const AGENZIE = [/\bTPS\b/i];
const eAgenzia = nome => AGENZIE.some(r => r.test(nome || ''));
// "TPS (Team Personnel Solution SA)" -> "TPS"
const siglaAgenzia = nome => String(nome||'').split('(')[0].trim() || String(nome||'').trim();
// I nomi scritti sul turno in PLAN. Elenco vuoto = nessun nome indicato:
// la riga resta quella dell'agenzia, come prima.
const operatoriTurno = s => {
  const v = s && s.operatori;
  let arr = Array.isArray(v) ? v : [];
  if (!Array.isArray(v) && typeof v === 'string' && v.trim()) { try { const p = JSON.parse(v); if (Array.isArray(p)) arr = p; } catch(e){} }
  return arr.map(n => String(n||'').trim()).filter(Boolean);
};
// Identita' della riga: per gli interinali il collaboratore di PLAN e' lo
// stesso per tutti, a distinguerli e' il nome scritto sul turno.
const rigaOperatore = (agentId, nome) => `op:${agentId}:${nome}`;
// Telefoni degli operatori (Paolo 07.12.2026): {nome: numero} scritto in
// PLAN sul turno. Serve solo a chiamarli: non entra mai nel rapporto
// (le voci del rapporto si compongono campo per campo, senza telefono).
const telefoniTurno = s => {
  let v = s && s.operatori_tel;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { v = null; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
};

// L'elenco del giorno come lo vede JAS, a partire dai turni di PLAN.
// Fuori dal componente perche' e' solo conti: cosi' si puo' provare.
// Ordine: prima i nostri, poi gli interinali, in fondo il controllo
// accessi; dentro ogni gruppo in ordine alfabetico.
export function righeDelGiorno(turniDb, agMap, ca = new Set(), azServizi = new Map()) {
  // Chi ha piu' turni nel giorno (es. Controllo Accessi 1 + 2, Paolo
  // 07.12.2026) resta su una riga sola, con una fascia per turno: prima
  // il secondo turno spariva e le sue ore restavano fuori dal rapporto.
  const righe=new Map();
  // Prima i turni di sempre, poi il controllo accessi: chi e' pianificato
  // su tutti e due resta in cima, insieme agli altri.
  const turni=(turniDb||[]).filter(turnoDelGiorno)
    .sort((a,b)=>(ca.has(a.service_id)?1:0)-(ca.has(b.service_id)?1:0));
  // In fondo all'elenco prima gli interinali, poi il controllo accessi.
  const rango=r=>r.ca?2:r.agenzia?1:0;
  const aggiungi=(id,s,riga)=>{
    const fascia={inizio:s.start_time?s.start_time.slice(0,5):null,fine:s.end_time?s.end_time.slice(0,5):null};
    // Il reparto arriva dal servizio del turno. Chi ha turni su servizi di
    // reparti diversi (stadio + controllo accessi) si vede in tutt'e due.
    const rep=azServizi.get(s.service_id)||null;
    const r=righe.get(id);
    if(!r){righe.set(id,{...riga,id,extra:false,ca:ca.has(s.service_id),reparti:rep?[rep]:[],fasce:[fascia]});return;}
    if(rep&&!r.reparti.includes(rep))r.reparti.push(rep);
    if(!r.telefono&&riga.telefono)r.telefono=riga.telefono;
    // Stesso orario due volte (nome ripetuto sul turno): resta una fascia.
    if(!r.fasce.some(f=>f.inizio===fascia.inizio&&f.fine===fascia.fine))r.fasce.push(fascia);
  };
  turni.forEach(s=>{
    const ag=agMap[s.agent_id];
    if(!ag)return;
    // Interinali: una riga per ogni nome scritto sul turno in PLAN.
    const ops=eAgenzia(ag.name)?operatoriTurno(s):[];
    if(ops.length){
      const sigla=siglaAgenzia(ag.name);
      ops.forEach(op=>{
        const nome=`${sigla} - ${op}`;
        const tel=String(telefoniTurno(s)[op]||'').trim();
        aggiungi(rigaOperatore(ag.id,nome),s,{nome,agenteId:ag.id,agenzia:true,...(tel?{telefono:tel}:{})});
      });
      return;
    }
    // Agenzia senza nomi indicati: resta la riga dell'agenzia, come prima.
    aggiungi(ag.id,s,{nome:ag.name,agenzia:eAgenzia(ag.name)});
  });
  return [...righe.values()].map(r=>{
    r.fasce.sort((a,b)=>String(a.inizio||'').localeCompare(String(b.inizio||'')));
    // Il "piano" della riga va dall'inizio della prima fascia alla fine dell'ultima.
    return{...r,shift_inizio:r.fasce[0].inizio,shift_fine:r.fasce[r.fasce.length-1].fine};
  }).sort((a,b)=>rango(a)-rango(b)||a.nome.localeCompare(b.nome,'it'));
}
// Come si scrive il piano di una riga: "06:30–12:30 · 12:30–18:00".
export const pianoRiga=r=>(r.fasce&&r.fasce.length>1?r.fasce:[{inizio:r.shift_inizio,fine:r.shift_fine}]).map(f=>`${f.inizio}–${f.fine}`).join(' · ');
// Valori di partenza della riga: una fascia per turno di PLAN.
export function datiIniziali(r) {
  if(r.fasce&&r.fasce.length>1)
    // La pausa di 30 minuti di sempre sta sulla prima fascia, una volta sola.
    return{segmenti:r.fasce.map((f,i)=>({area:null,inizio:f.inizio||'07:00',fine:f.fine||'17:00',pausa:i===0?'30':'0'})),nota:''};
  return{inizio:r.shift_inizio||'07:00',fine:r.shift_fine||'17:00',pausa:'30'};
}
// La riga a cui appartiene una voce di rapporto gia' salvata.
export function chiaveRigaEntry(e, agMap) {
  const a = agMap && agMap[e.agent_id];
  return (a && eAgenzia(a.name)) ? rigaOperatore(e.agent_id, e.agent_name) : e.agent_id;
}
const fmtDateLong = iso => { if (!iso) return ''; const d = new Date(iso+'T12:00:00'); const DN=['Dom','Lun','Mar','Mer','Gio','Ven','Sab'],MN=['Gen','Feb','Mar','Apr','Mag','Giu','Lug','Ago','Set','Ott','Nov','Dic']; return `${DN[d.getDay()]} ${d.getDate()} ${MN[d.getMonth()]} ${d.getFullYear()}`; };
const fmtDateShort = iso => { if (!iso) return ''; const [y,m,d] = iso.split('-'); return `${d}/${m}/${y}`; };
const fmtTime = t => { if (!t) return '—'; const ts = String(t); return ts.length >= 5 ? ts.slice(0,5) : ts; };
const calcOre = (inizio, fine, pausa) => { if (!inizio||!fine) return 0; const [ih,im]=inizio.split(':').map(Number),[fh,fm]=fine.split(':').map(Number); const min=(fh*60+fm)-(ih*60+im)-(parseInt(pausa)||0); return Math.max(0,Math.round(min/60*100)/100); };
// Restituisce sempre un array di segmenti da `dati` di un collaboratore.
// Supporta il formato vecchio (area/inizio/fine/pausa a livello top) e il nuovo (segmenti: [...]).
const getSegmenti = d => {
  if (!d) return [];
  if (Array.isArray(d.segmenti) && d.segmenti.length > 0) return d.segmenti;
  if (d.area) return [{area:d.area, inizio:d.inizio, fine:d.fine, pausa:d.pausa}];
  return [];
};
const oreTotDati = d => getSegmenti(d).filter(s=>s.area!=='ASS').reduce((t,s)=>t+calcOre(s.inizio,s.fine,s.pausa),0);
const getMonday = () => { const d=new Date(),day=d.getDay(),diff=d.getDate()-day+(day===0?-6:1); d.setDate(diff);d.setHours(0,0,0,0);return d; };
const MONTH_NAMES = ['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];
const DAY_SHORT = ['Dom','Lun','Mar','Mer','Gio','Ven','Sab'];
const MON_SHORT = ['Gen','Feb','Mar','Apr','Mag','Giu','Lug','Ago','Set','Ott','Nov','Dic'];

// ── SISTEMA ICONE SVG (solo UI, coerente con DELTAgroup PLAN) ────────────────
// I paths sono componibili come figli di <svg viewBox="0 0 24 24"> con
// stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
// strokeLinejoin="round" fill="none". Il colore eredita da currentColor.
const ICON_PATHS = {
  phone:     '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  copy:      '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  // Navigazione
  oggi:      '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 12h6"/><path d="M9 15h6"/><path d="M9 18h4"/>',
  calendar:  '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3 10h18"/><path d="M8 14h2"/><path d="M14 14h2"/>',
  archive:   '<path d="M4 7h16v13H4z"/><path d="M3 4h18v3H3z"/><path d="M9 11h6"/>',
  stats:     '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  // Aree operative
  flag:      '<path d="M5 21V4"/><path d="M5 5h11l-2 4 2 4H5"/>',
  stadium:   '<path d="M4 20V8"/><path d="M20 20V8"/><path d="M2 20h20"/><path d="M6 8c2-4 10-4 12 0"/><path d="M8 12h8"/><path d="M8 16h8"/>',
  basketball:'<circle cx="12" cy="12" r="9"/><path d="M3.5 10h17"/><path d="M3.5 14h17"/><path d="M10 3.5c3 3 3 14 0 17"/><path d="M14 3.5c-3 3-3 14 0 17"/>',
  badge:     '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16.5c.6-1.6 1.7-2.5 3-2.5s2.4.9 3 2.5"/><path d="M15 10h4"/><path d="M15 13.5h4"/>',
  fence:     '<path d="M4 8h16v7H4z"/><path d="m6 8 4 7"/><path d="m12 8 4 7"/><path d="M6 15v5"/><path d="M18 15v5"/>',
  box:       '<path d="M4 7 12 3l8 4v10l-8 4-8-4z"/><path d="m4 7 8 4 8-4"/><path d="M12 11v10"/>',
  userMinus: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19c.8-3.2 2.8-5 5.5-5 2.2 0 4 1.1 5 3"/><path d="M16 15h5"/>',
  user:      '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
  panel:     '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 4v16"/><path d="M4 12h16"/>',
  wrench:    '<path d="M14 6a4 4 0 0 0-5 5L4 16l4 4 5-5a4 4 0 0 0 5-5l-3 3-4-4z"/>',
  // Azioni
  share:     '<circle cx="18" cy="5" r="2"/><circle cx="6" cy="12" r="2"/><circle cx="18" cy="19" r="2"/><path d="m8 11 8-5"/><path d="m8 13 8 5"/>',
  tasks:     '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 8h6"/><path d="M9 12h6"/><path d="M9 16h4"/>',
  edit:      '<path d="M4 20h4l11-11-4-4L4 16z"/><path d="m13 7 4 4"/>',
  check:     '<path d="m5 12 4 4L19 6"/>',
  chevronRight:'<path d="m9 18 6-6-6-6"/>',
  checkCircle:'<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
  alertTriangle:'<path d="M12 4 21 20H3z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  clock:     '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  plus:      '<path d="M12 5v14"/><path d="M5 12h14"/>',
  trash:     '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M7 7l1 13h8l1-13"/><path d="M10 11v5"/><path d="M14 11v5"/>',
  download:  '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
  search:    '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>',
  history:   '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v6h6"/><path d="M12 7v5l3 2"/>',
  empty:     '<path d="M3 13h5l2 3h4l2-3h5"/><path d="M6 5h12l3 8v6H3v-6z"/>',
  mic:       '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 12a7 7 0 0 0 14 0"/><path d="M12 19v3"/>',
};
function Icon({ name, size=18, style={} }) {
  const paths = ICON_PATHS[name];
  if (!paths) return null;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size}
      fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round"
      style={{ flexShrink:0, display:'inline-block', verticalAlign:'middle', ...style }}
      dangerouslySetInnerHTML={{ __html: paths }}/>
  );
}

// ── DETTATURA VOCALE (Web Speech API) ────────────────────────────────────────
// Wrapper riutilizzabile: pulsante microfono che aggiunge testo dettato a una
// textarea. Ottimizzato per Android Chrome (JAS lo usa). Su browser senza
// SpeechRecognition (Safari iOS < 14.5, Firefox mobile, ecc.) il pulsante
// resta nascosto e la textarea funziona come sempre.
function MicButton({ onAppendText, size = 32, style = {}, lang = 'it-IT' }) {
  const [recording, setRecording] = useState(false);
  const recRef = useRef(null);
  const wantRunningRef = useRef(false);
  const supported = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  useEffect(() => () => { // cleanup su unmount
    wantRunningRef.current = false;
    if (recRef.current) { try { recRef.current.stop(); } catch {} recRef.current = null; }
  }, []);
  if (!supported) return null;

  const start = () => {
    try {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      const rec = new SR();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (event) => {
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
        }
        if (finalText) onAppendText(finalText.trim());
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          wantRunningRef.current = false;
          setRecording(false);
          alert('Permesso microfono negato. Vai nelle impostazioni del browser e autorizza il microfono per questa app.');
        }
      };
      rec.onend = () => {
        // Il browser interrompe dopo qualche pausa: se stiamo ancora dettando,
        // riavvia in automatico per una sessione fluida.
        if (wantRunningRef.current) {
          try { rec.start(); } catch { setRecording(false); wantRunningRef.current = false; }
        } else {
          setRecording(false);
        }
      };
      recRef.current = rec;
      wantRunningRef.current = true;
      rec.start();
      setRecording(true);
    } catch (e) {
      console.error('Speech start:', e);
      alert('Impossibile avviare la dettatura. Riprova.');
    }
  };
  const stop = () => {
    wantRunningRef.current = false;
    if (recRef.current) { try { recRef.current.stop(); } catch {} }
    setRecording(false);
  };

  return (
    <button type="button" onClick={recording ? stop : start}
      title={recording ? 'Ferma dettatura' : 'Detta con la voce'}
      style={{
        width: size, height: size, borderRadius: '50%', border: 'none',
        background: recording ? '#dc2626' : 'rgba(255,255,255,0.9)',
        color: recording ? '#fff' : '#374151',
        cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0, padding: 0, boxShadow: '0 1px 3px rgba(0,0,0,0.12)',
        animation: recording ? 'micPulse 1.4s ease-in-out infinite' : 'none',
        ...style
      }}>
      <Icon name="mic" size={Math.round(size * 0.55)} />
    </button>
  );
}

// ── AREE ──────────────────────────────────────────────────────────────────────
// Aree "vive" — selezionabili per NUOVI rapporti.
// NB: `emoji` mantenuto perche' usato nella generazione PDF (jsPDF).
//     `icon` e' il nome dell'icona SVG da usare nella UI.
const AREE_FISSE = [
  { id:'T2', label:'T2', nome:'Tappa 2',           emoji:'🏁', icon:'flag',      bg:'#db2777', light:'#fdf2f8', border:'#fbcfe8' },
  { id:'T3', label:'T3', nome:'Tappa 3',           emoji:'🚩', icon:'flag',      bg:'#4f46e5', light:'#eef2ff', border:'#c7d2fe' },
  { id:'AS', label:'AS', nome:'Arena Sportiva',   emoji:'🏟️', icon:'stadium',    bg:'#2563eb', light:'#eff6ff', border:'#bfdbfe' },
  { id:'PS', label:'PS', nome:'Palazzetto Sport',  emoji:'🏀', icon:'basketball',bg:'#16a34a', light:'#f0fdf4', border:'#bbf7d0' },
  { id:'SF', label:'SF', nome:'Serfontana',        emoji:'🏬', icon:'flag',      bg:'#0f766e', light:'#f0fdfa', border:'#99f6e4', dal:'2027-01-01' },
  // Le altre aree di Serfontana (Paolo 01.01.2027). Il codice comincia sempre
  // per «SF_»: e' cosi' che si riconosce il cantiere.
  { id:'SF_AC', label:'AC', nome:'Altro Cliente (vedere bollettini)', emoji:'👤', icon:'user', bg:'#0d9488', light:'#f0fdfa', border:'#99f6e4', dal:'2027-01-01' },
  { id:'SF_CA', label:'CA', nome:'Controllo accessi', emoji:'🎫', icon:'badge',     bg:'#65a30d', light:'#f7fee7', border:'#d9f99d', dal:'2027-01-01' },
  { id:'SF_SO', label:'Sorv.', nome:'Sorveglianza', emoji:'👁', icon:'badge',     bg:'#4f46e5', light:'#eef2ff', border:'#c7d2fe', dal:'2027-01-01' },
  { id:'SF_TR', label:'Traffico', nome:'Traffico',    emoji:'🚧', icon:'flag',      bg:'#ea580c', light:'#fff7ed', border:'#fed7aa', dal:'2027-01-01' },
  { id:'CA', label:'CA', nome:'Controllo accessi', emoji:'🎫', icon:'badge',     bg:'#65a30d', light:'#f7fee7', border:'#d9f99d' },
  // Le stesse zone dello Stadio quando ci lavora DELTA (Paolo 02.01.2027): la
  // ditta la decide il turno di PLAN, non la zona. Codice «D_» = ore DELTA.
  { id:'D_T2', label:'T2', nome:'Tappa 2',          emoji:'🏁', icon:'flag',      bg:'#db2777', light:'#fdf2f8', border:'#fbcfe8', dal:'2027-01-01' },
  { id:'D_T3', label:'T3', nome:'Tappa 3',          emoji:'🚩', icon:'flag',      bg:'#4f46e5', light:'#eef2ff', border:'#c7d2fe', dal:'2027-01-01' },
  { id:'D_AS', label:'AS', nome:'Arena Sportiva',   emoji:'🏟️', icon:'stadium',   bg:'#2563eb', light:'#eff6ff', border:'#bfdbfe', dal:'2027-01-01' },
  { id:'D_PS', label:'PS', nome:'Palazzetto Sport', emoji:'🏀', icon:'basketball',bg:'#16a34a', light:'#f0fdf4', border:'#bbf7d0', dal:'2027-01-01' },
  { id:'FB', label:'FB', nome:'Fenceboxes',        emoji:'🚧', icon:'fence',     bg:'#7c3aed', light:'#f5f3ff', border:'#ddd6fe' },
  { id:'LO', label:'LO', nome:'Logistica',         emoji:'📦', icon:'box',       bg:'#0891b2', light:'#ecfeff', border:'#a5f3fc' },
  { id:'AC', label:'Altro Cliente (vedere bollettini)', nome:'Altro Cliente (vedere bollettini)', emoji:'👤', icon:'user', bg:'#0d9488', light:'#f0fdfa', border:'#99f6e4' },
  { id:'ASS',label:'⛔', nome:'Assente',            emoji:'⛔', icon:'userMinus', bg:'#dc2626', light:'#fef2f2', border:'#fecaca' },
];
// Aree "storiche" (deprecate) — NON selezionabili, ma servono per visualizzare rapporti passati.
const AREE_LEGACY = [
  { id:'GF', label:'GF', nome:'Glassfloor',        emoji:'🪟', icon:'panel',     bg:'#94a3b8', light:'#f1f5f9', border:'#cbd5e1', legacy:true },
];
const AREE_TUTTE = [...AREE_FISSE, ...AREE_LEGACY];
const LS_BASE = { label:'LS', nome:'Lavori Speciali', emoji:'🔧', icon:'wrench', bg:'#f59e0b', light:'#fffbeb', border:'#fcd34d' };

// ── LE DUE AZIENDE (dal 01.01.2027) ──────────────────────────────────────────
// Dal 2027 il lavoro in HRS si divide fra BELOEDIL e DELTAgroup. L'azienda la
// decide il TURNO di PLAN: chi e' pianificato per DELTA resta in DELTA in
// qualunque zona lavori (Paolo 02.01.2027). Per questo le zone usate da tutt'e
// due hanno un codice per azienda (T2 = BELOEDIL, D_T2 = DELTA). Fino al 31.12.2026 l'app resta com'e' sempre
// stata: la divisione non si vede.
const DATA_DUE_AZIENDE = '2027-01-01';
// Vale anche nella versione di prova: dicembre si chiude col metodo di prima.
export const dueAziende = (dataIso) => String(dataIso || '') >= DATA_DUE_AZIENDE;
export const AZIENDE = [
  // `tema` e' il colore dell'ambiente: tinge l'intestazione dell'app, cosi'
  // JAS vede a colpo d'occhio in quale delle due aziende sta lavorando.
  { id:'BEL', nome:'BELOEDIL',   ragione:'Beloedil SA',                       sotto:'6815 Melide',               tema:'#0284c7', temaScuro:'#075985', bg:'#0284c7', light:'#f0f9ff', border:'#bae6fd', rgb:[2,132,199] },
  { id:'DEL', nome:'DELTAgroup', ragione:'DELTAgroup Security & Services AG', sotto:'Filiale Ticino', tema:'#c41230', temaScuro:'#8f0d23',   bg:'#c41230', light:'#fef2f2', border:'#fecaca', rgb:[196,18,48] },
];
const AZIENDA_DI_AREA = { T2:'BEL', T3:'BEL', AS:'BEL', PS:'BEL', SF:'BEL', GF:'BEL', AC:'BEL', SF_AC:'BEL',
  CA:'DEL', FB:'DEL', LO:'DEL', D_T2:'DEL', D_T3:'DEL', D_AS:'DEL', D_PS:'DEL', SF_CA:'DEL', SF_SO:'DEL', SF_TR:'DEL' };
// I Lavori Speciali (LS_*) sono di BELOEDIL. "Assente" (ASS) non e' lavoro:
// resta fuori dalle due sezioni e dai due rapporti.
export const aziendaDiArea = (areaId) => {
  const id = String(areaId || '');
  if (!id || id === 'ASS') return null;
  if (id.startsWith('LS_')) return 'BEL';
  return AZIENDA_DI_AREA[id] || 'DEL';
};
const azienda = (id) => AZIENDE.find(a => a.id === id) || AZIENDE[1];

// ── I MONDI (Paolo 01.01.2027) ───────────────────────────────────────────────
// Dentro ogni azienda ci sono due cantieri: Stadio e Serfontana. Un mondo =
// azienda + cantiere, e ogni mondo ha la sua gente, le sue aree e il suo
// rapporto, sulla carta intestata della sua azienda.
export const MONDI = [
  { id:'BEL_ST', az:'BEL', cantiere:'Stadio' },
  { id:'BEL_SF', az:'BEL', cantiere:'Serfontana' },
  { id:'DEL_ST', az:'DEL', cantiere:'Stadio' },
  { id:'DEL_SF', az:'DEL', cantiere:'Serfontana' },
];
const mondo = (id) => MONDI.find(m => m.id === id) || null;
const aziendaDiMondo = (id) => azienda(mondo(id)?.az || 'BEL');
const nomeMondo = (id) => mondo(id) ? `${aziendaDiMondo(id).nome} ${mondo(id).cantiere}` : '';
// I lavori speciali creati a Serfontana hanno il codice «LS_SF_…».
const areaSerfontana = (areaId) => /^(SF$|SF_|LS_SF_)/.test(String(areaId || ''));
export const mondoDiArea = (areaId) => {
  const az = aziendaDiArea(areaId);
  return az ? `${az}_${areaSerfontana(areaId) ? 'SF' : 'ST'}` : null;
};
// Nome dell'area negli elenchi dove i cantieri stanno insieme.
const nomeAreaEsteso = (area) => String(area.id).startsWith('D_') ? `${area.nome} · DELTA` : areaSerfontana(area.id) && area.id !== 'SF' ? `${area.nome} · Serfontana` : area.nome;
// Le aree che si possono scegliere quel giorno (Serfontana c'e' dal 2027).
export const areeDelGiorno = (dataIso) => AREE_FISSE.filter(a => !a.dal || dueAziende(dataIso));

// ── SERVIZI DI PLAN (Paolo 31.12.2026) ───────────────────────────────────────
// La societa' la dice il NOME del servizio: «Lavori Accessori» = BELOEDIL,
// tutto il resto (controllo accessi, logistica…) = DELTAgroup. Stadio e
// Serfontana hanno servizi di tutt'e due: dal cantiere non si capisce.
// STESSA REGOLA in PLAN (_tipoServizioHrs, _tipoAreaHrs): cambiarle insieme.
export const tipoServizio = (nome) => {
  const n = String(nome || '').toLowerCase();
  if (!/\bhrs\b/.test(n)) return null;
  if (/lavori\s+accessori|beloedil/.test(n)) return /serfontana/.test(n) ? 'SF' : /glassfloor/.test(n) ? 'GF' : 'ST';
  if (/serfontana/.test(n)) return 'SD';   // traffico, sorveglianza, accessi… a Serfontana: DELTA
  if (/controllo\s*accessi/.test(n)) return 'CA';
  if (/logistica/.test(n)) return 'LO';
  return 'ALTRO';
};
export const aziendaDiServizio = (nomeServizio) => {
  const t = tipoServizio(nomeServizio);
  return !t ? null : ['ST','GF','SF'].includes(t) ? 'BEL' : 'DEL';
};
export const mondoDiServizio = (nomeServizio) => {
  const az = aziendaDiServizio(nomeServizio);
  return az ? `${az}_${['SF','SD'].includes(tipoServizio(nomeServizio)) ? 'SF' : 'ST'}` : null;
};
// Su quale servizio di PLAN va il turno di chi JAS mette in un'area. Prima del
// 2027 tutto tranne il controllo accessi stava sullo Stadio.
export const servizioDiArea = (area, dataIso, servizi) => {
  const a = String(area || '');
  const v = ['CA','SF','GF'].includes(a) ? a
    : a.startsWith('D_') ? 'CA'
    : a === 'SF_AC' || a.startsWith('LS_SF_') ? 'SF'
    : a.startsWith('SF_') ? 'SD'
    : String(dataIso) >= DATA_DUE_AZIENDE && ['LO','FB'].includes(a) ? 'LO' : 'ST';
  const parola = { SF_CA:/access/i, SF_SO:/sorveg/i, SF_TR:/traffic/i }[a];
  const peso = x => parola && parola.test(x.name) ? 0 : 1;
  return [...(servizi || [])].filter(x => tipoServizio(x.name) === v).sort((x,y) => peso(x)-peso(y) || x.name.localeCompare(y.name))[0] || null;
};
// Le ore vanno alla societa' del cantiere, non della persona: chi lavora per
// tutt'e due (JAS: logistica DELTA e cantiere BELOEDIL) sta in tutt'e due i
// reparti, e in ciascun rapporto ci sono solo le ore di quel reparto. Finche'
// non e' assegnato, o se e' assente, vale il servizio su cui PLAN l'ha messo.
export const inReparto = (reparti, segmenti, ambiente) => {
  const rep = reparti || [], seg = segmenti || [];
  const az = seg.map(s => mondoDiArea(s.area)).filter(Boolean);
  if (az.includes(ambiente)) return true;
  if (az.length) return rep.length > 1 && rep.includes(ambiente) && !seg.some(s => s.area === 'ASS');
  return !rep.length || rep.includes(ambiente);
};
export const daAssegnareIn = (segmenti, ambiente) => {
  const seg = (segmenti || []).filter(s => s.area);
  if (!seg.length) return true;
  return !!ambiente && !seg.some(s => s.area === 'ASS' || mondoDiArea(s.area) === ambiente);
};
// La ditta la decide il turno di PLAN (Paolo 02.01.2027): una zona dello Stadio
// segnata con l'altra ditta (bozza vecchia, rapporto gia' salvato) torna su
// quella della persona. Chi e' pianificato per tutt'e due resta com'e'.
export const zonaDellaDitta = (area, reparti) => {
  const az = [...new Set((reparti || []).map(m => mondo(m)?.az).filter(Boolean))];
  if (az.length !== 1) return area;
  if (az[0] === 'DEL' && ['T2','T3','AS','PS'].includes(area)) return `D_${area}`;
  if (az[0] === 'BEL' && /^D_(T2|T3|AS|PS)$/.test(String(area || ''))) return area.slice(2);
  return area;
};
export const zoneDellaDitta = (agenti, dati) => {
  let nuovi = null;
  (agenti || []).forEach(a => {
    const d = (dati || {})[a.id]; if (!d) return;
    const area = zonaDellaDitta(d.area, a.reparti);
    const segmenti = Array.isArray(d.segmenti) ? d.segmenti.map(x => { const z = zonaDellaDitta(x.area, a.reparti); return z === x.area ? x : { ...x, area:z }; }) : d.segmenti;
    if (area !== d.area || (segmenti || []).some((x, i) => x !== d.segmenti[i])) (nuovi ||= { ...dati })[a.id] = { ...d, area, segmenti };
  });
  return nuovi || dati;
};
// Le aree di un'azienda, nell'ordine in cui sono scritte. `conAssenti` serve
// al rapporto: gli assenti vanno in tutt'e due i PDF (non fanno ore, ma il
// cliente deve vederli), mentre nell'elenco della giornata stanno in fondo,
// fuori dalle due sezioni.
// Quello che si vede in un reparto: la roba sua, piu' quella che il reparto
// non ce l'ha scritto — le pendenze vecchie (prima del 2027 il reparto non
// esisteva) e le novita' che riguardano tutt'e due le aziende.
export function delReparto(lista, ambiente) {
  if (!ambiente) return lista || [];
  return (lista || []).filter(p => !p || !p.azienda || p.azienda === ambiente);
}

export function areeDiMondo(aree, mondoId, conAssenti = false) {
  return (aree || []).filter(a => (conAssenti && a.id === 'ASS') || mondoDiArea(a.id) === mondoId);
}

// I lavori speciali scritti in un rapporto gia' salvato: codice e nome come
// sono nel database, cosi' le loro righe si ritrovano.
export function lavorazioniSalvate(righe) {
  const l = new Map();
  (righe || []).forEach(e => { if (e.area?.startsWith('LS_') && !l.get(e.area)) l.set(e.area, e.lavorazione_nome || ''); });
  return [...l].map(([area, nome]) => ({ id:area.slice(3), nome:nome || 'Lavori Speciali' }));
}

// Le persone di un rapporto gia' salvato, ognuna con tutte le sue fasce. Gli
// interinali hanno in comune il collaboratore di PLAN: li distingue il nome.
export function personeSalvate(entries, mondiDi = () => []) {
  const persone = new Map(), dati = {};
  (entries || []).forEach(e => {
    const key = e.agent_id ? `${e.agent_id}|${e.agent_name}` : `x_${e.id}`;
    if (!persone.has(key)) { persone.set(key, { id:key, nome:e.agent_name, reparti:mondiDi(e) }); dati[key] = { segmenti:[], nota:'' }; }
    dati[key].segmenti.push({ area:e.area, inizio:e.inizio, fine:e.fine, pausa:e.pausa });
    if (e.nota && !dati[key].nota) dati[key].nota = e.nota;
  });
  Object.values(dati).forEach(d => d.segmenti.sort((a,b) => String(a.inizio||'').localeCompare(String(b.inizio||''))));
  return { agenti:[...persone.values()], dati };
}

// In quale mondo era pianificato chi risulta assente: la riga dell'assenza non
// lo dice, lo dice il turno di PLAN di quel giorno. Nessun turno = nessun mondo
// (e allora si mostra dappertutto, meglio che perderlo).
export function mondiDaTurni(turni, servizi) {
  const nomi = new Map((servizi || []).map(x => [x.id, x.name]));
  return (data, e) => {
    const suoi = (turni || []).filter(t => t.date === data && t.agent_id === e.agent_id);
    const col = suoi.filter(t => operatoriTurno(t).some(op => String(e.agent_name || '').endsWith(`- ${op}`)));
    return [...new Set((col.length ? col : suoi).map(t => mondoDiServizio(nomi.get(t.service_id))).filter(Boolean))];
  };
}
async function leggiMondi(c, dal, al) {
  const { data: servizi } = await c.from('services').select('id,name').ilike('name', '%HRS%');
  const ids = (servizi || []).map(x => x.id);
  if (!ids.length) return () => [];
  const { data: turni } = await c.from('shifts').select('*').gte('date', dal).lte('date', al).in('service_id', ids);
  return mondiDaTurni(turni, servizi);
}

// ── FRASE DEL GIORNO ─────────────────────────────────────────────────────────
// Stesso pool e stessa logica di rotazione di PLAN, cosi' HRS e PLAN mostrano
// la STESSA frase nello stesso giorno. Override eventuale via tabella
// daily_phrase (gestita da PLAN, HRS solo legge). Read-only.
const QUOTE_EPOCH = new Date('2026-04-30T00:00:00.000Z');
const QUOTES = [
  ["Chi sa non parla. Chi parla non sa.","Lao Tzu"],
  ["Concentrati sul momento presente. Non perderti nel passato o nel futuro.","Marco Aurelio"],
  ["Chi vuole fare trova i modi, chi non vuole fare trova le scuse.","Proverbio"],
  ["Da soli possiamo fare così poco; insieme possiamo fare così tanto.","Helen Keller"],
  ["Hai potere sulla tua mente, non sugli eventi esterni. Realizza questo e troverai la forza.","Marco Aurelio"],
  ["Una vita senza esame non merita di essere vissuta.","Socrate"],
  ["Il meglio del meglio non è vincere cento battaglie, ma sottomettere il nemico senza combattere.","Sun Tzu"],
  ["La guerra è una serie di catastrofi che portano alla vittoria.","Napoleone Bonaparte"],
  ["Impara a volere ciò che hai.","Seneca"],
  ["Agisci con vigore e senza esitazione, ovunque la ragione ti conduca.","Marco Aurelio"],
  ["Il successo è la somma di piccoli sforzi ripetuti giorno dopo giorno.","Robert Collier"],
  ["Impossibile è solo una grande parola usata da persone piccole.","Muhammad Ali"],
  ["Non rimandare a domani quello che puoi fare oggi.","Benjamin Franklin"],
  ["Se non riesci più a correre per la vittoria, non è necessario correre affatto.","Ayrton Senna"],
  ["La nostra gloria più grande non è nel non cadere mai, ma nel rialzarci ogni volta che cadiamo.","Confucio"],
  ["Conosci te stesso.","Socrate"],
  ["Conosci i tuoi limiti e potrai spingerti oltre.","Lao Tzu"],
  ["Innovare significa dire no a mille cose.","Steve Jobs"],
  ["Non fare nulla che non sia utile.","Miyamoto Musashi"],
  ["La fortuna aiuta gli animi audaci.","Seneca"],
  ["La qualità della tua vita è determinata dalla qualità dei tuoi pensieri.","Marco Aurelio"],
  ["Cerca prima di essere un uomo di valore, poi cerca il successo.","Epitteto"],
  ["La vita ci chiede sempre e solo una cosa: essere all'altezza del momento.","Viktor Frankl"],
  ["Tra stimolo e risposta c'è uno spazio. In quello spazio sta il nostro potere di scegliere.","Viktor Frankl"],
  ["Sbagliare è umano, perseverare nell'errore è diabolico.","Seneca"],
  ["Sopporta e astieniti.","Epitteto"],
  ["È una grande abilità sapere quando fermarsi.","Seneca"],
  ["La nostra paura più grande non è di essere inadeguati, ma di essere potenti oltre ogni misura.","Nelson Mandela"],
  ["Conosci gli altri ed avrai la saggezza. Conosci te stesso ed avrai l'illuminazione.","Lao Tzu"],
  ["Il campione non è quello che non cade mai, ma quello che si rialza sempre.","Muhammad Ali"],
  ["La logica ti porterà da A a B. L'immaginazione ti porterà ovunque.","Albert Einstein"],
  ["Vivi come se dovessi morire domani. Impara come se dovessi vivere per sempre.","Mahatma Gandhi"],
  ["I guerrieri vittoriosi prima vincono e poi vanno in guerra.","Sun Tzu"],
  ["Il talento fa vincere le partite, ma il lavoro di squadra fa vincere i campionati.","Michael Jordan"],
  ["Scegli un lavoro che ami e non lavorerai un solo giorno della tua vita.","Confucio"],
  ["Le grandi cose negli affari non sono mai fatte da una sola persona; sono fatte da un team.","Steve Jobs"],
  ["Con ordine, affronta il disordine; con calma, l'irruenza.","Sun Tzu"],
  ["Impossibile è una parola che si trova solo nel dizionario degli sciocchi.","Napoleone Bonaparte"],
  ["Cerchiamo tutti di essere i leader che vorremmo avere.","Simon Sinek"],
  ["L'educazione è l'arma più potente che puoi usare per cambiare il mondo.","Nelson Mandela"],
  ["Puoi essere un grande giocatore solo se sei disposto a fare le cose che i mediocri non vogliono fare.","Kobe Bryant"],
  ["Se non è giusto, non farlo; se non è vero, non dirlo.","Marco Aurelio"],
  ["La differenza tra il possibile e l'impossibile sta nella determinazione.","Tommy Lasorda"],
  ["Il prezzo della grandezza è la responsabilità.","Winston Churchill"],
  ["Allenati come se non avessi mai vinto. Gareggia come se non avessi mai perso.","Kobe Bryant"],
  ["Essere un campione non è qualcosa che si indossa. È qualcosa che si vive.","Kobe Bryant"],
  ["Chi ha un perché per cui vivere può sopportare quasi qualsiasi come.","Viktor Frankl"],
  ["Chi impara ma non pensa è perduto. Chi pensa ma non impara è in pericolo.","Confucio"],
  ["La debolezza non può mai perdonare. Il perdono è l'attributo dei forti.","Mahatma Gandhi"],
  ["Tutti possono vedere le mie tattiche, nessuno può conoscere la mia strategia.","Sun Tzu"],
  ["Pensa con leggerezza di te stesso, pensa profondamente al mondo.","Miyamoto Musashi"],
  ["Non perdere mai. O vinci, o impari.","Nelson Mandela"],
  ["Chi vince sé stesso è veramente forte.","Lao Tzu"],
  ["Educare la mente senza educare il cuore non è affatto educazione.","Aristotele"],
  ["Il dolore è inevitabile. La sofferenza è una scelta.","Buddha"],
  ["Non vi è nulla di più orribile della vittoria, eccetto la sconfitta.","Arthur Wellesley"],
  ["Non importa quante volte cadi, ma quante volte ti rialzi.","Vince Lombardi"],
  ["Il successo non è definitivo, il fallimento non è fatale: è il coraggio di continuare che conta.","Winston Churchill"],
  ["La forza non viene dalla vittoria. Le lotte sviluppano i tuoi punti di forza.","Arnold Schwarzenegger"],
  ["Il silenzio è una fonte di grande forza.","Lao Tzu"],
  ["Chi vuole combattere deve prima calcolare i costi.","Sun Tzu"],
  ["Quando non possiamo più cambiare una situazione, siamo sfidati a cambiare noi stessi.","Viktor Frankl"],
  ["Il servizio agli altri è il prezzo che paghi per stare su questa terra.","Muhammad Ali"],
  ["Non smettere mai di fare domande.","Albert Einstein"],
  ["Agisci senza aspettative, guida senza dominare.","Lao Tzu"],
  ["Accetta le cose come sono. Non come vorresti che fossero.","Miyamoto Musashi"],
  ["Essere amato profondamente ti dà forza; amare profondamente ti dà coraggio.","Lao Tzu"],
  ["Aspettati il meglio da te stesso.","Michael Jordan"],
  ["Tutto scorre, nulla rimane.","Eraclito"],
  ["Se conosci il nemico e te stesso, la tua vittoria è sicura.","Sun Tzu"],
  ["Il leone usa tutta la sua forza anche per uccidere un coniglio.","Sun Tzu"],
  ["L'arte della guerra è di vitale importanza per lo Stato.","Sun Tzu"],
  ["Nessuno ci salva tranne noi stessi.","Buddha"],
  ["La vittoria non è tutto, ma voler vincere lo è.","Vince Lombardi"],
  ["In modo gentile puoi scuotere il mondo.","Mahatma Gandhi"],
  ["Tutto è degli altri, solo il tempo è nostro.","Seneca"],
  ["Cadere è umano, rialzarsi è eroico.","Proverbio"],
  ["L'uomo superiore è esigente con sé stesso; l'uomo mediocre è esigente con gli altri.","Confucio"],
  ["Sembra sempre impossibile finché non è fatto.","Nelson Mandela"],
  ["Non basta correre, bisogna partire in tempo.","François Rabelais"],
  ["Sii come la roccia contro cui le onde si infrangono: tiene duro e intorno ad essa le acque si calmano.","Marco Aurelio"],
  ["Il dolore è temporaneo. La gloria è per sempre.","Lance Armstrong"],
  ["C'è solo un bene: la conoscenza. E un solo male: l'ignoranza.","Socrate"],
  ["La fantasia è più importante della conoscenza.","Albert Einstein"],
  ["Il coraggio è la prima qualità umana perché è quella che garantisce tutte le altre.","Aristotele"],
  ["La disciplina è il ponte tra gli obiettivi e i risultati.","Jim Rohn"],
  ["Il tempo è il giudice più saggio.","Solone"],
  ["Galleggia come una farfalla, pungi come un'ape.","Muhammad Ali"],
  ["L'impegno individuale in uno sforzo di gruppo è quello che fa funzionare un team.","Vince Lombardi"],
  ["Sii veloce come il vento; immobile come una montagna.","Sun Tzu"],
  ["Agire senza agire: questo è il principio del saggio.","Lao Tzu"],
  ["Ho mancato oltre novemila tiri. Ho perso quasi trecento partite. Ed è per questo che ho avuto successo.","Michael Jordan"],
  ["Il coraggio non è l'assenza di paura, ma il giudizio che qualcosa è più importante della paura.","Napoleone Bonaparte"],
  ["Prima di intraprendere un viaggio di vendetta, scava due tombe.","Confucio"],
  ["Il coraggio è come l'amore: ha bisogno di speranza per nutrirsi.","Napoleone Bonaparte"],
  ["Il modo migliore per predire il futuro è crearlo.","Peter Drucker"],
  ["Il lavoro duro batte il talento quando il talento non lavora duro.","Kobe Bryant"],
  ["Il guerriero conosce la strategia; la strategia salva la vita.","Miyamoto Musashi"],
  ["Il dado è tratto.","Giulio Cesare"],
  ["Il carattere si rivela nelle difficoltà.","Eraclito"],
  ["Fai di ogni azione un capolavoro. Ogni giorno è una nuova opportunità.","Marco Aurelio"],
  ["Non è povero chi ha poco, ma chi desidera di più.","Seneca"],
  ["I leader non nascono. I leader si creano, e vengono creati dallo sforzo e dal duro lavoro.","Vince Lombardi"],
  ["Un vincitore è semplicemente un sognatore che non ha mai smesso.","Nelson Mandela"],
  ["Non interrompere il tuo nemico quando sta commettendo un errore.","Napoleone Bonaparte"],
  ["Non è ciò che ti accade a determinare la tua vita, ma come rispondi a ciò che ti accade.","Epitteto"],
  ["In campo di battaglia la verità è la prima vittima.","Eschilo"],
  ["Nessun vento è favorevole per chi non sa dove andare.","Seneca"],
  ["Un viaggio di mille miglia inizia con un singolo passo.","Lao Tzu"],
  ["Sogna in grande e osa fallire.","Norman Vaughan"],
  ["Non arrenderti mai. Non arrenderti mai. Non arrenderti mai.","Winston Churchill"],
  ["La virtù non è mai solitaria; ha sempre vicini.","Confucio"],
  ["L'ostacolo è la via.","Marco Aurelio"],
  ["Ogni volta che arrivi in fondo, trovi ancora di più.","Ayrton Senna"],
  ["Meglio essere padrone di sé stessi che padrone di mille uomini.","Buddha"],
  ["Viene, vide, vinse.","Giulio Cesare"],
  ["L'uomo che sposta le montagne comincia portando via i sassi più piccoli.","Confucio"],
  ["Ogni grande impresa inizia con l'audacia di immaginare che sia possibile.","Aristotele"],
  ["Tutto è mentale. Tutto.","Kobe Bryant"],
  ["Siamo ciò che facciamo ripetutamente. L'eccellenza non è un atto, ma un'abitudine.","Aristotele"],
  ["Costruisci al tuo avversario un ponte d'oro per consentirgli di ritirarsi.","Sun Tzu"],
  ["Il potere della mente è quello di essere invincibile.","Seneca"],
  ["Il pessimista vede la difficoltà in ogni opportunità; l'ottimista vede l'opportunità in ogni difficoltà.","Winston Churchill"],
  ["Sii il cambiamento che vuoi vedere nel mondo.","Mahatma Gandhi"],
  ["Un leader è un mercante di speranza.","Napoleone Bonaparte"],
  ["Per ogni minuto trascorso ad organizzarsi, si guadagna un'ora di lavoro.","Napoleone Bonaparte"],
  ["La pressione è un privilegio.","José Mourinho"],
  ["Simulare il disordine presume una perfetta disciplina.","Sun Tzu"],
  ["L'acqua è la cosa più morbida della terra, eppure dissolve la roccia più dura.","Lao Tzu"],
  ["Non puoi superare chi non si arrende mai.","Ayrton Senna"],
  ["Non rimpiangere ciò che hai fatto.","Miyamoto Musashi"],
  ["Prima ti ignorano, poi ti deridono, poi ti combattono, poi vinci.","Mahatma Gandhi"],
  ["Chi fa del bene agli altri fa bene anche a sé stesso.","Confucio"],
  ["Tratta i tuoi uomini come faresti con i tuoi amati figli.","Sun Tzu"],
  ["Un esercito di pecore guidato da un leone sconfigge un esercito di leoni guidato da una pecora.","Alessandro Magno"],
  ["Non abbiate paura dei grandi momenti. Abbiate paura di non provarci.","Kobe Bryant"],
  ["La pace viene dall'interno. Non cercarla fuori.","Buddha"],
  ["Il rischio è la parte più importante di ogni carriera.","Ayrton Senna"],
  ["Il rispetto si guadagna, l'onestà si apprezza, la fiducia si conquista, la lealtà si restituisce.","Proverbio"],
  ["Fai ciò che puoi, con ciò che hai, dove sei.","Theodore Roosevelt"],
  ["La fortuna aiuta i coraggiosi.","Giulio Cesare"],
  ["Sii veloce nel sentire, lento nel parlare, lento nell'ira.","Proverbio"],
  ["Nulla ha potere su di te se non glielo concedi tu.","Marco Aurelio"],
  ["Ogni esperto era una volta un principiante.","Proverbio"],
  ["La forza dell'esercito dipende dalla mente del condottiero.","Alessandro Magno"],
  ["Non limitarti a giocare. Vinci.","Kobe Bryant"],
  ["Non sprecare il resto della tua vita in pensieri su altre persone.","Marco Aurelio"],
  ["Non importa quanto vai lento, purché tu non ti fermi.","Confucio"],
  ["Una strategia senza tattiche è il cammino più lento verso la vittoria.","Sun Tzu"],
  ["La forza non viene dalla capacità fisica, ma da una volontà indomita.","Mahatma Gandhi"],
  ["Non è il luogo che nobilita l'uomo, ma l'uomo che nobilita il luogo.","Seneca"],
  ["Non sono arrogante, sono solo sicuro di me stesso.","José Mourinho"],
  ["Non aspettare il momento giusto. Il momento giusto è adesso.","Proverbio"],
  ["Mentre insegniamo, impariamo.","Seneca"],
  ["La fiducia si guadagna con i piccoli atti, non con le grandi promesse.","Simon Sinek"],
  ["Ogni campione era una volta un contendente che non si è mai arreso.","Rocky Balboa"],
  ["La cosa più difficile è conoscere sé stessi.","Talete di Mileto"],
  ["La perfezione non è raggiungibile, ma se inseguiamo la perfezione possiamo raggiungere l'eccellenza.","Vince Lombardi"],
  ["La libertà non si ottiene soddisfacendo i desideri, ma eliminando il desiderio.","Epitteto"],
  ["Frequenta coloro che ti renderanno migliore.","Seneca"],
  ["La mente è tutto. Ciò che pensi, diventi.","Buddha"],
  ["Tutto ha bellezza, ma non tutti riescono a vederla.","Confucio"],
  ["Quando sai una cosa, riconosci che la sai. Questa è la conoscenza.","Confucio"],
  ["Il successo è passare da un fallimento all'altro senza perdere l'entusiasmo.","Winston Churchill"],
  ["Il piano non sopravvive mai al primo contatto con il nemico.","Helmuth von Moltke"],
  ["Tre cose non possono essere nascoste a lungo: il sole, la luna e la verità.","Buddha"],
  ["La velocità del capo è la velocità della squadra.","Lee Iacocca"],
  ["Anche dopo la notte più lunga, il sole sorge sempre.","Buddha"],
  ["Non agire fuori dalla tua via.","Miyamoto Musashi"],
  ["Omnia, Lucili, aliena sunt, tempus tantum nostrum est. Tutto è degli altri; solo il tempo è nostro.","Seneca"],
  ["Non dire mai che hai perso la pace. Di' solo che non l'hai ancora trovata.","Epitteto"],
  ["La vittoria si ottiene quando si è preparati a ogni imprevisto.","Sun Tzu"],
  ["Correggi i tuoi errori senza indugio.","Confucio"],
  ["Non nuocere con le parole, le azioni o i pensieri.","Buddha"],
  ["Chi si ferma è perduto.","Proverbio"]
];
const getQuoteIndexForToday = () => {
  const oggi = new Date();
  const diffMs = oggi.getTime() - QUOTE_EPOCH.getTime();
  const giorni = Math.floor(diffMs / (1000*60*60*24));
  const idx = ((giorni % QUOTES.length) + QUOTES.length) % QUOTES.length;
  return idx;
};

// ── PDF ───────────────────────────────────────────────────────────────────────
// Carica jsPDF + jspdf-autotable dinamicamente (una sola volta), con fallback CDN
let jspdfPromise = null;
const loadJsPdf = () => {
  if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf);
  if (jspdfPromise) return jspdfPromise;
  const tryLoad = (urls) => new Promise((resolve, reject) => {
    let idx = 0;
    const next = () => {
      if (idx >= urls.length) return reject(new Error('Tutti i CDN PDF hanno fallito (verifica connessione)'));
      const s = document.createElement('script');
      s.src = urls[idx++];
      s.onload = resolve;
      s.onerror = () => { document.head.removeChild(s); next(); };
      document.head.appendChild(s);
    };
    next();
  });
  jspdfPromise = (async () => {
    await tryLoad([
      'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
      'https://unpkg.com/jspdf@2.5.1/dist/jspdf.umd.min.js'
    ]);
    await tryLoad([
      'https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js',
      'https://unpkg.com/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js'
    ]);
    return window.jspdf;
  })().catch(e => { jspdfPromise = null; throw e; });
  return jspdfPromise;
};

// Overlay loading
const showPdfLoading = (msg) => {
  if (document.getElementById('pdf-loading-ov')) return;
  const ov = document.createElement('div');
  ov.id = 'pdf-loading-ov';
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;font-family:Arial,sans-serif;';
  ov.innerHTML = `<style>@keyframes spinPdf{to{transform:rotate(360deg)}}</style><div style="width:48px;height:48px;border:4px solid rgba(255,255,255,0.3);border-top-color:#fff;border-radius:50%;animation:spinPdf 0.8s linear infinite;margin-bottom:16px"></div><div style="font-weight:600;font-size:15px">${msg||'Generazione PDF...'}</div>`;
  document.body.appendChild(ov);
};
const hidePdfLoading = () => { const ov=document.getElementById('pdf-loading-ov'); if(ov) ov.remove(); };

const downloadBlob = (blob, fileName) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName; a.style.display='none';
  document.body.appendChild(a); a.click();
  setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);
};

// Condivide o scarica il PDF generato
async function condividiPdf(blob, fileName, fileTitle, fileText) {
  const file = new File([blob], fileName, { type:'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files:[file] })) {
    try {
      await navigator.share({ title:fileTitle, text:fileText, files:[file] });
      return;
    } catch(e) {
      if (e.name === 'AbortError') return;
    }
  }
  downloadBlob(blob, fileName);
}

// Costanti styling PDF
const PDF_RED = [196, 18, 48];      // #c41230 DELTAgroup red
const PDF_GRAY = [107, 114, 128];   // #6b7280
const PDF_DARK = [17, 24, 39];      // #111827
const PDF_LIGHT = [249, 250, 251];  // #f9fafb

// La carta intestata di Beloedil: pesa, quindi si carica solo quando serve
// davvero, e una volta sola per sessione. Lo stesso per quella di DELTAgroup.
const carte = {};
export async function cartaIntestata(az) {
  if (!az) return null;
  if (!carte[az.id]) {
    try { carte[az.id] = az.id === 'BEL' ? await import('./carta-beloedil.js') : await import('./carta-delta.js'); }
    catch { return null; }   // se non si carica, il rapporto esce lo stesso
  }
  return carte[az.id];
}
// Spazio da lasciare libero in fondo al foglio (mm): i marchi DELTA stanno li'.
const fondoFoglio = (az) => az?.id === 'DEL' ? 26 : 14;
// Dove comincia il testo su ogni foglio dopo il primo.
const margini = (az) => az ? { left:14, right:14, top:20, bottom:fondoFoglio(az) } : { left:14, right:14 };

// Header PDF. Ritorna la quota (mm) dove puo' cominciare il contenuto.
// `az` = una delle due aziende (dal 01.01.2027). Senza, resta l'intestazione
// DELTAgroup di sempre, cosi' i rapporti vecchi non cambiano.
// `carta` = la carta intestata vera della ditta, se ce l'ha.
export function pdfHeader(doc, titolo, sottotitolo, az = null, carta = null) {
  const rgb = az ? az.rgb : PDF_RED;
  let y = 32;
  if (carta?.CARTA_DELTA) {
    const w = 62;
    doc.addImage(carta.CARTA_DELTA, 'JPEG', 14, 9, w, w * carta.CARTA_DELTA_RAPPORTO);
    y = 9 + w * carta.CARTA_DELTA_RAPPORTO + 11;
  } else if (carta) {
    // La testata della ditta, larga quanto il testo sotto.
    const w = 182;
    doc.addImage(carta.CARTA_BELOEDIL, 'JPEG', 14, 10, w, w * carta.CARTA_BELOEDIL_RAPPORTO);
    y = 10 + w * carta.CARTA_BELOEDIL_RAPPORTO + 10;
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...rgb);
    doc.text(az ? az.ragione : 'DELTAgroup Security & Services AG', 14, 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...PDF_GRAY);
    doc.text(az ? (az.sotto || '') : 'Filiale Ticino', 14, 21);
    doc.setDrawColor(...rgb);
    doc.setLineWidth(0.5);
    doc.line(14, 24, 196, 24);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...PDF_DARK);
  doc.text(titolo, 14, y);
  if (sottotitolo) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...PDF_GRAY);
    doc.text(sottotitolo, 14, y + 6);
    y += 6;
  }
  return y + 6;
}

// Footer PDF (versione + data, su ogni pagina)
function pdfFooter(doc, az = null, carta = null) {
  const pageH = doc.internal.pageSize.getHeight();
  if (carta?.MARCHI_DELTA) {
    const w = 29;
    doc.addImage(carta.MARCHI_DELTA, 'JPEG', 196 - w, pageH - 24, w, w * carta.MARCHI_DELTA_RAPPORTO);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...PDF_DARK);
    doc.text(carta.CONTATTI_DELTA, 14, pageH - 13);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...PDF_GRAY);
  doc.text(`${az ? az.nome : 'DELTAgroup'} HRS ${APP_VERSION} — ${fmtDateShort(todayIso())}`, 14, pageH - 8);
}

// Lato massimo (px) delle foto incorporate nel PDF: tiene il file leggero
// abbastanza da mandarlo su WhatsApp da rete mobile.
const IMG_PDF_MAX = 1200;

// Carica un'immagine (File locale oppure URL del bucket) e la riduce a JPEG.
// Ritorna null senza far cadere il PDF se l'immagine non e' leggibile
// (es. URL non accessibile, o canvas "tainted" per CORS).
const imgToDataUrl = (src) => new Promise((resolve) => {
  const img = new Image();
  let objUrl = null;
  const done = (val) => { if (objUrl) URL.revokeObjectURL(objUrl); resolve(val); };
  img.onload = () => {
    try {
      const scala = Math.min(1, IMG_PDF_MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scala));
      const h = Math.max(1, Math.round(img.naturalHeight * scala));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      done({ dataUrl: cv.toDataURL('image/jpeg', 0.72), w, h });
    } catch(e) { console.warn('Foto PDF scartata:', e); done(null); }
  };
  img.onerror = () => { console.warn('Foto PDF non caricata'); done(null); };
  if (typeof src === 'string') { img.crossOrigin = 'anonymous'; img.src = src; }
  else { objUrl = URL.createObjectURL(src); img.src = objUrl; }
});

// Disegna le foto in griglia a 2 colonne, impaginando su piu' pagine.
// Ritorna il numero di foto effettivamente inserite.
async function pdfFoto(doc, foto, yStart, fondo = 14) {
  const immagini = (await Promise.all(foto.map(f => imgToDataUrl(f.src)))).filter(Boolean);
  if (immagini.length === 0) return 0;
  const pageH = doc.internal.pageSize.getHeight();
  const colW = 88, gap = 6, maxH = 66;
  let y = yStart + 6;
  if (y > pageH - 40) { doc.addPage(); y = 20; }
  doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(...PDF_GRAY);
  doc.text('FOTO DEL LAVORO SVOLTO', 14, y);
  y += 4;
  let col = 0, rowH = 0;
  for (const im of immagini) {
    const scala = Math.min(colW / im.w, maxH / im.h);
    const w = im.w * scala, h = im.h * scala;
    if (col === 0 && y + h > pageH - fondo) { doc.addPage(); y = 20; }
    doc.addImage(im.dataUrl, 'JPEG', 14 + col * (colW + gap), y, w, h);
    rowH = Math.max(rowH, h);
    col++;
    if (col === 2) { col = 0; y += rowH + gap; rowH = 0; }
  }
  return immagini.length;
}

// Footer su tutte le pagine generate (va chiamato per ultimo).
function pdfFooterTutte(doc, az = null, carta = null) {
  const tot = doc.internal.getNumberOfPages();
  for (let i = 1; i <= tot; i++) { doc.setPage(i); pdfFooter(doc, az, carta); }
}

// Scrive il totale ore inline (subito dopo le tabelle)
function pdfTotaleInline(doc, yPos, label, totOre, colore = PDF_RED) {
  doc.setDrawColor(...colore);
  doc.setLineWidth(0.6);
  doc.line(14, yPos, 196, yPos);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...colore);
  doc.text(`${label}: ${totOre.toFixed(2)}h`, 196, yPos + 6, { align: 'right' });
  return yPos + 10;
}

// foto: [{ src: File | url, nome }] — immagini allegate alla sezione.
async function apriPdfRapporto(area, agentiSez, osservazione, dataIso, foto = [], mondoId = null) {
  const dateFmt = fmtDateLong(dataIso);
  const sezNome = area.nome;
  // Dal 01.01.2027 la sezione porta l'intestazione dell'azienda a cui
  // appartiene la sua area. Prima di quella data: DELTAgroup, come sempre.
  const mId = dueAziende(dataIso) ? (mondoDiArea(area.id) || mondoId) : null;
  const az = mId ? aziendaDiMondo(mId) : null;
  const cantiere = mId ? mondo(mId).cantiere : '';
  const colore = az ? az.rgb : PDF_RED;
  const fileTitle = `Rapporto di Servizio - ${sezNome} - ${fmtDateShort(dataIso)}`;
  const fileName  = `rapporto_${mId ? nomeMondo(mId).replace(/\s+/g,'_').toLowerCase()+'_' : ''}${sezNome.replace(/\s+/g,'_').toLowerCase()}_${dataIso}.pdf`;
  const fileText  = `Rapporto di Servizio HRS - ${sezNome} - ${dateFmt}`;

  showPdfLoading();
  try {
    const { jsPDF } = await loadJsPdf();
    const doc = new jsPDF({ unit:'mm', format:'a4', orientation:'portrait' });
    const carta = await cartaIntestata(az);
    const yTop = pdfHeader(doc, 'Rapporto di Servizio', `${cantiere && cantiere !== sezNome ? `HRS ${cantiere}  ·  ` : ''}${sezNome}  ·  ${dateFmt}`, az, carta);

    const totOre = agentiSez.filter(a=>a.area!=='ASS').reduce((t,a)=>t+calcOre(a.inizio,a.fine,a.pausa),0);
    const agentiSezOrd = [...agentiSez].sort((a,b)=>(a.nome||'').localeCompare(b.nome||'','it'));
    const rows = agentiSezOrd.map(a => {
      if (a.area==='ASS') return [a.nome, { content:'ASSENTE'+(a.nota?' — '+a.nota:''), colSpan:3, styles:{textColor:[220,38,38],fontStyle:'bold'} }, '—'];
      const ore = calcOre(a.inizio,a.fine,a.pausa);
      return [a.nome, fmtTime(a.inizio), fmtTime(a.fine), `${a.pausa ?? 30}'`, `${ore.toFixed(2)}h`];
    });

    doc.autoTable({
      startY: yTop,
      head: [['Collaboratore','Inizio','Fine','Pausa','Ore eff.']],
      body: rows,
      theme: 'grid',
      headStyles: { fillColor: PDF_LIGHT, textColor: PDF_DARK, fontStyle:'bold', fontSize:9, halign:'center', lineColor:colore, lineWidth:{bottom:0.5} },
      bodyStyles: { fontSize:10, lineColor:[229,231,235] },
      columnStyles: { 0:{halign:'left',fontStyle:'bold'}, 1:{halign:'center'}, 2:{halign:'center'}, 3:{halign:'center'}, 4:{halign:'center',fontStyle:'bold'} },
      margin: margini(az)
    });

    let yFine = doc.lastAutoTable.finalY;
    if (osservazione) {
      if (yFine + 32 > 297 - fondoFoglio(az)) { doc.addPage(); yFine = 14; }
      const y = yFine + 6;
      doc.setFillColor(...PDF_LIGHT);
      doc.setDrawColor(229,231,235);
      doc.roundedRect(14, y, 182, 20, 1, 1, 'FD');
      doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(...PDF_GRAY);
      doc.text('LAVORO SVOLTO', 18, y + 6);
      doc.setFont('helvetica','normal'); doc.setFontSize(10); doc.setTextColor(...PDF_DARK);
      const lines = doc.splitTextToSize(osservazione, 174);
      doc.text(lines.slice(0,3), 18, y + 12);
    }

    let yTot = osservazione ? yFine + 30 : yFine + 6;
    if (yTot + 10 > 297 - fondoFoglio(az)) { doc.addPage(); yTot = 20; }
    const yDopoTot = pdfTotaleInline(doc, yTot, 'TOTALE ORE', totOre, colore);
    if (foto.length > 0) await pdfFoto(doc, foto, yDopoTot, fondoFoglio(az));
    pdfFooterTutte(doc, az, carta);
    const blob = doc.output('blob');
    await condividiPdf(blob, fileName, fileTitle, fileText);
  } catch(e) {
    console.error('PDF error:', e);
    alert('Errore generazione PDF: ' + (e.message||e));
  } finally {
    hidePdfLoading();
  }
}

// Dal 01.01.2027 il rapporto generale si fa per azienda: `aziendaId` dice
// quale. Senza, e' il rapporto unico di sempre.
async function apriPdfGenerale(agenti, datiAgenti, osservazioni, lavorazioni, dataIso, mondoId = null) {
  const dateFmt = fmtDateLong(dataIso);
  const az = mondoId ? aziendaDiMondo(mondoId) : null;
  const colore = az ? az.rgb : PDF_RED;
  const cantiere = mondoId ? mondo(mondoId).cantiere : 'Stadio';
  const marchio = az ? ` ${nomeMondo(mondoId)}` : '';
  const fileTitle = `Rapporto Generale HRS${marchio} - ${fmtDateShort(dataIso)}`;
  const fileName  = `rapporto_generale_hrs${az ? '_' + nomeMondo(mondoId).replace(/\s+/g,'_').toLowerCase() : ''}_${dataIso}.pdf`;
  const fileText  = `Rapporto Generale HRS${az ? marchio : ' Stadio'} - ${dateFmt}`;

  showPdfLoading();
  try {
    const { jsPDF } = await loadJsPdf();
    const doc = new jsPDF({ unit:'mm', format:'a4', orientation:'portrait' });
    const carta = await cartaIntestata(az);
    const yTop = pdfHeader(doc, 'Rapporto di Servizio — Riepilogo Generale', `HRS ${cantiere}  ·  ${dateFmt}`, az, carta);

    // Le aree del mondo scelto, piu' gli assenti che erano pianificati li':
    // non fanno ore, ma il cliente deve vederli.
    const tutteLeAree = [...AREE_TUTTE, ...lavorazioni.map(l=>({...LS_BASE,id:`LS_${l.id}`,nome:l.nome}))];
    const aree = az ? areeDiMondo(tutteLeAree, mondoId, true) : tutteLeAree;
    let totGlob = 0;
    let yPos = yTop;

    aree.forEach(area => {
      const agSez = agenti.filter(a=>getSegmenti(datiAgenti[a.id]).some(s=>s.area===area.id) && (area.id!=='ASS' || !az || !a.reparti?.length || a.reparti.includes(mondoId))).sort((a,b)=>(a.nome||'').localeCompare(b.nome||'','it'));
      if (agSez.length===0) return;
      // Una riga per fascia: chi torna due volte nella stessa area ha due righe.
      const segPerAgente = agSez.flatMap(a => getSegmenti(datiAgenti[a.id]).filter(s=>s.area===area.id).map(seg => ({ ag:a, seg, d: datiAgenti[a.id]||{} })));
      const totSez = area.id==='ASS' ? 0 : segPerAgente.reduce((t,x)=>t+calcOre(x.seg.inizio,x.seg.fine,x.seg.pausa),0);
      totGlob += totSez;
      const rows = segPerAgente.map(({ag,seg,d})=>{
        if (area.id==='ASS') return [ag.nome, { content:'ASSENTE'+(d.nota?' — '+d.nota:''), colSpan:3, styles:{textColor:[220,38,38]} }, '—'];
        const ore = calcOre(seg.inizio,seg.fine,seg.pausa);
        const hasSplit = getSegmenti(d).length > 1;
        return [ag.nome + (hasSplit?' *':''), fmtTime(seg.inizio), fmtTime(seg.fine), `${seg.pausa ?? 0}'`, `${ore.toFixed(2)}h`];
      });

      // Il titolo non resta mai da solo in fondo al foglio.
      if (az && yPos + 24 > 297 - fondoFoglio(az)) { doc.addPage(); yPos = 20; }
      // Banda titolo sezione
      doc.setFillColor(243,244,246);
      doc.rect(14, yPos, 182, 7, 'F');
      doc.setDrawColor(...colore); doc.setLineWidth(1);
      doc.line(14, yPos, 14, yPos+7);
      doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(...PDF_DARK);
      doc.text(`${area.nome} — tot. ${totSez.toFixed(2)}h`, 17, yPos + 5);

      doc.autoTable({
        startY: yPos + 8,
        head: [['Collaboratore','Inizio','Fine','Pausa','Ore']],
        body: rows,
        theme: 'grid',
        headStyles: { fillColor:[255,255,255], textColor:PDF_GRAY, fontStyle:'normal', fontSize:8, halign:'center', lineColor:colore, lineWidth:{bottom:0.3} },
        bodyStyles: { fontSize:9, lineColor:[229,231,235] },
        columnStyles: { 0:{halign:'left',fontStyle:'bold'}, 1:{halign:'center'}, 2:{halign:'center'}, 3:{halign:'center'}, 4:{halign:'center',fontStyle:'bold'} },
        margin: margini(az)
      });

      yPos = doc.lastAutoTable.finalY + 2;
      const oss = osservazioni[area.id];
      if (oss) {
        doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.setTextColor(...PDF_GRAY);
        const lines = doc.splitTextToSize(`Lavoro svolto: ${oss}`, 178);
        doc.text(lines.slice(0,2), 16, yPos + 4);
        yPos += 4 + lines.slice(0,2).length * 4;
      }
      yPos += 4;

      if (yPos > 260) { doc.addPage(); yPos = 20; }
    });

    // Se non c'è abbastanza spazio per il totale, aggiungo nuova pagina
    if (yPos > (az ? 260 : 270)) { doc.addPage(); yPos = 20; }
    pdfTotaleInline(doc, yPos, `TOTALE ORE GIORNATA${marchio ? ' —' + marchio : ''}`, totGlob, colore);
    if (az) pdfFooterTutte(doc, az, carta); else pdfFooter(doc);
    const blob = doc.output('blob');
    await condividiPdf(blob, fileName, fileTitle, fileText);
  } catch(e) {
    console.error('PDF error:', e);
    alert('Errore generazione PDF: ' + (e.message||e));
  } finally {
    hidePdfLoading();
  }
}

// PDF di un periodo: per ogni giorno del periodo, le sezioni con dati
async function apriPdfPeriodo(reportsInPeriodo, tipo, areaFiltro, dataDa, dataA, mondoId = null) {
  const az = mondoId ? aziendaDiMondo(mondoId) : null;
  const colore = az ? az.rgb : PDF_RED;
  const marchio = az ? ` ${nomeMondo(mondoId)}` : '';
  const periodoLabel = `${fmtDateShort(dataDa)} — ${fmtDateShort(dataA)}`;
  const tipoLabel = tipo === 'sezione' ? (areaFiltro?.nome || 'Sezione') : 'Riepilogo Generale';
  const fileTitle = `Rapporto Periodo HRS${marchio} - ${tipoLabel} - ${periodoLabel}`;
  const fileName  = `rapporto_periodo${marchio.replace(/\s+/g,'_').toLowerCase()}_${tipo}${areaFiltro?'_'+areaFiltro.nome.toLowerCase().replace(/\s+/g,'_'):''}_${dataDa}_${dataA}.pdf`;
  const fileText  = `Rapporto HRS${marchio} — ${tipoLabel} dal ${fmtDateShort(dataDa)} al ${fmtDateShort(dataA)}`;

  if (reportsInPeriodo.length === 0) {
    alert('Nessun rapporto nel periodo selezionato.');
    return;
  }

  showPdfLoading('Caricamento rapporti...');
  try {
    const c = await sb();
    const reportIds = reportsInPeriodo.map(r=>r.id);
    const { data: allEntries } = await c.from('hrs_report_entries').select('*').in('report_id', reportIds);
    const { data: allSections } = await c.from('hrs_report_sections').select('*').in('report_id', reportIds);
    const entriesByReport = {}; (allEntries||[]).forEach(e=>{(entriesByReport[e.report_id]=entriesByReport[e.report_id]||[]).push(e);});
    const sectionsByReport = {}; (allSections||[]).forEach(s=>{(sectionsByReport[s.report_id]=sectionsByReport[s.report_id]||[]).push(s);});

    showPdfLoading('Generazione PDF...');
    const { jsPDF } = await loadJsPdf();
    const doc = new jsPDF({ unit:'mm', format:'a4', orientation:'portrait' });
    const carta = await cartaIntestata(az);
    const mondiDi = az ? await leggiMondi(c, dataDa, dataA) : null;
    const yTop = pdfHeader(doc, `Rapporto Periodo — ${tipoLabel}`, `HRS ${az ? mondo(mondoId).cantiere : 'Stadio'}  ·  ${fmtDateLong(dataDa)} — ${fmtDateLong(dataA)}`, az, carta);

    const ordinati = [...reportsInPeriodo].sort((a,b)=>a.date.localeCompare(b.date));
    let totGlob = 0;
    let yPos = yTop;
    const pageH = doc.internal.pageSize.getHeight();

    for (let i = 0; i < ordinati.length; i++) {
      const r = ordinati[i];
      const entries = entriesByReport[r.id] || [];
      const sections = sectionsByReport[r.id] || [];
      const tutte = [...AREE_TUTTE, ...lavorazioniSalvate(entries).map(l=>({...LS_BASE,id:`LS_${l.id}`,nome:l.nome}))];
      const aree = az ? areeDiMondo(tutte, mondoId, true) : tutte;
      const ossMap = {}; sections.forEach(s=>{ossMap[s.area]=s.osservazione;});

      const areeDaMostrare = tipo === 'sezione'
        ? aree.filter(a => a.id === areaFiltro.id)
        : aree;

      const sezioniConDati = areeDaMostrare.map(area => {
        const entriesArea = entries.filter(e => e.area === area.id && (!az || area.id !== 'ASS' || (m => !m.length || m.includes(mondoId))(mondiDi(r.date, e)))).sort((a,b)=>(a.agent_name||'').localeCompare(b.agent_name||'','it'));
        if (entriesArea.length === 0) return null;
        const totSez = area.id === 'ASS' ? 0 : entriesArea.reduce((t,e)=>t+calcOre(e.inizio,e.fine,e.pausa),0);
        return { area, entriesArea, totSez };
      }).filter(Boolean);

      if (sezioniConDati.length === 0) continue;

      const stimaH = 14 + sezioniConDati.reduce((s, {entriesArea}) => s + 14 + entriesArea.length * 6, 0);
      if (yPos + stimaH > pageH - (az ? fondoFoglio(az) + 4 : 25) && yPos > 44) { doc.addPage(); yPos = 20; }

      // Intestazione giorno
      doc.setFillColor(...colore);
      doc.rect(14, yPos, 182, 7, 'F');
      doc.setFont('helvetica','bold'); doc.setFontSize(11); doc.setTextColor(255,255,255);
      doc.text(fmtDateLong(r.date), 17, yPos + 5);
      if (r.submitted_at) {
        const ora = new Date(r.submitted_at).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});
        doc.setFontSize(9); doc.setFont('helvetica','normal');
        doc.text(`Inviato ${ora}${r.version>1?` · v${r.version}`:''}`, 193, yPos + 5, { align:'right' });
      }
      yPos += 9;

      let totGiorno = 0;
      sezioniConDati.forEach(({ area, entriesArea, totSez }) => {
        totGiorno += totSez;
        const rows = entriesArea.map(e => {
          if (e.area === 'ASS') return [e.agent_name, { content:'ASSENTE'+(e.nota?' — '+e.nota:''), colSpan:3, styles:{textColor:[220,38,38]} }, '—'];
          return [e.agent_name, fmtTime(e.inizio), fmtTime(e.fine), `${e.pausa ?? 30}'`, `${calcOre(e.inizio,e.fine,e.pausa).toFixed(2)}h`];
        });

        if (az && yPos + 22 > pageH - fondoFoglio(az)) { doc.addPage(); yPos = 20; }
        doc.setFillColor(243,244,246);
        doc.rect(14, yPos, 182, 6, 'F');
        doc.setDrawColor(...colore); doc.setLineWidth(1);
        doc.line(14, yPos, 14, yPos + 6);
        doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(...PDF_DARK);
        doc.text(`${area.nome} — tot. ${totSez.toFixed(2)}h`, 17, yPos + 4);
        yPos += 7;

        doc.autoTable({
          startY: yPos,
          head: [['Collaboratore','Inizio','Fine','Pausa','Ore']],
          body: rows,
          theme: 'grid',
          headStyles: { fillColor:[255,255,255], textColor:PDF_GRAY, fontStyle:'normal', fontSize:8, halign:'center', lineColor:colore, lineWidth:{bottom:0.3} },
          bodyStyles: { fontSize:8, lineColor:[229,231,235] },
          columnStyles: { 0:{halign:'left',fontStyle:'bold'}, 1:{halign:'center'}, 2:{halign:'center'}, 3:{halign:'center'}, 4:{halign:'center',fontStyle:'bold'} },
          margin: margini(az)
        });
        yPos = doc.lastAutoTable.finalY + 1;

        const oss = ossMap[area.id];
        if (oss) {
          doc.setFont('helvetica','normal'); doc.setFontSize(7); doc.setTextColor(...PDF_GRAY);
          const lines = doc.splitTextToSize(`Lavoro svolto: ${oss}`, 178);
          doc.text(lines.slice(0,2), 16, yPos + 3);
          yPos += 3 + lines.slice(0,2).length * 3;
        }
        yPos += 2;
      });

      doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(...colore);
      doc.text(`Totale giorno: ${totGiorno.toFixed(2)}h`, 193, yPos + 2, { align:'right' });
      yPos += 7;
      totGlob += totGiorno;
    }

    if (yPos > pageH - (az ? fondoFoglio(az) + 10 : 25)) { doc.addPage(); yPos = 20; }
    pdfTotaleInline(doc, yPos, `TOTALE PERIODO${tipo==='sezione'?' — '+areaFiltro.nome.toUpperCase():''}`, totGlob, colore);

    const totPages = doc.internal.getNumberOfPages();
    for (let p = 1; p <= totPages; p++) {
      doc.setPage(p);
      pdfFooter(doc, az, carta);
      doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.setTextColor(...PDF_GRAY);
      doc.text(`Pag. ${p}/${totPages}`, 196, pageH - 8, { align:'right' });
    }

    const blob = doc.output('blob');
    await condividiPdf(blob, fileName, fileTitle, fileText);
  } catch(e) {
    console.error('PDF Periodo error:', e);
    alert('Errore generazione PDF: ' + (e.message||e));
  } finally {
    hidePdfLoading();
  }
}

// ── SCELTA DEL REPARTO (dal 01.01.2027) ──────────────────────────────────────
// I quattro mondi, a coppie sotto il nome della loro azienda.
function BottoniMondi({ onScegli }) {
  return AZIENDE.map(az => (
    <div key={az.id} style={{ width:'100%', maxWidth:380, marginBottom:'0.9rem' }}>
      <div style={{ color:az.tema, fontWeight:900, fontSize:'0.95rem', letterSpacing:'0.1em', marginBottom:8 }}>{az.nome}</div>
      <div style={{ display:'flex', gap:10 }}>
        {MONDI.filter(m => m.az === az.id).map(m => (
          <button key={m.id} onClick={()=>onScegli(m.id)}
            style={{ flex:1, padding:'1.3rem 0.5rem', borderRadius:16, border:'none', cursor:'pointer', background:az.tema, color:'#fff', fontWeight:800, fontSize:'1.05rem', letterSpacing:'0.03em' }}>
            {m.cantiere}
          </button>
        ))}
      </div>
    </div>
  ));
}

// Dopo il PIN si sceglie in quale mondo si lavora: azzurro BELOEDIL, rosso
// DELTAgroup, ognuno con Stadio e Serfontana. Si cambia coi bottoni in alto.
export function ScegliReparto({ onScegli }) {
  return (
    <div style={{ height:'100vh', background:'#f9fafb', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', padding:'0 1.5rem' }}>
      <div style={{ textAlign:'center', marginBottom:'1.8rem' }}>
        <div style={{ fontSize:'1.8rem', fontWeight:900, color:'#111827', letterSpacing:'0.1em' }}>HRS</div>
        <div style={{ color:'#6b7280', fontSize:'0.9rem', marginTop:6 }}>Dove lavori adesso?</div>
      </div>
      <BottoniMondi onScegli={onScegli}/>
      <div style={{ color:'#9ca3af', fontSize:'0.75rem', marginTop:'0.4rem', textAlign:'center' }}>Si cambia quando vuoi, dai bottoni in alto.</div>
    </div>
  );
}

// ── LOGIN ─────────────────────────────────────────────────────────────────────
function LoginScreen({ onLogin }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState(false);
  const tap = v => { if (pin.length < 6) setPin(p => p+v); };
  const del = () => setPin(p => p.slice(0,-1));
  const doLogin = () => {
    if (pin === PIN_JAS)   { onLogin('jas'); }
    else if (pin === PIN_ADMIN) { onLogin('admin'); }
    else { setErr(true); setTimeout(() => { setErr(false); setPin(''); }, 800); }
  };
  const S = { height:'100vh', background:'#111827', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', padding:'0 2rem' };
  return (
    <div style={S}>
      <div style={{ textAlign:'center', marginBottom:'2.5rem' }}>
        <svg width="72" height="72" viewBox="0 0 512 512" style={{ margin:'0 auto 16px', display:'block' }}><rect width="512" height="512" rx="90" ry="90" fill={ORANGE}/><polygon points="256,92 422,402 90,402" fill="none" stroke="#FFFFFF" strokeWidth="42" strokeLinejoin="round"/></svg>
        <div style={{ fontSize:'2.2rem', fontWeight:900, color:'#fff', letterSpacing:'0.12em' }}>HRS</div>
        <div style={{ color:'#9ca3af', fontSize:'0.85rem', marginTop:4 }}>Rapporto Giornaliero</div>
        <div style={{ color:'#6b7280', fontSize:'0.7rem', marginTop:2 }}>DELTAgroup Security &amp; Services AG</div>
        {IS_PROVA && <div style={{ display:'inline-block', marginTop:10, fontFamily:'monospace', fontSize:'0.65rem', fontWeight:700, letterSpacing:'0.12em', color:'#111827', background:'#fbbf24', borderRadius:4, padding:'3px 8px' }}>VERSIONE DI PROVA</div>}
      </div>
      <div style={{ display:'flex', gap:'0.75rem', marginBottom:'2rem' }}>
        {[0,1,2,3,4,5].map(i => (
          <div key={i} style={{ width:14, height:14, borderRadius:'50%', border:`2px solid ${i<pin.length?(err?'#ef4444':ORANGE):'#4b5563'}`, background:i<pin.length?(err?'#ef4444':ORANGE):'transparent', transition:'all 0.15s' }} />
        ))}
      </div>
      {err && <div style={{ color:'#f87171', fontSize:'0.85rem', marginBottom:'0.75rem', marginTop:'-1rem' }}>PIN non corretto</div>}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:'0.75rem', width:'100%', maxWidth:280, marginBottom:'1.25rem' }}>
        {["1","2","3","4","5","6","7","8","9","","0","⌫"].map((t,i) => (
          t===''?<div key={i}/>:
          t==='⌫'?<button key={i} onClick={del} style={{ height:64, borderRadius:16, background:'#374151', color:'#fff', border:'none', fontSize:'1.5rem', cursor:'pointer' }}>{t}</button>:
          <button key={i} onClick={()=>tap(t)} style={{ height:64, borderRadius:16, background:'#1f2937', color:'#fff', border:'1px solid #374151', fontSize:'1.5rem', fontWeight:600, cursor:'pointer' }}>{t}</button>
        ))}
      </div>
      <button onClick={doLogin} style={{ width:'100%', maxWidth:280, height:56, borderRadius:16, background:ORANGE, color:'#fff', fontSize:'1.1rem', fontWeight:700, border:'none', cursor:'pointer' }}>
        Accedi
      </button>
    </div>
  );
}

// ── STATUS BANNER ────────────────────────────────────────────────────────────
function StatusBanner({ reportOggi, reportIeri }) {
  const oT = t => t ? new Date(t).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'}) : '';
  const items = [
    { label:'Ieri', r:reportIeri, okColor:'#f0fdf4', okBorder:'#bbf7d0', noColor:'#fef2f2', noBorder:'#fecaca',
      okIcon:'checkCircle', okText:`Inviato${reportIeri?.submitted_at?' '+oT(reportIeri.submitted_at):''}`,
      noIcon:'alertTriangle', noText:'Non inviato', okTc:'#16a34a', noTc:'#dc2626' },
    { label:'Oggi', r:reportOggi, okColor:'#f0fdf4', okBorder:'#bbf7d0', noColor:'#fffbeb', noBorder:'#fde68a',
      okIcon:'checkCircle', okText:`Inviato${reportOggi?.submitted_at?' '+oT(reportOggi.submitted_at):''}${reportOggi?.version>1?' · v'+reportOggi.version:''}`,
      noIcon:'clock', noText:'Da inviare', okTc:'#16a34a', noTc:'#92400e' },
  ];
  return (
    <div style={{ display:'flex', gap:8, padding:'8px 12px', background:'#fff', borderBottom:'1px solid #f3f4f6', flexShrink:0 }}>
      {items.map(it => (
        <div key={it.label} style={{ flex:1, background:it.r?it.okColor:it.noColor, border:`1px solid ${it.r?it.okBorder:it.noBorder}`, borderRadius:10, padding:'6px 10px' }}>
          <div style={{ fontSize:'0.62rem', color:'#9ca3af', fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em' }}>{it.label}</div>
          <div style={{ fontSize:'0.72rem', fontWeight:700, color:it.r?it.okTc:it.noTc, marginTop:1, display:'flex', alignItems:'center', gap:5 }}>
            <Icon name={it.r?it.okIcon:it.noIcon} size={14}/>
            <span>{it.r?it.okText:it.noText}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── MODALE AGENTE ────────────────────────────────────────────────────────────
// Numero dell'operatore interinale: copiabile e chiamabile. Solo a schermo.
function TelefonoOperatore({ numero }) {
  const [copiato, setCopiato] = useState(false);
  const copia = async () => {
    try { await navigator.clipboard.writeText(numero); }
    catch (e) {
      // Browser vecchi o pagina non sicura: si copia dal campo nascosto.
      const t = document.createElement('textarea'); t.value = numero; document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); } catch (e2) {} document.body.removeChild(t);
    }
    setCopiato(true); setTimeout(() => setCopiato(false), 1800);
  };
  const btn = { display:'inline-flex', alignItems:'center', gap:5, background:'#f3f4f6', border:'1px solid #e5e7eb', color:'#111827', fontSize:'0.78rem', fontWeight:600, padding:'5px 10px', borderRadius:8, cursor:'pointer', textDecoration:'none' };
  return (
    <div style={{ display:'flex', alignItems:'center', gap:6, marginTop:6, flexWrap:'wrap' }}>
      <span style={{ fontSize:'0.85rem', color:'#111827', fontWeight:600, fontVariantNumeric:'tabular-nums' }}>{numero}</span>
      <button type="button" onClick={copia} style={btn}><Icon name={copiato?'check':'copy'} size={14}/>{copiato?'Copiato':'Copia'}</button>
      <a href={`tel:${numero.replace(/[^\d+]/g,'')}`} style={btn}><Icon name="phone" size={14}/>Chiama</a>
    </div>
  );
}
// Un lavoro speciale appartiene al cantiere in cui viene creato.
const nuovoIdLavoro = (ambiente) => mondo(ambiente)?.cantiere === 'Serfontana' ? `SF_${Date.now()}` : Date.now();
function ModaleAgente({ agente, dati, onChange, onChiudi, lavorazioni, setLavorazioni, dataOggi, onTogli, ambiente = null }) {
  // Aree presenti nei segmenti correnti (per riconoscere legacy come GF in rapporti storici).
  const areeCorrenti = [dati.area, ...(dati.segmenti||[]).map(s=>s.area)].filter(Boolean);
  const legacyDaMostrare = AREE_LEGACY.filter(a => areeCorrenti.includes(a.id));
  // Griglia principale = aree del cliente HRS Stadio + Lavori Speciali HRS.
  // "Altro Cliente" (AC) e' un cliente diverso: lo mostro separatamente sotto.
  // Dal 2027 la griglia e' quella del mondo in cui si sta; dalla
  // tendina si va solo nell'altro cantiere della STESSA azienda: la persona non
  // cambia mai ditta da qui.
  const aree2027 = dueAziende(dataOggi) && mondo(ambiente);
  const ogniArea = [
    ...areeDelGiorno(dataOggi),
    ...legacyDaMostrare,
    ...lavorazioni.map(l => ({...LS_BASE, id:`LS_${l.id}`, label:l.nome.slice(0,6), nome:l.nome}))
  ];
  const visibili = aree2027 ? areeDiMondo(ogniArea, ambiente, true) : ogniArea;
  const areaAltroCliente = visibili.find(a => a.id === 'AC' || a.id === 'SF_AC');
  const areeGriglia = visibili.filter(a => a !== areaAltroCliente);
  const tutteAree = aree2027 ? ogniArea : [...areeGriglia, ...(areaAltroCliente ? [areaAltroCliente] : [])];
  const areeUtili = (aree2027 ? visibili : tutteAree).filter(a => a.id !== 'ASS');
  const altrove = aree2027 ? MONDI.filter(m => m.id !== ambiente && m.az === mondo(ambiente).az).map(m => ({ m, aree:areeDiMondo(ogniArea, m.id) })).filter(x => x.aree.length) : [];
  const gruppiAltrove = altrove.map(({ m, aree }) => (
    <optgroup key={m.id} label={nomeMondo(m.id)}>
      {aree.map(a => <option key={a.id} value={a.id}>{a.emoji} {a.nome}</option>)}
    </optgroup>
  ));
  const isSplit = Array.isArray(dati.segmenti) && dati.segmenti.length > 0;
  const areaSingola = tutteAree.find(a => a.id === dati.area);
  const oreSplit = isSplit ? dati.segmenti.filter(s=>s.area&&s.area!=='ASS').reduce((t,s)=>t+calcOre(s.inizio,s.fine,s.pausa),0) : 0;

  // Crea al volo una nuova Lavorazione Speciale (LS) e la assegna come area corrente.
  const [addingLS, setAddingLS] = useState(false);
  const [nuovoLS, setNuovoLS] = useState('');
  const confermaLS = () => {
    const nome = nuovoLS.trim();
    if (!nome || !setLavorazioni) return;
    const id = nuovoIdLavoro(ambiente);
    setLavorazioni(prev => [...prev, { id, nome }]);
    onChange({ ...dati, area: `LS_${id}` });
    setNuovoLS(''); setAddingLS(false);
  };

  const attivaSplit = () => {
    const p = { area: dati.area || areeUtili[0]?.id, inizio: dati.inizio || '07:00', fine: dati.fine || '12:00', pausa: '0' };
    const s = { area: null, inizio: '13:00', fine: dati.fine && dati.fine>'13:00' ? dati.fine : '17:00', pausa: '0' };
    onChange({ segmenti:[p, s], nota: dati.nota || '' });
  };
  const setSeg = (idx, patch) => {
    const next = dati.segmenti.map((s,i)=>i===idx?{...s,...patch}:s);
    onChange({ ...dati, segmenti: next });
  };
  const addSeg = () => {
    const ultimo = dati.segmenti[dati.segmenti.length-1];
    const nuovo = { area:null, inizio: ultimo?.fine || '17:00', fine: '19:00', pausa:'0' };
    onChange({ ...dati, segmenti: [...dati.segmenti, nuovo] });
  };
  const rmSeg = (idx) => {
    if (dati.segmenti.length <= 2) {
      // Ritorna al formato semplice usando il primo segmento
      const primo = dati.segmenti[idx===0?1:0];
      onChange({ area: primo.area, inizio: primo.inizio, fine: primo.fine, pausa: primo.pausa || '30', nota: dati.nota || '' });
    } else {
      onChange({ ...dati, segmenti: dati.segmenti.filter((_,i)=>i!==idx) });
    }
  };

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.65)', zIndex:50, display:'flex', flexDirection:'column', justifyContent:'flex-end' }}>
      <div style={{ background:'#fff', borderRadius:'24px 24px 0 0', padding:'1.25rem 1.25rem 2rem', maxHeight:'90vh', overflowY:'auto' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:'1.25rem' }}>
          <div>
            <div style={{ fontWeight:800, fontSize:'1.1rem', color:'#111827' }}>{agente.nome}</div>
            {agente.extra && <span style={{ background:'#ffedd5', color:'#c2410c', fontSize:'0.7rem', padding:'2px 8px', borderRadius:99, fontWeight:600 }}>aggiunto</span>}
            {agente.shift_inizio && <div style={{ fontSize:'0.72rem', color:'#9ca3af', marginTop:3 }}>Pianificato: {pianoRiga(agente)}</div>}
            {agente.telefono && <TelefonoOperatore numero={agente.telefono}/>}
            {onTogli && (
              <div style={{ marginTop:8 }}>
                <div style={{ fontSize:'0.74rem', color:'#92400e', marginBottom:6 }}>Questo nome non è più sul turno in PLAN.</div>
                <button onClick={onTogli} style={{ background:'#fff', border:'1px solid #fecaca', color:'#dc2626', borderRadius:8, padding:'6px 12px', fontSize:'0.78rem', fontWeight:700, cursor:'pointer' }}>Togli dal rapporto</button>
              </div>
            )}
          </div>
          <button onClick={onChiudi} style={{ width:36, height:36, borderRadius:'50%', background:'#f3f4f6', border:'none', fontSize:'1.3rem', cursor:'pointer', fontWeight:700, flexShrink:0 }}>×</button>
        </div>

        {!isSplit && <>
          <div style={{ fontSize:'0.68rem', fontWeight:700, color:'#9ca3af', textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:8 }}>Area di servizio — {aree2027 ? nomeMondo(ambiente) : 'HRS Stadio'}</div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:8, marginBottom:setLavorazioni && addingLS ? 8 : '1rem' }}>
            {areeGriglia.map(a => (
              <button key={a.id} onClick={()=>onChange({...dati,area:dati.area===a.id?null:a.id})}
                style={{ padding:'0.9rem 4px', borderRadius:14, border:dati.area===a.id?'none':'2px solid #e5e7eb',
                  background:dati.area===a.id?a.bg:'#f9fafb', color:dati.area===a.id?'#fff':'#6b7280',
                  fontWeight:800, fontSize:'0.78rem', cursor:'pointer', textAlign:'center', lineHeight:1.2 }}>
                {a.label}
              </button>
            ))}
            {/* Cella "+" per creare al volo una nuova Lavorazione Speciale HRS */}
            {setLavorazioni && (!aree2027 || mondo(ambiente).az === 'BEL') && (
              <button onClick={()=>setAddingLS(true)}
                style={{ padding:'0.9rem 4px', borderRadius:14, border:'2px dashed #cbd5e1',
                  background:'#f8fafc', color:'#475569',
                  fontWeight:800, fontSize:'0.72rem', cursor:'pointer', textAlign:'center', lineHeight:1.15,
                  display:'inline-flex', alignItems:'center', justifyContent:'center', gap:3 }}>
                <Icon name="plus" size={12}/>Lavoro speciale
              </button>
            )}
          </div>
          {/* Input inline creazione LS */}
          {setLavorazioni && addingLS && (
            <div style={{ display:'flex', gap:6, marginBottom:'1rem' }}>
              <input autoFocus value={nuovoLS} onChange={e=>setNuovoLS(e.target.value)}
                onKeyDown={e=>{ if(e.key==='Enter') confermaLS(); if(e.key==='Escape'){setAddingLS(false);setNuovoLS('');} }}
                placeholder="Nome lavorazione speciale…"
                style={{ flex:1, border:'2px solid #fcd34d', borderRadius:12, padding:'0.65rem 0.8rem', fontSize:'0.95rem', background:'#fffbeb', boxSizing:'border-box' }}/>
              <button onClick={confermaLS} disabled={!nuovoLS.trim()}
                style={{ background:'#f59e0b', color:'#fff', border:'none', borderRadius:12, padding:'0 0.9rem', fontWeight:800, fontSize:'0.85rem', cursor:nuovoLS.trim()?'pointer':'not-allowed', opacity:nuovoLS.trim()?1:0.5 }}>OK</button>
              <button onClick={()=>{setAddingLS(false);setNuovoLS('');}}
                style={{ background:'#fff', color:'#6b7280', border:'2px solid #e5e7eb', borderRadius:12, padding:'0 0.7rem', fontWeight:700, fontSize:'0.85rem', cursor:'pointer' }}>×</button>
            </div>
          )}
          {/* Cliente diverso da HRS — distinto sotto la griglia */}
          {areaAltroCliente && (() => {
            const a = areaAltroCliente;
            const selected = dati.area === a.id;
            return (
              <button onClick={()=>onChange({...dati,area:selected?null:a.id})}
                style={{ width:'100%', padding:'0.85rem 1rem', borderRadius:14,
                  border:selected?'none':`2px solid ${a.border}`,
                  background:selected?a.bg:a.light, color:selected?'#fff':'#0f766e',
                  fontWeight:800, fontSize:'0.85rem', cursor:'pointer', marginBottom:'1rem',
                  display:'inline-flex', alignItems:'center', justifyContent:'center', gap:8 }}>
                <Icon name={a.icon} size={16}/>{a.nome}
              </button>
            );
          })()}
          {altrove.length > 0 && (
            <select value={altrove.some(x=>x.aree.some(a=>a.id===dati.area)) ? dati.area : ''} onChange={e=>onChange({...dati,area:e.target.value||null})}
              style={{ width:'100%', border:'2px solid #e5e7eb', borderRadius:12, padding:'0.7rem', fontSize:'0.9rem', background:'#fff', color:'#374151', marginBottom:'1rem' }}>
              <option value="">{altrove[0].m.cantiere==='Serfontana' ? 'Ha lavorato a Serfontana…' : 'Ha lavorato allo Stadio…'}</option>
              {gruppiAltrove}
            </select>
          )}
          {dati.area && dati.area!=='ASS' && <>
            <div style={{ fontSize:'0.68rem', fontWeight:700, color:'#9ca3af', textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:8 }}>Orario</div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 80px', gap:10, marginBottom:'1rem' }}>
              {[{label:'Inizio',key:'inizio',def:'07:00'},{label:'Fine',key:'fine',def:'17:00'}].map(f=>(
                <div key={f.key}>
                  <div style={{ fontSize:'0.72rem', color:'#6b7280', marginBottom:4 }}>{f.label}</div>
                  <input type="time" value={dati[f.key]||f.def} onChange={e=>onChange({...dati,[f.key]:e.target.value})}
                    style={{ width:'100%', border:'2px solid #e5e7eb', borderRadius:12, padding:'0.75rem 0.5rem', fontSize:'1rem', background:'#f9fafb', boxSizing:'border-box' }}/>
                </div>
              ))}
              <div>
                <div style={{ fontSize:'0.72rem', color:'#6b7280', marginBottom:4 }}>Pausa'</div>
                <select value={dati.pausa ?? '30'} onChange={e=>onChange({...dati,pausa:e.target.value})}
                  style={{ width:'100%', border:'2px solid #e5e7eb', borderRadius:12, padding:'0.75rem 4px', fontSize:'1rem', background:'#f9fafb' }}>
                  {['0','15','30','45','60'].map(v=><option key={v}>{v}</option>)}
                </select>
              </div>
            </div>
            <textarea value={dati.nota||''} onChange={e=>onChange({...dati,nota:e.target.value})}
              placeholder="Nota collaboratore…" rows={2}
              style={{ width:'100%', border:'2px solid #e5e7eb', borderRadius:12, padding:'0.75rem', fontSize:'0.95rem', resize:'none', background:'#f9fafb', boxSizing:'border-box', marginBottom:'0.75rem' }}/>
            <button onClick={attivaSplit}
              style={{ width:'100%', padding:'0.7rem', borderRadius:12, border:'2px dashed #cbd5e1', background:'#f8fafc', color:'#475569', fontWeight:700, fontSize:'0.82rem', cursor:'pointer', marginBottom:'1rem' }}>
              🔀 Splitta in due o piu' aree (turno spezzato)
            </button>
          </>}
          {dati.area==='ASS' && (
            <textarea value={dati.nota||''} onChange={e=>onChange({...dati,nota:e.target.value})}
              placeholder="Motivo assenza…" rows={2}
              style={{ width:'100%', border:'2px solid #fecaca', borderRadius:12, padding:'0.75rem', fontSize:'0.95rem', resize:'none', background:'#fef2f2', boxSizing:'border-box', marginBottom:'1rem' }}/>
          )}
        </>}

        {isSplit && <>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
            <div style={{ fontSize:'0.68rem', fontWeight:700, color:'#9ca3af', textTransform:'uppercase', letterSpacing:'0.06em' }}>Turno spezzato · {oreSplit.toFixed(2)}h totali</div>
            <button onClick={()=>onChange({area:dati.segmenti[0]?.area, inizio:dati.segmenti[0]?.inizio, fine:dati.segmenti[dati.segmenti.length-1]?.fine, pausa:'30', nota:dati.nota||''})}
              style={{ fontSize:'0.7rem', background:'#fef3c7', color:'#92400e', border:'none', borderRadius:8, padding:'4px 8px', fontWeight:700, cursor:'pointer' }}>
              Torna a singolo
            </button>
          </div>
          {dati.segmenti.map((seg, idx) => {
            const areaSeg = tutteAree.find(a=>a.id===seg.area);
            const oreSeg = calcOre(seg.inizio, seg.fine, seg.pausa);
            return (
              <div key={idx} style={{ border:`2px solid ${areaSeg?.border||'#e5e7eb'}`, background:areaSeg?.light||'#f9fafb', borderRadius:14, padding:'0.75rem', marginBottom:8 }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
                  <span style={{ fontSize:'0.72rem', fontWeight:800, color:'#374151' }}>Segmento {idx+1} · {oreSeg.toFixed(2)}h</span>
                  <button onClick={()=>rmSeg(idx)}
                    style={{ background:'#fff', border:'1px solid #fecaca', color:'#dc2626', borderRadius:8, padding:'2px 8px', fontSize:'0.7rem', fontWeight:700, cursor:'pointer' }}>× Rimuovi</button>
                </div>
                <select value={seg.area||''} onChange={e=>setSeg(idx,{area:e.target.value||null})}
                  style={{ width:'100%', border:'2px solid #e5e7eb', borderRadius:10, padding:'0.6rem', fontSize:'0.9rem', background:'#fff', marginBottom:8 }}>
                  <option value="">— Seleziona area —</option>
                  {areeUtili.map(a=><option key={a.id} value={a.id}>{a.emoji} {a.nome}</option>)}
                  {gruppiAltrove}
                </select>
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 78px', gap:8 }}>
                  <input type="time" value={seg.inizio||'07:00'} onChange={e=>setSeg(idx,{inizio:e.target.value})}
                    style={{ border:'2px solid #e5e7eb', borderRadius:10, padding:'0.55rem 0.4rem', fontSize:'0.95rem', background:'#fff', boxSizing:'border-box' }}/>
                  <input type="time" value={seg.fine||'12:00'} onChange={e=>setSeg(idx,{fine:e.target.value})}
                    style={{ border:'2px solid #e5e7eb', borderRadius:10, padding:'0.55rem 0.4rem', fontSize:'0.95rem', background:'#fff', boxSizing:'border-box' }}/>
                  <select value={seg.pausa ?? '0'} onChange={e=>setSeg(idx,{pausa:e.target.value})}
                    style={{ border:'2px solid #e5e7eb', borderRadius:10, padding:'0.55rem 4px', fontSize:'0.9rem', background:'#fff', boxSizing:'border-box' }}>
                    {['0','15','30','45','60'].map(v=><option key={v}>{v}'</option>)}
                  </select>
                </div>
              </div>
            );
          })}
          <button onClick={addSeg}
            style={{ width:'100%', padding:'0.7rem', borderRadius:12, border:'2px dashed #cbd5e1', background:'#f8fafc', color:'#475569', fontWeight:700, fontSize:'0.82rem', cursor:'pointer', marginBottom:'0.75rem' }}>
            + Aggiungi segmento
          </button>
          <textarea value={dati.nota||''} onChange={e=>onChange({...dati,nota:e.target.value})}
            placeholder="Nota collaboratore…" rows={2}
            style={{ width:'100%', border:'2px solid #e5e7eb', borderRadius:12, padding:'0.75rem', fontSize:'0.95rem', resize:'none', background:'#f9fafb', boxSizing:'border-box', marginBottom:'1rem' }}/>
        </>}

        <button onClick={onChiudi}
          style={{ width:'100%', padding:'1rem', borderRadius:16, border:'none', background:(isSplit||dati.area)?(areaSingola?.bg||'#2563eb'):'#e5e7eb', color:(isSplit||dati.area)?'#fff':'#9ca3af', fontWeight:800, fontSize:'1rem', cursor:'pointer' }}>
          {(isSplit||dati.area)?'Salva':'Chiudi'}
        </button>
      </div>
    </div>
  );
}

// ── PICKER COLLABORATORI ──────────────────────────────────────────────────────
function PickerCollaboratori({ tuttiAgenti, nomiGiaPresenti, onScegli, onApri = null, onChiudi }) {
  const [cerca, setCerca] = useState('');
  const filtrati = tuttiAgenti.filter(a => a.name.toLowerCase().includes(cerca.toLowerCase()));
  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.65)', zIndex:50, display:'flex', flexDirection:'column', justifyContent:'flex-end' }}>
      <div style={{ background:'#fff', borderRadius:'24px 24px 0 0', padding:'1.25rem', maxHeight:'80vh', display:'flex', flexDirection:'column' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'1rem' }}>
          <span style={{ fontWeight:800, fontSize:'1rem', color:'#111827' }}>Aggiungi collaboratore</span>
          <button onClick={onChiudi} style={{ width:36, height:36, borderRadius:'50%', background:'#f3f4f6', border:'none', fontSize:'1.3rem', cursor:'pointer', fontWeight:700 }}>×</button>
        </div>
        <input value={cerca} onChange={e=>setCerca(e.target.value)} placeholder="Cerca nome…" autoFocus
          style={{ border:'2px solid #e5e7eb', borderRadius:14, padding:'0.85rem 1rem', fontSize:'1rem', marginBottom:'0.75rem', background:'#f9fafb' }}/>
        <div style={{ overflowY:'auto', flex:1 }}>
          {filtrati.length===0 && <div style={{ textAlign:'center', color:'#9ca3af', padding:'2rem', fontSize:'0.9rem' }}>Nessun risultato</div>}
          {filtrati.map(a => {
            const presente = nomiGiaPresenti.includes(a.name);
            return (
              <button key={a.id} onClick={()=>presente?(onApri&&onApri(a)):onScegli(a)} disabled={presente&&!onApri}
                style={{ width:'100%', textAlign:'left', padding:'0.9rem 1rem', background:'none', border:'none', borderBottom:'1px solid #f3f4f6', fontSize:'1rem', fontWeight:600,
                  color:presente&&!onApri?'#d1d5db':'#111827', cursor:presente&&!onApri?'default':'pointer' }}>
                {a.name}
                {presente && <span style={{ fontSize:'0.7rem', color:onApri?'#6b7280':'#d1d5db', marginLeft:8, fontWeight:400 }}>{onApri?'già in elenco · apri':'già pianificato'}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── MODALE CONDIVIDI ──────────────────────────────────────────────────────────
// Dal 01.01.2027 il rapporto generale e' uno per azienda: qui si sceglie quale.
export function ScegliAzienda({ onScegli, onChiudi }) {
  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.65)', zIndex:60, display:'flex', flexDirection:'column', justifyContent:'flex-end' }}
      onClick={onChiudi}>
      <div style={{ background:'#fff', borderRadius:'24px 24px 0 0', padding:'1.25rem 1.25rem 2rem' }} onClick={e=>e.stopPropagation()}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'0.5rem' }}>
          <span style={{ fontWeight:800, fontSize:'1rem', color:'#111827' }}>Quale rapporto?</span>
          <button onClick={onChiudi} style={{ width:36, height:36, borderRadius:'50%', background:'#f3f4f6', border:'none', fontSize:'1.3rem', cursor:'pointer', fontWeight:700 }}>×</button>
        </div>
        <div style={{ fontSize:'0.8rem', color:'#6b7280', marginBottom:'1rem' }}>Ognuno ha le sue ore e la carta intestata della sua azienda.</div>
        <BottoniMondi onScegli={id=>{ onScegli(id); onChiudi(); }}/>
      </div>
    </div>
  );
}

// Le righe di una sezione: una per fascia, anche se la stessa persona ci torna
// due volte nella giornata.
export const righeSezione = (agenti, dati, areaId) => agenti.flatMap(a => getSegmenti(dati[a.id]).filter(s => s.area === areaId)
  .map(s => ({ nome:a.nome, area:areaId, inizio:s.inizio, fine:s.fine, pausa:s.pausa, nota:dati[a.id]?.nota })));
function ModaleCondividi({ agenti, datiAgenti, osservazioni, lavorazioni, dataOggi, ambiente = null, onChiudi, fileSezioni = {}, nuoviFileSez = {}, anteprima = false }) {
  // Foto di una sezione: quelle gia' sul bucket + quelle scelte e non ancora inviate.
  const fotoDiArea = (areaId) => [
    ...(fileSezioni[areaId]||[])
      .filter(f => (f.mime||'').startsWith('image/'))
      .map(f => ({ src:f.url, nome:f.filename })),
    ...(nuoviFileSez[areaId]||[])
      .filter(n => (n.f?.type||'').startsWith('image/'))
      .map(n => ({ src:n.f, nome:n.f.name })),
  ];
  const tutteLeAree = [
    ...AREE_TUTTE,
    ...lavorazioni.map(l => ({...LS_BASE, id:`LS_${l.id}`, nome:l.nome}))
  ];
  // Dal 01.01.2027 si condividono solo le sezioni dell'azienda in cui si sta.
  const aree = ambiente && dueAziende(dataOggi) ? areeDiMondo(tutteLeAree, ambiente, true) : tutteLeAree;
  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.65)', zIndex:50, display:'flex', flexDirection:'column', justifyContent:'flex-end' }}>
      <div style={{ background:'#fff', borderRadius:'24px 24px 0 0', padding:'1.25rem 1.25rem 2rem' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'1rem' }}>
          <span style={{ fontWeight:800, fontSize:'1rem', color:'#111827', display:'inline-flex', alignItems:'center', gap:8 }}>
            <Icon name="share" size={18}/>{anteprima?'Anteprima per sezione':'Condividi rapporto'}
          </span>
          <button onClick={onChiudi} style={{ width:36, height:36, borderRadius:'50%', background:'#f3f4f6', border:'none', fontSize:'1.3rem', cursor:'pointer', fontWeight:700 }}>×</button>
        </div>
        <div style={{ fontSize:'0.8rem', color:'#6b7280', marginBottom:'1rem' }}>
          {anteprima
            ? 'Scegli la sezione da vedere. Il PDF include descrizione e foto, anche quelle non ancora inviate.'
            : 'Scegli la sezione da condividere:'}
        </div>
        {aree.map(area => {
          const agentiSez = agenti.filter(a => getSegmenti(datiAgenti[a.id]).some(s=>s.area===area.id));
          if (agentiSez.length===0) return null;
          // Per split: passa i dati del segmento specifico di questa area (non l'intero orario)
          const datiSez = righeSezione(agentiSez, datiAgenti, area.id);
          const oss = osservazioni[area.id]||'';
          const foto = fotoDiArea(area.id);
          return (
            <button key={area.id} onClick={()=>{ apriPdfRapporto(area, datiSez, oss, dataOggi, foto, ambiente); onChiudi(); }}
              style={{ width:'100%', display:'flex', alignItems:'center', gap:12, padding:'1rem', background:area.light, border:`1px solid ${area.border}`, borderRadius:14, marginBottom:8, cursor:'pointer' }}>
              <span style={{ color:area.bg, display:'inline-flex' }}><Icon name={area.icon} size={20}/></span>
              <div style={{ textAlign:'left', flex:1 }}>
                <div style={{ fontWeight:700, color:'#111827', fontSize:'0.9rem' }}>{area.nome}</div>
                <div style={{ fontSize:'0.75rem', color:'#6b7280' }}>
                  {agentiSez.length} collaboratori{foto.length>0?` · ${foto.length} foto`:''}
                </div>
              </div>
              <span style={{ color:'#9ca3af', display:'inline-flex', alignItems:'center' }}><Icon name="chevronRight" size={18}/></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Stili delle anteprime allegati di sezione (usati in VistaOggi).
const THUMB_BOX = { width:56, height:56, borderRadius:8, border:'1px solid #e5e7eb', padding:0, overflow:'hidden', background:'#fff', display:'block', cursor:'pointer' };
const THUMB_IMG = { width:'100%', height:'100%', objectFit:'cover', display:'block' };
const THUMB_PDF = { width:56, height:56, borderRadius:8, border:'1px solid #e5e7eb', background:'#fff', display:'flex', alignItems:'center', justifyContent:'center', fontSize:'0.62rem', fontWeight:800, color:'#dc2626', textDecoration:'none' };
const THUMB_X = { position:'absolute', top:-6, right:-6, width:20, height:20, borderRadius:'50%', background:'#fff', border:'1px solid #fecaca', color:'#dc2626', fontSize:'0.8rem', fontWeight:800, lineHeight:1, cursor:'pointer', padding:0, display:'flex', alignItems:'center', justifyContent:'center' };

// ── VISTA OGGI ────────────────────────────────────────────────────────────────
export function VistaOggi({ ambiente = 'BEL_ST', agenti, setAgenti, datiAgenti, setDatiAgenti, osservazioni, setOsservazioni, lavorazioni, setLavorazioni, tuttiAgenti, inviato, setInviato, reportOggi, setReportOggi, dataOggi, pendenzeAperte = [], onApriPendenze = () => {}, fileSezioni = {}, setFileSezioni = () => {}, nuoviFileSez = {}, setNuoviFileSez = () => {}, bozzaValutataRef = null }) {
  const [modaleAgente, setModaleAgente] = useState(null);
  const [picker, setPicker] = useState(false);
  const [addLav, setAddLav] = useState(false);
  const [nomeLav, setNomeLav] = useState('');
  const [conferma, setConferma] = useState(false);
  // Dal 01.01.2027 il generale si fa per azienda: prima si sceglie quale.
  // Nel rapporto di un reparto ci sono solo le ore fatte nelle sue aree.
  const vaiGenerale = () => apriPdfGenerale(agentiRep,datiAgenti,osservazioni,lavorazioni,dataOggi,
    dueRep ? ambiente : null);
  const [showCondividi, setShowCondividi] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [notaGen, setNotaGen] = useState('');
  const [bozzaBanner, setBozzaBanner] = useState(null);
  const [lightboxSez, setLightboxSez] = useState(null);
  const bozzaRipristinataRef = useRef(false);
  const BOZZA_KEY = `hrs-bozza-${dataOggi}`;

  const onFileSezSelected = (areaId, e) => {
    const scelti = Array.from(e.target.files || []);
    e.target.value = ''; // permette di riselezionare lo stesso file
    const gia = (fileSezioni[areaId]||[]).length + (nuoviFileSez[areaId]||[]).length;
    const validi = [];
    for (const f of scelti) {
      if (gia + validi.length >= MAX_FILE_SEZIONE) {
        alert(`Massimo ${MAX_FILE_SEZIONE} allegati per sezione.`);
        break;
      }
      if (f.size > MAX_FILE_MB * 1024 * 1024) {
        alert(`"${f.name}" supera ${MAX_FILE_MB} MB e non verra' allegato.`);
        continue;
      }
      const isImg = f.type.startsWith('image/');
      const isPdf = f.type === 'application/pdf';
      if (!isImg && !isPdf) {
        alert(`"${f.name}" non e' un tipo supportato (solo immagini e PDF).`);
        continue;
      }
      validi.push({ f, url: isImg ? URL.createObjectURL(f) : '' });
    }
    if (validi.length > 0) setNuoviFileSez(p=>({ ...p, [areaId]: [...(p[areaId]||[]), ...validi] }));
  };

  const rimuoviNuovoFile = (areaId, idx) => {
    const arr = nuoviFileSez[areaId] || [];
    if (arr[idx]?.url) URL.revokeObjectURL(arr[idx].url);
    setNuoviFileSez(p => ({ ...p, [areaId]: (p[areaId]||[]).filter((_,i)=>i!==idx) }));
  };

  // Allegato gia' caricato: va rimosso subito da storage e DB.
  const rimuoviFileCaricato = async (areaId, file) => {
    if (!window.confirm(`Eliminare "${file.filename||'allegato'}"?`)) return;
    try {
      const c = await sb();
      await c.storage.from(BUCKET_SEZIONI).remove([file.path]);
      const { error } = await c.from('hrs_report_section_files').delete().eq('id', file.id);
      if (error) throw error;
      setFileSezioni(p=>({ ...p, [areaId]: (p[areaId]||[]).filter(f=>f.id!==file.id) }));
    } catch(e) {
      console.error('Rimozione allegato:', e);
      alert('Errore durante l\'eliminazione dell\'allegato.');
    }
  };

  // Nessuno cambia ditta per la zona in cui ha lavorato.
  useEffect(() => {
    if (dueAziende(dataOggi)) setDatiAgenti(d => zoneDellaDitta(agenti, d));
  }, [agenti, datiAgenti, dataOggi, setDatiAgenti]);

  // Ripristino bozza salvata (solo se il rapporto non e' ancora stato inviato).
  // Si esegue quando cambia la data: se esiste una bozza per quella data, la applica.
  useEffect(() => {
    bozzaRipristinataRef.current = false;
    if (inviato) return;
    // Una bozza va riapplicata quando l'app riparte, non a ogni rimontaggio di
    // questa vista: cambiando tab lo stato vive gia' in App, e riapplicarla qui
    // faceva ricomparire le assegnazioni appena cancellate. La ref viene
    // invalidata da caricaDataTarget, cioe' quando il giorno si ricarica dal DB.
    if (bozzaValutataRef?.current?.[dataOggi]) return;
    if (bozzaValutataRef?.current) bozzaValutataRef.current[dataOggi] = true;
    try {
      const raw = localStorage.getItem(BOZZA_KEY);
      if (!raw) return;
      const bozza = JSON.parse(raw);
      if (!bozza) return;
      // Evita di sovrascrivere se l'utente ha gia' iniziato ad assegnare in questa sessione.
      const giaAssegnato = Object.values(datiAgenti).some(d => d && (d.area || (Array.isArray(d.segmenti) && d.segmenti.some(s=>s.area))));
      if (giaAssegnato) return;
      if (Array.isArray(bozza.extraJas) && bozza.extraJas.length > 0) {
        const ids = new Set(agenti.map(a=>a.id));
        const nuoviExtra = bozza.extraJas.filter(a => !ids.has(a.id));
        if (nuoviExtra.length > 0) setAgenti(p => [...p, ...nuoviExtra]);
      }
      if (bozza.datiAgenti && Object.keys(bozza.datiAgenti).length > 0) setDatiAgenti(bozza.datiAgenti);
      if (bozza.osservazioni && Object.keys(bozza.osservazioni).length > 0) setOsservazioni(bozza.osservazioni);
      if (Array.isArray(bozza.lavorazioni) && bozza.lavorazioni.length > 0) setLavorazioni(bozza.lavorazioni);
      if (bozza.notaGen) setNotaGen(bozza.notaGen);
      bozzaRipristinataRef.current = true;
      setBozzaBanner({ ts: bozza.ts });
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataOggi, inviato]);

  // Autosalvataggio debounced della bozza corrente in localStorage.
  useEffect(() => {
    if (inviato) return;
    const t = setTimeout(() => {
      try {
        const extraJas = agenti.filter(a => a.extra === true);
        const hasQualcosa = extraJas.length > 0
          || Object.values(datiAgenti).some(d => d && (d.area || (Array.isArray(d.segmenti) && d.segmenti.some(s=>s.area)) || d.nota))
          || Object.values(osservazioni).some(v => v)
          || lavorazioni.length > 0
          || notaGen;
        if (hasQualcosa) {
          localStorage.setItem(BOZZA_KEY, JSON.stringify({
            ts: Date.now(), extraJas, datiAgenti, osservazioni, lavorazioni, notaGen
          }));
        } else if (localStorage.getItem(BOZZA_KEY)) {
          // Tutto deselezionato: la bozza va eliminata, non lasciata com'era.
          // Altrimenti al rientro nel tab veniva ripristinata la versione
          // precedente e le assegnazioni cancellate ricomparivano.
          localStorage.removeItem(BOZZA_KEY);
          setBozzaBanner(null);
        }
      } catch {}
    }, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agenti, datiAgenti, osservazioni, lavorazioni, notaGen, inviato, dataOggi]);

  const scartaBozza = () => {
    try { localStorage.removeItem(BOZZA_KEY); } catch {}
    setBozzaBanner(null);
    setDatiAgenti({}); setOsservazioni({}); setLavorazioni([]); setNotaGen('');
    // Rimuovi solo gli extra JAS aggiunti; i pianificati restano.
    setAgenti(p => p.filter(a => !a.extra));
    bozzaRipristinataRef.current = false;
  };

  const upd = (id,d) => setDatiAgenti(p=>({...p,[id]:d}));
  // Un agente e' "assegnato" se ha un'area (formato semplice) o almeno un segmento con area (formato split).
  const isAssegnato = ag => {
    const d = datiAgenti[ag.id];
    if (!d) return false;
    if (Array.isArray(d.segmenti)) return d.segmenti.some(s=>s.area);
    return !!d.area;
  };
  const dueRep = dueAziende(dataOggi);
  const agentiRep = dueRep
    ? agenti.filter(a => inReparto(a.reparti, getSegmenti(datiAgenti[a.id]), ambiente))
    : agenti;
  const nonAss = agentiRep.filter(a=>!isAssegnato(a) || (dueRep && daAssegnareIn(getSegmenti(datiAgenti[a.id]), ambiente)));
  const assegnati = agentiRep.length - nonAss.length;
  const agenteAperto = modaleAgente!==null ? agenti.find(a=>a.id===modaleAgente) : null;

  const doInvia = async () => {
    setSalvando(true);
    try {
      const c = await sb();
      // Per extra di JAS: agent_id è preservato (è un vero agente dal DB) — serve per creare shift PLAN
      // Solo gli extra "manuali" (digitati a mano, id stringa tipo "extra_xxx") avrebbero agent_id null
      // Espande ogni collaboratore in 1 o piu' entries a seconda dei segmenti.
      // Formato semplice → 1 entry (come prima). Formato split → 1 entry per segmento.
      const nomeLS = code => (code||'').startsWith('LS_') ? lavorazioni.find(l=>`LS_${l.id}`===code)?.nome || null : null;
      const entries = agenti.flatMap(ag => {
        const d = datiAgenti[ag.id]||{};
        const isMan = ag.extra && typeof ag.id === 'string' && ag.id.startsWith('extra_');
        const base = {
          // Gli interinali vanno sul collaboratore dell'agenzia; il nome
          // della persona viaggia nel nome della riga.
          agent_id: isMan ? null : (ag.agenteId || ag.id),
          agent_name: ag.nome,
          is_extra: ag.extra||false,
          shift_inizio: ag.shift_inizio||null,
          shift_fine: ag.shift_fine||null,
        };
        const segs = getSegmenti(d);
        return segs.filter(s=>s.area).map((s, idx) => ({
          ...base,
          area: s.area,
          lavorazione_nome: nomeLS(s.area),
          inizio: s.inizio || null,
          fine: s.fine || null,
          pausa: parseInt(s.pausa ?? 30),
          // La nota "collaboratore" va sulla prima entry per non duplicarla nel PDF.
          nota: idx === 0 ? (d.nota || null) : null,
        }));
      });

      const sections = Object.entries(osservazioni).filter(([,v])=>v).map(([area,osservazione])=>({
        area, osservazione,
        lavorazione_nome: area.startsWith('LS_') ? lavorazioni.find(l=>`LS_${l.id}`===area)?.nome : null
      }));

      let reportId;
      if (reportOggi) {
        // Verifica che il rapporto esista ancora in DB (potrebbe essere stato eliminato da admin)
        const { data:existing } = await c.from('hrs_reports').select('id').eq('id',reportOggi.id).maybeSingle();
        if (existing) {
          await c.from('hrs_reports').update({ updated_at:new Date().toISOString(), version:(reportOggi.version||1)+1, nota_generale:notaGen, status:'corrected' }).eq('id',reportOggi.id);
          reportId = reportOggi.id;
          await c.from('hrs_report_entries').delete().eq('report_id',reportId);
          await c.from('hrs_report_sections').delete().eq('report_id',reportId);
        } else {
          // Rapporto eliminato da admin — crea nuovo
          const { data } = await c.from('hrs_reports').insert({ date:dataOggi, nota_generale:notaGen, status:'submitted', version:1 }).select().single();
          reportId = data.id;
        }
      } else {
        const { data } = await c.from('hrs_reports').insert({ date:dataOggi, nota_generale:notaGen, status:'submitted', version:1 }).select().single();
        reportId = data.id;
      }
      if (entries.length>0) {
        const { data: insertedEntries } = await c.from('hrs_report_entries').insert(entries.map(e=>({...e,report_id:reportId}))).select();

        // Per ogni extra con agent_id valido (non manuale): crea/aggiorna la shift PLAN.
        // Nota: se l'agente ha un turno SPLIT (piu' entries per stesso agent_id),
        // aggreghiamo in un'unica shift con start=min, end=max, actual_h=somma segmenti.
        const extrasByAgent = {};
        (insertedEntries||[]).forEach(e => {
          if (!(e.is_extra && e.agent_id && e.area !== 'ASS' && e.inizio && e.fine)) return;
          if (!extrasByAgent[e.agent_id]) extrasByAgent[e.agent_id] = [];
          extrasByAgent[e.agent_id].push(e);
        });
        const extraAgentIds = Object.keys(extrasByAgent);
        if (extraAgentIds.length > 0) {
          try {
            // Il servizio lo dice l'area (prima si prendeva il primo «Stadio»
            // che capitava). Chi ha lavorato per due servizi ha due turni.
            const { data: svcTutti } = await c.from('services').select('id,name').ilike('name','%HRS%');
            for (const agId of extraAgentIds) {
              const perServizio = new Map();
              extrasByAgent[agId].forEach(e => {
                const svc = servizioDiArea(e.area, dataOggi, svcTutti);
                if (!svc) { console.warn('Nessun servizio di PLAN per area', e.area); return; }
                if (!perServizio.has(svc.id)) perServizio.set(svc.id, []);
                perServizio.get(svc.id).push(e);
              });
              const { data: esistenti } = await c.from('shifts')
                .select('id, from_hrs_extra, service_id')
                .eq('agent_id', agId).eq('date', dataOggi);
              for (const [svcId, lista] of perServizio) {
                const segs = lista.sort((a,b)=>String(a.inizio).localeCompare(String(b.inizio)));
                const startAgg = segs[0].inizio;
                const endAgg = segs[segs.length-1].fine;
                const oreAgg = segs.reduce((t,s)=>t+calcOre(s.inizio,s.fine,s.pausa), 0);
                const notesAgg = segs.length > 1
                  ? `Split HRS: ${segs.map(s=>`${s.area} ${String(s.inizio).slice(0,5)}-${String(s.fine).slice(0,5)}`).join(' + ')}`
                  : 'Aggiunto come extra da JAS via HRS';
                // Prima del 2027 vale qualunque turno del giorno, come sempre.
                const gia = (esistenti||[]).find(x=>x.service_id===svcId)
                  || (String(dataOggi) < DATA_DUE_AZIENDE ? (esistenti||[])[0] : null);
                let shiftId = gia ? gia.id : null;
                if (gia && gia.from_hrs_extra) {
                  await c.from('shifts').update({ start_time:startAgg, end_time:endAgg, actual_h:oreAgg, notes:notesAgg }).eq('id', gia.id);
                } else if (!gia) {
                  const { data: newShift } = await c.from('shifts').insert({
                    agent_id: agId, service_id: svcId, date: dataOggi,
                    start_time: startAgg, end_time: endAgg, actual_h: oreAgg,
                    notes: notesAgg, from_hrs_extra: true,
                  }).select().single();
                  if (newShift) shiftId = newShift.id;
                }
                // Linka tutte le entries (una per segmento) alla stessa shift.
                if (shiftId) for (const s of segs) {
                  await c.from('hrs_report_entries').update({ linked_shift_id: shiftId }).eq('id', s.id);
                }
              }
            }
          } catch(e) { console.warn('Shift autocreate error:', e); }
        }
      }
      if (sections.length>0) await c.from('hrs_report_sections').insert(sections.map(s=>({...s,report_id:reportId})));

      // Upload degli allegati di sezione scelti in questa sessione.
      // Nota: gli allegati gia' caricati NON vengono toccati (a differenza di
      // entries/sections, che vengono ricreate a ogni invio).
      let fileFalliti = 0;
      const caricatiPerArea = {};
      const daRiprovare = {};   // allegati non caricati: restano in coda
      const urlDaLiberare = []; // anteprime locali dei soli allegati andati a buon fine
      for (const [areaId, arr] of Object.entries(nuoviFileSez)) {
        for (const voce of (arr||[])) {
          const { f } = voce;
          try {
            const extMatch = /\.([a-z0-9]+)$/i.exec(f.name || '');
            const ext = extMatch ? extMatch[1].toLowerCase() : (f.type === 'application/pdf' ? 'pdf' : 'jpg');
            const objPath = `${reportId}/${areaId}/${generaUuid()}.${ext}`;
            const { error: upErr } = await c.storage.from(BUCKET_SEZIONI).upload(objPath, f, {
              cacheControl: '3600',
              upsert: false,
              contentType: f.type || 'application/octet-stream',
            });
            if (upErr) throw upErr;
            const { data: row, error: dbErr } = await c.from('hrs_report_section_files').insert({
              report_id: reportId,
              area: areaId,
              path: objPath,
              filename: f.name,
              mime: f.type,
              size: f.size,
              uploaded_by_name: 'JAS',
            }).select().single();
            if (dbErr) throw dbErr;
            const { data: urlData } = c.storage.from(BUCKET_SEZIONI).getPublicUrl(objPath);
            if (!caricatiPerArea[areaId]) caricatiPerArea[areaId] = [];
            caricatiPerArea[areaId].push({ ...row, url: urlData?.publicUrl || '' });
            if (voce.url) urlDaLiberare.push(voce.url);
          } catch(e) {
            console.warn('Upload allegato sezione:', e);
            fileFalliti++;
            if (!daRiprovare[areaId]) daRiprovare[areaId] = [];
            daRiprovare[areaId].push(voce);
          }
        }
      }
      if (Object.keys(caricatiPerArea).length > 0) {
        setFileSezioni(p => {
          const next = { ...p };
          Object.entries(caricatiPerArea).forEach(([areaId, nuovi]) => {
            next[areaId] = [...(next[areaId]||[]), ...nuovi];
          });
          return next;
        });
      }
      // Libera le anteprime locali dei soli caricati: da qui si leggono dal bucket.
      urlDaLiberare.forEach(u => URL.revokeObjectURL(u));
      setNuoviFileSez(daRiprovare);
      if (fileFalliti > 0) alert(`Attenzione: ${fileFalliti} allegato/i non e' stato caricato e resta in attesa. Il rapporto e' stato inviato comunque: reinvia per riprovare il caricamento.`);

      const isCorr = !!reportOggi;
      const newVersion = reportOggi ? (reportOggi.version||1)+1 : 1;
      const totOre = entries.filter(e=>e.area!=='ASS').reduce((t,e)=>t+calcOre(e.inizio,e.fine,e.pausa),0);
      const numAg = entries.length;

      // Salva revisione cronologia
      try {
        await c.from('hrs_report_revisions').insert({ report_id:reportId, version:newVersion, num_agenti:numAg, total_ore:totOre.toFixed(2) });
      } catch(e) { console.warn('Revision save:', e); }

      const oraInvio = new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});
      await sendTelegram(`${isCorr?`🔄 <b>RAPPORTO CORRETTO</b> (v${newVersion})`:'📋 JAS ha inviato il <b>rapporto</b>'} HRS del ${fmtDateLong(dataOggi)} · ${oraInvio} · ${numAg} col. · ${totOre.toFixed(2)}h`);
      setInviato(true);
      setReportOggi({ id:reportId, date:dataOggi, submitted_at:reportOggi?.submitted_at||new Date().toISOString(), updated_at:new Date().toISOString(), version:newVersion, status:isCorr?'corrected':'submitted' });
      // Rapporto inviato → bozza non serve piu'
      try { localStorage.removeItem(BOZZA_KEY); } catch {}
      setBozzaBanner(null);
    } catch(e) { console.error(e); alert('Errore durante il salvataggio. Riprova.'); }
    setSalvando(false); setConferma(false);
  };

  const renderSezione = (area) => {
    // Un agente appare in una sezione se ha almeno un segmento con quell'area.
    const agentiSez = agentiRep.filter(a=>getSegmenti(datiAgenti[a.id]).some(s=>s.area===area.id)).sort((a,b)=>(a.nome||'').localeCompare(b.nome||'','it'));
    return (
      <div key={area.id} style={{ marginBottom:'1rem' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', background:area.light, border:`1px solid ${area.border}`, borderRadius:14, padding:'0.75rem 1rem', marginBottom:6 }}>
          <span style={{ fontWeight:700, color:'#111827', display:'inline-flex', alignItems:'center', gap:8 }}>
            <span style={{ color:area.bg, display:'inline-flex' }}><Icon name={area.icon} size={20}/></span>
            {area.nome}
          </span>
          <span style={{ background:area.bg, color:'#fff', borderRadius:99, padding:'2px 10px', fontSize:'0.75rem', fontWeight:700 }}>{agentiSez.length}</span>
        </div>
        {agentiSez.length===0 && <div style={{ textAlign:'center', color:'#9ca3af', fontSize:'0.78rem', padding:'0.5rem', fontStyle:'italic' }}>Nessun collaboratore assegnato</div>}
        {agentiSez.map(ag => {
          const d = datiAgenti[ag.id]||{};
          const segs = getSegmenti(d);
          const seg = segs.find(s=>s.area===area.id) || {};
          const hasSplit = segs.length > 1;
          return (
            <button key={ag.id} onClick={()=>setModaleAgente(ag.id)}
              style={{ width:'100%', display:'flex', justifyContent:'space-between', alignItems:'center', background:area.light, border:`1px solid ${area.border}`, borderRadius:12, padding:'0.8rem 1rem', marginBottom:4, cursor:'pointer' }}>
              <div style={{ textAlign:'left' }}>
                <div style={{ fontWeight:600, color:'#111827', fontSize:'0.9rem' }}>
                  {ag.nome}
                  {hasSplit && <span style={{ background:'#e0e7ff', color:'#4338ca', fontSize:'0.62rem', padding:'1px 6px', borderRadius:99, fontWeight:700, marginLeft:6 }}>SPLIT</span>}
                </div>
                {area.id!=='ASS'&&seg.inizio && <div style={{ fontSize:'0.72rem', color:'#6b7280', marginTop:1 }}>{seg.inizio}–{seg.fine} · p.{seg.pausa ?? 0}'</div>}
                {area.id==='ASS' && <div style={{ fontSize:'0.72rem', color:'#dc2626', marginTop:1 }}>{d.nota||'Assente'}</div>}
                {d.nota&&area.id!=='ASS' && <div style={{ fontSize:'0.7rem', color:'#9ca3af', marginTop:1 }}>📝 {d.nota}</div>}
              </div>
              <span style={{ color:'#9ca3af', display:'inline-flex', alignItems:'center' }}><Icon name="chevronRight" size={18}/></span>
            </button>
          );
        })}
        <div style={{ position:'relative', marginTop:2 }}>
          <textarea value={osservazioni[area.id]||''} onChange={e=>setOsservazioni(p=>({...p,[area.id]:e.target.value}))}
            placeholder={`Lavoro svolto presso ${area.nome}…`} rows={3}
            style={{ width:'100%', border:`1px solid ${area.border}`, borderRadius:12, padding:'0.6rem 44px 0.6rem 0.8rem', fontSize:'0.85rem', resize:'none', background:area.light, boxSizing:'border-box' }}/>
          <MicButton size={32}
            style={{ position:'absolute', right:6, bottom:6 }}
            onAppendText={(t)=>setOsservazioni(p=>{
              const prev = p[area.id]||'';
              const sep = prev && !/[\s.,;:!?]$/.test(prev) ? ' ' : '';
              return { ...p, [area.id]: (prev + sep + t) };
            })}/>
        </div>
        {/* Allegati della sezione: foto del lavoro svolto o PDF */}
        {(() => {
          const caricati = fileSezioni[area.id] || [];
          const nuovi = nuoviFileSez[area.id] || [];
          const nTot = caricati.length + nuovi.length;
          const pieno = nTot >= MAX_FILE_SEZIONE;
          const inputId = `file-sez-${area.id}`;
          return (
            <div style={{ marginTop:6 }}>
              {nTot > 0 && (
                <div style={{ display:'flex', flexWrap:'wrap', gap:10, marginBottom:8 }}>
                  {caricati.map(f => (
                    <div key={f.id} style={{ position:'relative' }}>
                      {(f.mime||'').startsWith('image/')
                        ? <button onClick={()=>setLightboxSez(f)} style={THUMB_BOX}>
                            <img src={f.url} alt={f.filename} style={THUMB_IMG}/>
                          </button>
                        : <a href={f.url} target="_blank" rel="noopener noreferrer" style={THUMB_PDF}>PDF</a>}
                      <button onClick={()=>rimuoviFileCaricato(area.id, f)} style={THUMB_X} title="Elimina allegato">×</button>
                    </div>
                  ))}
                  {nuovi.map((n, i) => (
                    <div key={`${n.f.name}-${i}`} style={{ position:'relative' }}>
                      {n.url
                        ? <button onClick={()=>setLightboxSez({ url:n.url, filename:n.f.name })} style={THUMB_BOX}>
                            <img src={n.url} alt={n.f.name} style={THUMB_IMG}/>
                          </button>
                        : <div style={THUMB_PDF}>PDF</div>}
                      <span style={{ position:'absolute', bottom:-5, left:0, right:0, textAlign:'center', fontSize:'0.55rem', fontWeight:800, color:'#b45309', background:'#fffbeb', border:'1px solid #fde68a', borderRadius:4 }}>DA INVIARE</span>
                      <button onClick={()=>rimuoviNuovoFile(area.id, i)} style={THUMB_X} title="Rimuovi">×</button>
                    </div>
                  ))}
                </div>
              )}
              {pieno ? (
                <div style={{ fontSize:'0.7rem', color:'#9ca3af', fontStyle:'italic', textAlign:'center', padding:'0.4rem' }}>
                  Massimo {MAX_FILE_SEZIONE} allegati per sezione
                </div>
              ) : (
                <>
                  <label htmlFor={inputId}
                    style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, padding:'0.55rem', borderRadius:10, border:`2px dashed ${area.border}`, background:'#fff', color:'#475569', fontWeight:700, fontSize:'0.75rem', cursor:'pointer' }}>
                    <Icon name="plus" size={14}/>Foto del lavoro svolto{nTot>0?` (${nTot}/${MAX_FILE_SEZIONE})`:''}
                  </label>
                  <input id={inputId} type="file" accept="image/*,application/pdf" multiple
                    onChange={e=>onFileSezSelected(area.id, e)} style={{ display:'none' }}/>
                </>
              )}
              {nuovi.length > 0 && (
                <div style={{ fontSize:'0.68rem', color:'#b45309', marginTop:4, textAlign:'center' }}>
                  ⚠️ {nuovi.length===1?'1 allegato viene caricato':`${nuovi.length} allegati vengono caricati`} all'invio del rapporto
                </div>
              )}
            </div>
          );
        })()}
      </div>
    );
  };

  return (
    <div style={{ flex:1, display:'flex', flexDirection:'column', overflow:'hidden', position:'relative' }}>
      {/* Barra progresso */}
      <div style={{ background:'#fff', padding:'0.5rem 1rem', borderBottom:'1px solid #f3f4f6', flexShrink:0 }}>
        <div style={{ display:'flex', justifyContent:'space-between', fontSize:'0.78rem', color:'#6b7280', marginBottom:4 }}>
          <span><b style={{ color:'#111827' }}>{assegnati}</b>/{agentiRep.length} assegnati</span>
          {inviato && <span style={{ color:'#16a34a', fontWeight:700 }}>✓ Rapporto inviato</span>}
        </div>
        <div style={{ height:6, background:'#f3f4f6', borderRadius:99 }}>
          <div style={{ height:'100%', background:ORANGE, borderRadius:99, width:`${agentiRep.length?(assegnati/agentiRep.length)*100:0}%`, transition:'width 0.3s' }}/>
        </div>
      </div>

      {/* Scroll */}
      <div style={{ flex:1, overflowY:'auto', padding:'1rem', paddingBottom:140 }}>
        {/* Riepilogo pendenze aperte — visibile solo se ce ne sono */}
        {pendenzeAperte.length > 0 && (() => {
          const highCount = pendenzeAperte.filter(p=>p.priority==='high').length;
          const bg = highCount>0 ? '#fef2f2' : '#fffbeb';
          const border = highCount>0 ? '#fecaca' : '#fde68a';
          const accent = highCount>0 ? '#dc2626' : '#d97706';
          return (
            <button onClick={onApriPendenze}
              style={{ width:'100%', display:'flex', alignItems:'center', gap:10, background:bg, border:`1px solid ${border}`, borderLeft:`4px solid ${accent}`, borderRadius:12, padding:'0.75rem 0.9rem', marginBottom:'0.75rem', cursor:'pointer', textAlign:'left' }}>
              <span style={{ color:accent, display:'inline-flex' }}><Icon name="tasks" size={22}/></span>
              <div style={{ flex:1 }}>
                <div style={{ fontWeight:800, color:accent, fontSize:'0.9rem' }}>
                  {pendenzeAperte.length} pendenz{pendenzeAperte.length===1?'a':'e'} apert{pendenzeAperte.length===1?'a':'e'}
                  {highCount > 0 && <span style={{ marginLeft:6, background:'#dc2626', color:'#fff', fontSize:'0.62rem', padding:'2px 7px', borderRadius:99, fontWeight:800, letterSpacing:'0.04em' }}>{highCount} URGENTE{highCount>1?'S':''}</span>}
                </div>
                <div style={{ fontSize:'0.72rem', color:'#6b7280', marginTop:2 }}>Tap per vedere e risolvere</div>
              </div>
              <span style={{ color:'#9ca3af', display:'inline-flex', alignItems:'center' }}><Icon name="chevronRight" size={18}/></span>
            </button>
          );
        })()}
        {/* Banner bozza ripristinata */}
        {bozzaBanner && !inviato && (
          <div style={{ display:'flex', alignItems:'center', gap:10, background:'#eff6ff', border:'1px solid #bfdbfe', borderRadius:12, padding:'0.7rem 0.9rem', marginBottom:'0.75rem' }}>
            <span style={{ fontSize:'1.15rem' }}>💾</span>
            <div style={{ flex:1, fontSize:'0.78rem', color:'#1e40af', lineHeight:1.3 }}>
              <div style={{ fontWeight:700 }}>Bozza ripristinata</div>
              <div style={{ opacity:0.8, fontSize:'0.72rem' }}>Salvata automaticamente {new Date(bozzaBanner.ts).toLocaleString('it-IT',{hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit'})}</div>
            </div>
            <button onClick={()=>{ if(window.confirm('Scartare la bozza e ricominciare da zero?')) scartaBozza(); }}
              style={{ background:'#fff', border:'1px solid #bfdbfe', color:'#1e40af', borderRadius:8, padding:'4px 10px', fontSize:'0.72rem', fontWeight:700, cursor:'pointer' }}>
              Scarta
            </button>
            <button onClick={()=>setBozzaBanner(null)}
              style={{ background:'transparent', border:'none', color:'#1e40af', fontSize:'1.1rem', fontWeight:700, cursor:'pointer', padding:'0 4px' }}>×</button>
          </div>
        )}
        {/* Non assegnati */}
        {nonAss.length>0 && (
          <div style={{ background:'#fefce8', border:'1px solid #fde68a', borderRadius:16, padding:'0.75rem', marginBottom:'1rem' }}>
            <div style={{ fontWeight:700, color:'#92400e', fontSize:'0.8rem', marginBottom:8 }}>⚠️ Da assegnare ({nonAss.length})</div>
            {nonAss.map(ag => (
              <button key={ag.id} onClick={()=>setModaleAgente(ag.id)}
                style={{ width:'100%', display:'flex', justifyContent:'space-between', alignItems:'center', background:'#fff', border:'1px solid #fde68a', borderRadius:12, padding:'0.85rem 1rem', marginBottom:6, cursor:'pointer' }}>
                <div>
                  <div style={{ fontWeight:600, color:'#111827' }}>
                    {ag.nome}
                    {ag.ca && <span style={{ background:'#f7fee7', color:'#4d7c0f', border:'1px solid #d9f99d', fontSize:'0.62rem', padding:'1px 7px', borderRadius:99, fontWeight:700, marginLeft:6, whiteSpace:'nowrap' }}>Controllo accessi</span>}
                  </div>
                  {ag.shift_inizio && <div style={{ fontSize:'0.72rem', color:'#9ca3af', marginTop:1 }}>Piano: {pianoRiga(ag)}</div>}
                  {ag.telefono && <div style={{ fontSize:'0.72rem', color:'#6b7280', marginTop:1, display:'inline-flex', alignItems:'center', gap:4 }}><Icon name="phone" size={12}/>{ag.telefono}</div>}
                </div>
                <span style={{ color:'#9ca3af', display:'inline-flex', alignItems:'center' }}><Icon name="chevronRight" size={18}/></span>
              </button>
            ))}
          </div>
        )}

        {/* Sezioni. Dal 01.01.2027 sono divise fra le due aziende: a decidere
            e' l'area, quindi chi lavora in due aree di aziende diverse appare
            in tutt'e due le sezioni. "Assente" resta fuori da tutt'e due. */}
        {(() => {
          const legacyVive = AREE_LEGACY.filter(a=>agentiRep.some(ag=>getSegmenti(datiAgenti[ag.id]).some(s=>s.area===a.id)));
          // Lavori Speciali: quelli che JAS crea al volo, sempre di BELOEDIL,
          // nel cantiere in cui li ha creati.
          const lavMondo = dueRep ? lavorazioni.filter(l=>mondoDiArea(`LS_${l.id}`)===ambiente) : lavorazioni;
          const bloccoLavoriSpeciali = (
          <div key="LS" style={{ marginBottom:'1rem' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
              <span style={{ fontWeight:700, color:'#b45309', display:'inline-flex', alignItems:'center', gap:6 }}>
                <Icon name="wrench" size={18}/>Lavori Speciali
              </span>
              <button onClick={()=>setAddLav(true)} style={{ background:'#fef3c7', color:'#92400e', border:'none', borderRadius:10, padding:'0.4rem 0.8rem', fontWeight:700, fontSize:'0.8rem', cursor:'pointer' }}>+ Aggiungi</button>
            </div>
            {addLav && (
              <div style={{ display:'flex', gap:8, marginBottom:8 }}>
                <input autoFocus placeholder="Nome lavorazione…" value={nomeLav} onChange={e=>setNomeLav(e.target.value)}
                  style={{ flex:1, border:'2px solid #fcd34d', borderRadius:12, padding:'0.7rem', fontSize:'1rem', background:'#fffbeb' }}/>
                <button onClick={()=>{ if(nomeLav.trim()){setLavorazioni(p=>[...p,{id:nuovoIdLavoro(dueRep?ambiente:null),nome:nomeLav.trim()}]);setNomeLav('');setAddLav(false);}}}
                  style={{ background:'#f59e0b', color:'#fff', border:'none', borderRadius:12, padding:'0.7rem 1rem', fontWeight:700, cursor:'pointer' }}>OK</button>
              </div>
            )}
            {lavMondo.length===0&&!addLav && <div style={{ textAlign:'center', color:'#9ca3af', fontSize:'0.78rem', fontStyle:'italic', padding:'0.5rem' }}>Nessuna lavorazione aggiunta</div>}
            {lavMondo.map(lav=>renderSezione({...LS_BASE, id:`LS_${lav.id}`, nome:lav.nome}))}
          </div>
          );
          if (!dueAziende(dataOggi)) return (
            <>
              {areeDelGiorno(dataOggi).map(a=>renderSezione(a))}
              {legacyVive.map(a=>renderSezione(a))}
              {bloccoLavoriSpeciali}
            </>
          );
          // Un ambiente alla volta: solo le aree del reparto. Chi lavora anche
          // nell'altro si vede di la', con le ore che ha fatto di la'.
          const assente = AREE_FISSE.find(a=>a.id==='ASS');
          const sue = areeDiMondo([...areeDelGiorno(dataOggi), ...legacyVive], ambiente);
          return (
            <>
              {sue.map(a=>renderSezione(a))}
              {mondo(ambiente)?.az==='BEL' && bloccoLavoriSpeciali}
              {assente && renderSezione(assente)}
            </>
          );
        })()}

        {/* Nota generale */}
        <div style={{ marginBottom:'1rem' }}>
          <div style={{ fontSize:'0.72rem', fontWeight:700, color:'#6b7280', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:6 }}>📝 Nota generale</div>
          <textarea value={notaGen} onChange={e=>setNotaGen(e.target.value)}
            placeholder="Note generali sull'impiego (opzionale)…" rows={3}
            style={{ width:'100%', border:'2px solid #e5e7eb', borderRadius:14, padding:'0.75rem', fontSize:'0.95rem', resize:'none', background:'#f9fafb', boxSizing:'border-box' }}/>
        </div>

        {/* Aggiungi da PLAN */}
        <button onClick={()=>setPicker(true)}
          style={{ width:'100%', border:'2px dashed #d1d5db', borderRadius:16, padding:'1rem', color:'#6b7280', fontWeight:600, background:'none', cursor:'pointer', marginBottom:'1rem' }}>
          + Aggiungi collaboratore da PLAN
        </button>
      </div>

      {/* Bottone fisso */}
      <div style={{ position:'absolute', bottom:0, left:0, right:0, padding:'1rem', background:'#fff', borderTop:'1px solid #f3f4f6', boxShadow:'0 -4px 12px rgba(0,0,0,0.08)' }}>
        {inviato ? (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            <div style={{ display:'flex', gap:8 }}>
              <button onClick={vaiGenerale}
                style={{ flex:1, padding:'0.85rem', borderRadius:14, border:'none', background:'#7c3aed', color:'#fff', fontWeight:700, fontSize:'0.82rem', cursor:'pointer' }}>
                📄 PDF {dueAziende(dataOggi) ? mondo(ambiente).cantiere : 'Generale'}
              </button>
              <button onClick={()=>setShowCondividi(true)}
                style={{ flex:1, padding:'0.85rem', borderRadius:14, border:'none', background:'#16a34a', color:'#fff', fontWeight:700, fontSize:'0.82rem', cursor:'pointer', display:'inline-flex', alignItems:'center', justifyContent:'center', gap:6 }}>
                <Icon name="share" size={16}/> Condividi sezione
              </button>
            </div>
            <button onClick={()=>{setInviato(false);setConferma(false);}}
              style={{ width:'100%', padding:'0.85rem', borderRadius:14, border:'none', background:ORANGE_DARK, color:'#fff', fontWeight:700, fontSize:'0.9rem', cursor:'pointer', display:'inline-flex', alignItems:'center', justifyContent:'center', gap:6 }}>
              <Icon name="edit" size={16}/>Correggi e Reinvia
            </button>
          </div>
        ) : conferma ? (
          <div>
            <div style={{ background:'#fff7ed', border:`2px solid ${ORANGE}`, borderRadius:14, padding:'0.9rem 1rem', marginBottom:12, textAlign:'center' }}>
              <div style={{ fontSize:'0.72rem', fontWeight:700, color:ORANGE_DARK, textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:4 }}>Stai inviando il rapporto del</div>
              <div style={{ fontSize:'1.05rem', fontWeight:900, color:'#111827' }}>{fmtDateLong(dataOggi)}</div>
              <div style={{ fontSize:'0.72rem', color:'#6b7280', marginTop:4 }}>Se la data è sbagliata, annulla e seleziona il giorno corretto dalla vista Settimana.</div>
            </div>
            <div style={{ display:'flex', gap:10 }}>
              <button onClick={()=>setConferma(false)} style={{ flex:1, padding:'1rem', borderRadius:16, border:'2px solid #d1d5db', background:'#fff', color:'#374151', fontWeight:700, fontSize:'0.9rem', cursor:'pointer' }}>Annulla</button>
              <button onClick={doInvia} disabled={salvando}
                style={{ flex:1, padding:'1rem', borderRadius:16, border:'none', background:'#16a34a', color:'#fff', fontWeight:700, fontSize:'0.9rem', cursor:'pointer', opacity:salvando?0.7:1 }}>
                {salvando?'Invio…':'✓ Conferma'}
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            {assegnati > 0 && (
              <div style={{ display:'flex', gap:8 }}>
                <button onClick={vaiGenerale}
                  style={{ flex:1, padding:'0.85rem 0.5rem', borderRadius:14, border:`2px solid #7c3aed`, background:'transparent', color:'#7c3aed', fontWeight:700, fontSize:'0.82rem', cursor:'pointer' }}>
                  👁 {dueAziende(dataOggi) ? mondo(ambiente).cantiere : 'Generale'}
                </button>
                <button onClick={()=>setShowCondividi(true)}
                  style={{ flex:1, padding:'0.85rem 0.5rem', borderRadius:14, border:'2px solid #16a34a', background:'transparent', color:'#16a34a', fontWeight:700, fontSize:'0.82rem', cursor:'pointer' }}>
                  👁 Per sezione
                </button>
              </div>
            )}
            <button onClick={()=>{
              // Il rapporto parte intero, per tutt'e due i reparti: chi non e'
              // assegnato (anche di la') ne resterebbe fuori senza che si veda.
              const senza = agenti.filter(a=>!isAssegnato(a));
              if(senza.length>0){
                const altrove = dueRep ? MONDI.filter(m=>m.id!==ambiente)
                  .map(m=>({ m, chi:senza.filter(a=>a.reparti?.includes(m.id)) })).filter(x=>x.chi.length) : [];
                alert(`Ci sono ${senza.length} collaboratori non ancora assegnati. Assegnali prima di inviare.`
                  + altrove.map(({m,chi})=>`\n\n${nomeMondo(m.id)}: ${chi.map(a=>a.nome).join(', ')}`).join(''));
                return;
              }
              // Pianificato in piu' mondi ma con le ore solo in qualcuno.
              const manca = a => (a.reparti||[]).filter(m=>inReparto(a.reparti, getSegmenti(datiAgenti[a.id]), m) && daAssegnareIn(getSegmenti(datiAgenti[a.id]), m));
              const meta = dueRep ? agenti.filter(a=>manca(a).length) : [];
              if(meta.length>0 && !window.confirm(`In PLAN sono pianificati anche altrove, ma quelle ore mancano:\n\n${meta.map(a=>`${a.nome} → ${manca(a).map(nomeMondo).join(', ')}`).join('\n')}\n\nInvio lo stesso?`)) return;
              setConferma(true);
            }} style={{ width:'100%', padding:'1.1rem', borderRadius:16, border:'none', background:ORANGE, color:'#fff', fontWeight:800, fontSize:'1.1rem', cursor:'pointer', display:'inline-flex', alignItems:'center', justifyContent:'center', gap:8 }}>
              <Icon name="share" size={18}/>Invia Rapporto
            </button>
          </div>
        )}
      </div>

      {/* Modali */}
      {modaleAgente!==null && agenteAperto && (
        <ModaleAgente dataOggi={dataOggi} ambiente={dueRep?ambiente:null} agente={agenteAperto} dati={datiAgenti[modaleAgente]||{}}
          onChange={d=>upd(modaleAgente,d)} onChiudi={()=>setModaleAgente(null)}
          onTogli={agenteAperto.fuoriPlan && giornataRiaperta(dataOggi) ? ()=>{
            const id=modaleAgente; setModaleAgente(null);
            setAgenti(p=>p.filter(a=>a.id!==id));
            setDatiAgenti(p=>{const n={...p};delete n[id];return n;});
          } : null}
          lavorazioni={lavorazioni} setLavorazioni={setLavorazioni}/>
      )}
      {picker && (
        <PickerCollaboratori tuttiAgenti={tuttiAgenti} nomiGiaPresenti={agenti.map(a=>a.nome)}
          onApri={dueRep?ag=>{const x=agenti.find(a=>a.nome===ag.name);setPicker(false);if(x)setTimeout(()=>setModaleAgente(x.id),120);}:null}
          onScegli={ag=>{setAgenti(p=>[...p,{id:ag.id,nome:ag.name,extra:true,...(dueRep?{reparti:[ambiente]}:{})}]);setDatiAgenti(p=>({...p,[ag.id]:{inizio:'07:00',fine:'17:00',pausa:'30',...(p[ag.id]||{})}}));setPicker(false);setTimeout(()=>setModaleAgente(ag.id),120);}}
          onChiudi={()=>setPicker(false)}/>
      )}
      {showCondividi && (
        <ModaleCondividi agenti={agentiRep} datiAgenti={datiAgenti} osservazioni={osservazioni}
          lavorazioni={lavorazioni} dataOggi={dataOggi} ambiente={ambiente} onChiudi={()=>setShowCondividi(false)}
          fileSezioni={fileSezioni} nuoviFileSez={nuoviFileSez} anteprima={!inviato}/>
      )}
      {lightboxSez && <LightboxImmagine file={lightboxSez} onChiudi={()=>setLightboxSez(null)}/>}
    </div>
  );
}

// Turni di un giorno visti da un mondo: dal 2027 solo quelli dei suoi servizi,
// prima del 2027 (o senza mondo scelto) tutti come sempre.
export const turniDelMondo = (turni, dataIso, mondoId, mondoServizi) =>
  (turni || []).filter(s => s.date === dataIso
    && (!mondoId || !dueAziende(dataIso) || (mondoServizi?.get(s.service_id) || mondoId) === mondoId));

// ── VISTA SETTIMANA ───────────────────────────────────────────────────────────
export function VistaSettimana({ ambiente, mondoServizi, shiftsSettimana, agentiDB, reports, ignoredDates, onSelectDate }) {
  const oggi = new Date(); oggi.setHours(0,0,0,0);
  const giorni = Array.from({length:7},(_,i)=>{ const d=new Date(oggi);d.setDate(oggi.getDate()+i);return d; });
  const agMap={}; (agentiDB||[]).forEach(a=>{agMap[a.id]=a;});
  const oggiStr=todayIso();
  const ignored = ignoredDates || new Set();
  const passatiSenzaRapporto=[];
  for(let i=1;i<=GIORNI_INDIETRO;i++){
    const d=new Date(oggi);d.setDate(oggi.getDate()-i);
    const iso=isoDate(d);
    if(!(reports||[]).find(r=>r.date===iso)
       && shiftsSettimana.filter(s=>s.date===iso).length>0
       && !ignored.has(iso))
      passatiSenzaRapporto.unshift({d,iso});
  }
  const renderGiorno=(d,iso,mancante=false)=>{
    const nomi=[...new Set(turniDelMondo(shiftsSettimana,iso,ambiente,mondoServizi).flatMap(s=>{
      const n=agMap[s.agent_id]?.name;
      if(!n)return[];
      // Interinali: i nomi scritti in PLAN, non la sigla dell'agenzia.
      if(eAgenzia(n)){const ops=operatoriTurno(s);if(ops.length)return ops.map(op=>`${siglaAgenzia(n)} - ${op}`);}
      return[n];
    }))].sort((a,b)=>a.localeCompare(b,'it'));
    const isToday=iso===oggiStr;
    return(
      <div key={iso} onClick={mancante&&onSelectDate?()=>onSelectDate(iso):undefined}
        style={{background:mancante?'#fef2f2':isToday?'#fff7ed':'#fff',border:`1px solid ${mancante?'#fecaca':isToday?'#fed7aa':'#f3f4f6'}`,borderRadius:16,padding:'0.9rem 1rem',marginBottom:10,cursor:mancante?'pointer':'default'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:nomi.length>0?8:0}}>
          <span style={{fontWeight:700,fontSize:'0.95rem',color:mancante?'#dc2626':isToday?ORANGE_DARK:'#111827'}}>
            {DAY_SHORT[d.getDay()]} {d.getDate()} {MON_SHORT[d.getMonth()]}
            {isToday?' · Oggi':''}{mancante?' · ⚠️ Tocca per compilare':''}
          </span>
          <div style={{display:'flex',alignItems:'center',gap:6}}>
            <span style={{background:nomi.length>0?(mancante?'#fef2f2':'#fff7ed'):'#f3f4f6',color:nomi.length>0?(mancante?'#dc2626':ORANGE_DARK):'#9ca3af',borderRadius:99,padding:'3px 12px',fontSize:'0.78rem',fontWeight:700}}>{nomi.length} col.</span>
            {mancante&&<span style={{color:'#dc2626'}}>›</span>}
          </div>
        </div>
        {nomi.length>0?(
          <div style={{display:'flex',flexWrap:'wrap',gap:4}}>{nomi.map(n=><span key={n} style={{background:'#f9fafb',border:'1px solid #e5e7eb',borderRadius:8,padding:'2px 8px',fontSize:'0.7rem',color:'#374151'}}>{n}</span>)}</div>
        ):<div style={{fontSize:'0.78rem',color:'#9ca3af',fontStyle:'italic'}}>Nessun collaboratore pianificato</div>}
      </div>
    );
  };
  return(
    <div style={{flex:1,overflowY:'auto',padding:'1rem'}}>
      <div style={{textAlign:'center',color:'#9ca3af',fontSize:'0.78rem',marginBottom:'1rem',fontWeight:500}}>Pianificazione{ambiente?` · ${nomeMondo(ambiente)}`:''} · Sola lettura</div>
      {passatiSenzaRapporto.length>0&&(
        <div style={{marginBottom:'0.5rem'}}>
          <div style={{fontSize:'0.7rem',fontWeight:700,color:'#dc2626',textTransform:'uppercase',letterSpacing:'0.05em',marginBottom:6}}>⚠️ Rapporti mancanti — tocca per compilare</div>
          {passatiSenzaRapporto.map(({d,iso})=>renderGiorno(d,iso,true))}
        </div>
      )}
      {giorni.map(d=>renderGiorno(d,isoDate(d),false))}
    </div>
  );
}

// ── MODALE DETTAGLIO ARCHIVIO ─────────────────────────────────────────────────
function ModaleDettaglioArchivio({ report, onChiudi, onModifica }) {
  const [entries,setEntries]=useState([]);
  const [sezioni,setSezioni]=useState([]);
  const [lavRpt,setLavRpt]=useState([]);
  const [revisions,setRevisions]=useState([]);
  const [showCron,setShowCron]=useState(false);
  const [showSezPicker,setShowSezPicker]=useState(false);
  const [sceltaAz,setSceltaAz]=useState(false);
  const [mondiDi,setMondiDi]=useState(()=>()=>[]);   // dove era pianificato chi e' assente
  const [loading,setLoading]=useState(true);
  const [fileRpt,setFileRpt]=useState({});     // allegati per area
  const [lightboxRpt,setLightboxRpt]=useState(null);
  useEffect(()=>{(async()=>{
    try{
      const c=await sb();
      const{data:en}=await c.from('hrs_report_entries').select('*').eq('report_id',report.id);
      const{data:se}=await c.from('hrs_report_sections').select('*').eq('report_id',report.id);
      const{data:rv}=await c.from('hrs_report_revisions').select('*').eq('report_id',report.id).order('version',{ascending:true});
      setEntries(en||[]); setSezioni(se||[]); setRevisions(rv||[]);
      const{data:fl}=await c.from('hrs_report_section_files').select('*').eq('report_id',report.id).order('uploaded_at',{ascending:true});
      const perArea={};
      (fl||[]).forEach(f=>{
        const{data:u}=c.storage.from(BUCKET_SEZIONI).getPublicUrl(f.path);
        if(!perArea[f.area])perArea[f.area]=[];
        perArea[f.area].push({...f,url:u?.publicUrl||''});
      });
      setFileRpt(perArea);
      setLavRpt(lavorazioniSalvate([...(en||[]),...(se||[])]));
      if(dueAziende(report.date)){ const f=await leggiMondi(c,report.date,report.date); setMondiDi(()=>e=>f(report.date,e)); }
    }catch(e){console.error(e);}
    setLoading(false);
  })();},[report.id]);
  const oT=t=>t?new Date(t).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'}):'';
  const aree=[...AREE_TUTTE,...lavRpt.map(l=>({...LS_BASE,id:`LS_${l.id}`,nome:l.nome}))];
  const { agenti:agentiRpt, dati:datiRpt } = personeSalvate(entries, mondiDi);
  const ossRpt={};sezioni.forEach(s=>{ossRpt[s.area]=s.osservazione;});

  // Verifica se modificabile (entro 7 giorni, o se la giornata e' stata riaperta)
  const oggi=new Date();oggi.setHours(0,0,0,0);
  const dataRpt=new Date(report.date+'T12:00:00');
  const giorniDiff=Math.round((oggi-dataRpt)/86400000);
  const riaperta = giornataRiaperta(report.date);
  const modificabile = !!onModifica && (riaperta || (giorniDiff>=0 && giorniDiff<=7));

  return(
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.65)',zIndex:50,display:'flex',flexDirection:'column',justifyContent:'flex-end'}}>
      <div style={{background:'#fff',borderRadius:'24px 24px 0 0',maxHeight:'90vh',display:'flex',flexDirection:'column'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'1.25rem 1.25rem 0.75rem',borderBottom:'1px solid #f3f4f6',flexShrink:0}}>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontWeight:800,color:'#111827'}}>{fmtDateLong(report.date)}</div>
            <div style={{fontSize:'0.75rem',color:'#9ca3af',marginTop:2}}>
              Inviato {oT(report.submitted_at)}
              {report.version>1 && report.updated_at && ` · Modificato ${oT(report.updated_at)}`}
              {report.version>1 && ` · v${report.version}`}
              {revisions.length>1 && (
                <button onClick={()=>setShowCron(!showCron)} style={{background:'none',border:'none',color:ORANGE_DARK,fontSize:'0.72rem',fontWeight:700,cursor:'pointer',padding:'0 0 0 6px'}}>
                  {showCron?'▴ nascondi':'▾ cronologia'}
                </button>
              )}
            </div>
            {showCron && revisions.length>0 && (
              <div style={{marginTop:6,padding:'8px 10px',background:'#fff7ed',border:`1px solid #fed7aa`,borderRadius:8,fontSize:'0.72rem',color:'#374151'}}>
                {revisions.map(rv=>(
                  <div key={rv.id} style={{padding:'2px 0',display:'flex',justifyContent:'space-between',gap:8}}>
                    <span><b>v{rv.version}</b> · {new Date(rv.created_at).toLocaleString('it-IT',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</span>
                    <span style={{color:'#9ca3af'}}>{rv.num_agenti?`${rv.num_agenti} col.`:''}{rv.total_ore?` · ${parseFloat(rv.total_ore).toFixed(2)}h`:''}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button onClick={onChiudi} style={{width:36,height:36,borderRadius:'50%',background:'#f3f4f6',border:'none',fontSize:'1.3rem',cursor:'pointer',fontWeight:700,flexShrink:0,marginLeft:8}}>×</button>
        </div>
        {riaperta && (
          <div style={{margin:'0.75rem 1rem 0',padding:'0.6rem 0.8rem',background:'#fff7ed',border:'1px solid #fed7aa',borderRadius:10,fontSize:'0.78rem',color:'#9a3412',fontWeight:600}}>
            Giornata riaperta dall'ufficio: puoi correggere il rapporto e reinviarlo.
          </div>
        )}
        <div style={{padding:'0.75rem 1rem',borderBottom:'1px solid #f3f4f6',display:'flex',gap:8,flexShrink:0}}>
          {modificabile && (
            <button onClick={()=>{onModifica(report.date);onChiudi();}}
              style={{flex:1,padding:'0.7rem',borderRadius:12,border:'none',background:ORANGE,color:'#fff',fontWeight:700,fontSize:'0.8rem',cursor:'pointer',display:'inline-flex',alignItems:'center',justifyContent:'center',gap:6}}>
              <Icon name="edit" size={14}/>Modifica
            </button>
          )}
          <button onClick={()=>{ if(dueAziende(report.date)) setSceltaAz(true); else apriPdfGenerale(agentiRpt,datiRpt,ossRpt,lavRpt,report.date); }}
            style={{flex:1,padding:'0.7rem',borderRadius:12,border:'none',background:'#7c3aed',color:'#fff',fontWeight:700,fontSize:'0.8rem',cursor:'pointer',display:'inline-flex',alignItems:'center',justifyContent:'center',gap:6}}>
            <Icon name="download" size={14}/>PDF Generale
          </button>
          <button onClick={()=>{
            const ids=aree.filter(a=>{const s=entries.filter(e=>e.area===a.id);return s.length>0;});
            if(ids.length===0){alert('Nessuna sezione con dati.');return;}
            setShowSezPicker(true);
          }} style={{flex:1,padding:'0.7rem',borderRadius:12,border:'none',background:'#16a34a',color:'#fff',fontWeight:700,fontSize:'0.8rem',cursor:'pointer',display:'inline-flex',alignItems:'center',justifyContent:'center',gap:6}}>
            <Icon name="share" size={14}/>PDF Sezione
          </button>
        </div>
        <div style={{overflowY:'auto',flex:1,padding:'0.75rem 1rem 2rem'}}>
          {loading?(<div style={{display:'flex',justifyContent:'center',padding:'2rem'}}><div style={{width:36,height:36,border:`3px solid ${ORANGE}`,borderTopColor:'transparent',borderRadius:'50%',animation:'spin 0.8s linear infinite'}}/></div>):(
            aree.map(area=>{
              const agSez=entries.filter(e=>e.area===area.id).sort((a,b)=>(a.agent_name||'').localeCompare(b.agent_name||'','it'));
              if(agSez.length===0)return null;
              const oss=ossRpt[area.id]||'';
              return(
                <div key={area.id} style={{marginBottom:'1rem'}}>
                  <div style={{display:'flex',justifyContent:'space-between',background:area.light,border:`1px solid ${area.border}`,borderRadius:12,padding:'0.6rem 0.9rem',marginBottom:6}}>
                    <span style={{fontWeight:700,fontSize:'0.88rem',display:'inline-flex',alignItems:'center',gap:6}}>
                      <span style={{color:area.bg,display:'inline-flex'}}><Icon name={area.icon} size={18}/></span>
                      {nomeAreaEsteso(area)}
                    </span>
                    <span style={{background:area.bg,color:'#fff',borderRadius:99,padding:'1px 8px',fontSize:'0.72rem',fontWeight:700}}>{agSez.length}</span>
                  </div>
                  {agSez.map((e,i)=>(
                    <div key={i} style={{background:area.light,border:`1px solid ${area.border}`,borderRadius:10,padding:'0.65rem 0.9rem',marginBottom:3}}>
                      <div style={{fontWeight:600,fontSize:'0.88rem',color:'#111827'}}>{e.agent_name}</div>
                      {e.area!=='ASS'&&e.inizio&&<div style={{fontSize:'0.72rem',color:'#6b7280',marginTop:1}}>{fmtTime(e.inizio)}–{fmtTime(e.fine)} · p.{e.pausa ?? 30}' · <b>{calcOre(e.inizio,e.fine,e.pausa).toFixed(2)}h</b></div>}
                      {e.area==='ASS'&&<div style={{fontSize:'0.72rem',color:'#dc2626',marginTop:1,display:'inline-flex',alignItems:'center',gap:4}}><Icon name="userMinus" size={12}/><span>{e.nota||'Assente'}</span></div>}
                      {e.nota&&e.area!=='ASS'&&<div style={{fontSize:'0.7rem',color:'#9ca3af',marginTop:1}}>📝 {e.nota}</div>}
                    </div>
                  ))}
                  {oss&&<div style={{background:'#f9fafb',border:'1px solid #e5e7eb',borderRadius:8,padding:'0.5rem 0.75rem',marginTop:4,fontSize:'0.78rem',color:'#374151'}}>📝 {oss}</div>}
                  <AllegatiPendenza files={fileRpt[area.id]} onImageClick={setLightboxRpt}/>
                </div>
              );
            })
          )}
        </div>
      </div>

      {sceltaAz && <ScegliAzienda onScegli={(azId)=>apriPdfGenerale(agentiRpt,datiRpt,ossRpt,lavRpt,report.date,azId)} onChiudi={()=>setSceltaAz(false)}/>}

      {showSezPicker && (() => {
        // Gli assenti dal 2027 hanno un PDF per ogni mondo in cui erano pianificati.
        const conDati = aree.filter(a=>entries.some(e=>e.area===a.id));
        const inMondo = (p, m) => !p.reparti?.length || p.reparti.includes(m);
        const sezioniDisponibili = !dueAziende(report.date) ? conDati.map(area=>({ area, m:null }))
          : MONDI.flatMap(m => areeDiMondo(conDati, m.id, true).map(area=>({ area, m:m.id })))
              .filter(({area,m}) => area.id!=='ASS' || agentiRpt.some(p=>inMondo(p,m)&&getSegmenti(datiRpt[p.id]).some(s=>s.area==='ASS')));
        return (
          <div onClick={()=>setShowSezPicker(false)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:60,display:'flex',alignItems:'flex-end',justifyContent:'center'}}>
            <div onClick={ev=>ev.stopPropagation()} style={{background:'#fff',borderRadius:'24px 24px 0 0',width:'100%',maxWidth:520,maxHeight:'80vh',display:'flex',flexDirection:'column'}}>
              <div style={{padding:'1.25rem 1.25rem 0.5rem',borderBottom:'1px solid #f3f4f6'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
                  <div>
                    <div style={{fontWeight:800,color:'#111827',display:'inline-flex',alignItems:'center',gap:6}}>
                      <Icon name="share" size={16}/>Quale sezione?
                    </div>
                    <div style={{fontSize:'0.75rem',color:'#9ca3af',marginTop:2}}>Tocca per generare il PDF</div>
                  </div>
                  <button onClick={()=>setShowSezPicker(false)} style={{width:32,height:32,borderRadius:'50%',background:'#f3f4f6',border:'none',fontSize:'1.1rem',cursor:'pointer',fontWeight:700}}>×</button>
                </div>
              </div>
              <div style={{padding:'1rem',overflowY:'auto',flex:1,display:'flex',flexDirection:'column',gap:8}}>
                {sezioniDisponibili.map(({area,m}) => {
                  const suoi = agentiRpt.filter(p => (area.id!=='ASS' || !m || inMondo(p,m)) && getSegmenti(datiRpt[p.id]).some(s=>s.area===area.id));
                  return (
                    <button key={`${m||''}${area.id}`} onClick={()=>{
                      apriPdfRapporto(area,righeSezione(suoi,datiRpt,area.id),ossRpt[area.id]||'',report.date,
                      (fileRpt[area.id]||[]).filter(f=>(f.mime||'').startsWith('image/')).map(f=>({src:f.url,nome:f.filename})), m);
                      setShowSezPicker(false);
                    }} style={{padding:'1rem 1.1rem',borderRadius:14,border:`2px solid ${area.bg||'#e5e7eb'}`,background:area.light||'#fff',color:'#111827',fontWeight:700,fontSize:'0.95rem',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center',gap:8}}>
                      <span style={{display:'inline-flex',alignItems:'center',gap:8}}>
                        <span style={{color:area.bg,display:'inline-flex'}}><Icon name={area.icon} size={18}/></span>
                        {m ? `${nomeMondo(m)} · ` : ''}{area.nome}
                      </span>
                      <span style={{fontSize:'0.75rem',color:'#6b7280',fontWeight:600}}>{suoi.length} collaboratori</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}
      {lightboxRpt && <LightboxImmagine file={lightboxRpt} onChiudi={()=>setLightboxRpt(null)}/>}
    </div>
  );
}

// ── MODALE ESPORTA PERIODO ────────────────────────────────────────────────────
function ModalePeriodo({ reports, onChiudi }) {
  const oggi = todayIso();
  const oggiD = new Date(oggi+'T12:00:00');
  const setteFa = new Date(oggiD); setteFa.setDate(oggiD.getDate()-6);
  const trentaFa = new Date(oggiD); trentaFa.setDate(oggiD.getDate()-29);

  const [tipo, setTipo] = useState('generale'); // 'generale' o 'sezione'
  const [areaFiltro, setAreaFiltro] = useState(null);
  const [dataDa, setDataDa] = useState(isoDate(setteFa));
  const [dataA, setDataA] = useState(oggi);
  const [busy, setBusy] = useState(false);

  // Aree per l'export periodo — include storiche (Glassfloor) per non nascondere rapporti passati.
  // Dal 2027 un PDF per mondo; i giorni fino al 31.12.2026 restano a parte,
  // con il rapporto di prima.
  const conDue = dataA >= DATA_DUE_AZIENDE;
  const conPrima = dataDa < DATA_DUE_AZIENDE;
  const [scelta, setScelta] = useState(null);           // un mondo, o 'PRIMA'
  const sceltaOk = !conDue ? 'PRIMA' : (scelta === 'PRIMA' && !conPrima) ? null : scelta;
  const mondoScelto = sceltaOk === 'PRIMA' ? null : sceltaOk;
  const aree = (mondoScelto ? areeDiMondo(AREE_TUTTE, mondoScelto) : AREE_TUTTE.filter(a=>!a.dal)).filter(a=>a.id!=='ASS');

  const applicaPreset = (preset) => {
    const o = new Date(oggi+'T12:00:00');
    let da;
    if (preset==='week') { da = new Date(o); da.setDate(o.getDate()-6); }
    else if (preset==='month') { da = new Date(o); da.setDate(o.getDate()-29); }
    else if (preset==='year') { da = new Date(o); da.setFullYear(o.getFullYear()-1); }
    else if (preset==='all') { da = new Date('2020-01-01'); }
    setDataDa(isoDate(da));
    setDataA(oggi);
  };

  const reportsInPeriodo = reports.filter(r => r.date >= dataDa && r.date <= dataA
    && (!conDue || !sceltaOk || (mondoScelto ? r.date >= DATA_DUE_AZIENDE : r.date < DATA_DUE_AZIENDE)));

  const genera = async () => {
    if (!sceltaOk) { alert('Scegli prima quale rapporto.'); return; }
    if (tipo==='sezione' && !areaFiltro) {
      alert('Seleziona una sezione');
      return;
    }
    setBusy(true);
    try {
      const da = mondoScelto && dataDa < DATA_DUE_AZIENDE ? DATA_DUE_AZIENDE : dataDa;
      const a = !mondoScelto && dataA >= DATA_DUE_AZIENDE ? '2026-12-31' : dataA;
      await apriPdfPeriodo(reportsInPeriodo, tipo, areaFiltro, da, a, mondoScelto);
      onChiudi();
    } catch(e) { console.error(e); }
    setBusy(false);
  };

  const presetBtn = (label, key) => (
    <button onClick={()=>applicaPreset(key)}
      style={{ flex:1, padding:'0.6rem 0.4rem', borderRadius:10, border:'1px solid #e5e7eb', background:'#fff', color:'#374151', fontWeight:700, fontSize:'0.78rem', cursor:'pointer' }}>
      {label}
    </button>
  );

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.65)',zIndex:50,display:'flex',flexDirection:'column',justifyContent:'flex-end'}}>
      <div style={{background:'#fff',borderRadius:'24px 24px 0 0',maxHeight:'92vh',display:'flex',flexDirection:'column'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'1.25rem 1.25rem 0.75rem',borderBottom:'1px solid #f3f4f6',flexShrink:0}}>
          <div>
            <div style={{fontWeight:800,color:'#111827',display:'inline-flex',alignItems:'center',gap:8}}>
              <Icon name="stats" size={18}/>Esporta periodo
            </div>
            <div style={{fontSize:'0.75rem',color:'#9ca3af',marginTop:2}}>Genera un PDF con tutti i rapporti del periodo</div>
          </div>
          <button onClick={onChiudi} style={{width:36,height:36,borderRadius:'50%',background:'#f3f4f6',border:'none',fontSize:'1.3rem',cursor:'pointer',fontWeight:700}}>×</button>
        </div>

        <div style={{padding:'1rem 1.25rem',overflowY:'auto',flex:1}}>

          {conDue && (
            <div style={{ marginBottom:18 }}>
              <div style={{ fontSize:'0.72rem', fontWeight:700, color:'#6b7280', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:8 }}>Quale rapporto</div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
                {[...MONDI.map(m=>({ id:m.id, nome:nomeMondo(m.id), tema:azienda(m.az).tema })), ...(conPrima ? [{ id:'PRIMA', nome:'Fino al 31.12.2026', tema:ORANGE_DARK }] : [])].map(x => (
                  <button key={x.id} onClick={()=>{ setScelta(x.id); setAreaFiltro(null); }}
                    style={{ padding:'0.7rem 0.4rem', borderRadius:12, border:`2px solid ${x.tema}`, background:sceltaOk===x.id?x.tema:'#fff', color:sceltaOk===x.id?'#fff':x.tema, fontWeight:700, fontSize:'0.8rem', cursor:'pointer' }}>
                    {x.nome}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tipo */}
          <div style={{ fontSize:'0.72rem', fontWeight:700, color:'#6b7280', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:8 }}>Tipo di rapporto</div>
          <div style={{ display:'flex', gap:8, marginBottom:18 }}>
            <button onClick={()=>{setTipo('generale');setAreaFiltro(null);}}
              style={{ flex:1, padding:'0.7rem', borderRadius:12, border:'2px solid '+(tipo==='generale'?ORANGE:'#e5e7eb'), background:tipo==='generale'?'#fff7ed':'#fff', color:tipo==='generale'?ORANGE_DARK:'#374151', fontWeight:700, fontSize:'0.82rem', cursor:'pointer', display:'inline-flex', alignItems:'center', justifyContent:'center', gap:6 }}>
              <Icon name="download" size={14}/>PDF Generale
            </button>
            <button onClick={()=>setTipo('sezione')}
              style={{ flex:1, padding:'0.7rem', borderRadius:12, border:'2px solid '+(tipo==='sezione'?ORANGE:'#e5e7eb'), background:tipo==='sezione'?'#fff7ed':'#fff', color:tipo==='sezione'?ORANGE_DARK:'#374151', fontWeight:700, fontSize:'0.82rem', cursor:'pointer', display:'inline-flex', alignItems:'center', justifyContent:'center', gap:6 }}>
              <Icon name="share" size={14}/>PDF Sezione
            </button>
          </div>

          {/* Sezione (solo se tipo=sezione) */}
          {tipo==='sezione' && (
            <div style={{ marginBottom:18 }}>
              <div style={{ fontSize:'0.72rem', fontWeight:700, color:'#6b7280', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:8 }}>Sezione</div>
              <div style={{ display:'flex', flexWrap:'wrap', gap:6 }}>
                {aree.map(a => (
                  <button key={a.id} onClick={()=>setAreaFiltro(a)}
                    style={{ padding:'0.5rem 0.8rem', borderRadius:99, border:'2px solid '+(areaFiltro?.id===a.id?a.bg:'#e5e7eb'), background:areaFiltro?.id===a.id?a.bg:'#fff', color:areaFiltro?.id===a.id?'#fff':'#374151', fontWeight:700, fontSize:'0.78rem', cursor:'pointer', display:'inline-flex', alignItems:'center', gap:6 }}>
                    <Icon name={a.icon} size={16}/>{a.nome}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Preset rapidi */}
          <div style={{ fontSize:'0.72rem', fontWeight:700, color:'#6b7280', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:8 }}>Preset rapidi</div>
          <div style={{ display:'flex', gap:6, marginBottom:18 }}>
            {presetBtn('Settimana','week')}
            {presetBtn('Mese','month')}
            {presetBtn('Anno','year')}
            {presetBtn('Tutto','all')}
          </div>

          {/* Date custom */}
          <div style={{ fontSize:'0.72rem', fontWeight:700, color:'#6b7280', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:8 }}>Date custom</div>
          <div style={{ display:'flex', gap:8, marginBottom:14 }}>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:'0.72rem', color:'#9ca3af', marginBottom:4 }}>Da</div>
              <input type="date" value={dataDa} max={dataA} onChange={e=>setDataDa(e.target.value)}
                style={{ width:'100%', padding:'0.6rem', borderRadius:10, border:'1px solid #e5e7eb', fontSize:'0.9rem', fontFamily:'inherit' }}/>
            </div>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:'0.72rem', color:'#9ca3af', marginBottom:4 }}>A</div>
              <input type="date" value={dataA} min={dataDa} max={oggi} onChange={e=>setDataA(e.target.value)}
                style={{ width:'100%', padding:'0.6rem', borderRadius:10, border:'1px solid #e5e7eb', fontSize:'0.9rem', fontFamily:'inherit' }}/>
            </div>
          </div>

          {/* Conteggio */}
          <div style={{ background:reportsInPeriodo.length>0?'#f0fdf4':'#fef2f2', border:`1px solid ${reportsInPeriodo.length>0?'#bbf7d0':'#fecaca'}`, borderRadius:10, padding:'0.7rem 0.9rem', fontSize:'0.82rem', color:reportsInPeriodo.length>0?'#16a34a':'#dc2626', fontWeight:600 }}>
            {reportsInPeriodo.length>0
              ? `✓ ${reportsInPeriodo.length} rapport${reportsInPeriodo.length===1?'o':'i'} nel periodo selezionato`
              : '⚠️ Nessun rapporto nel periodo selezionato'}
          </div>
        </div>

        <div style={{ padding:'1rem 1.25rem', borderTop:'1px solid #f3f4f6', flexShrink:0 }}>
          <button onClick={genera} disabled={busy || !sceltaOk || reportsInPeriodo.length===0 || (tipo==='sezione' && !areaFiltro)}
            style={{ width:'100%', padding:'0.9rem', borderRadius:14, border:'none', background:(busy||!sceltaOk||reportsInPeriodo.length===0||(tipo==='sezione'&&!areaFiltro))?'#e5e7eb':ORANGE, color:'#fff', fontWeight:800, fontSize:'0.95rem', cursor:(busy||reportsInPeriodo.length===0)?'not-allowed':'pointer', display:'inline-flex', alignItems:'center', justifyContent:'center', gap:8 }}>
            {busy ? <span>Generazione in corso...</span> : <><Icon name="download" size={16}/>Genera ed esporta PDF</>}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── VISTA ARCHIVIO ────────────────────────────────────────────────────────────
// ── MODALE STATISTICHE COLLABORATORI ─────────────────────────────────────────
function ModaleStatsCollaboratori({ reports, onChiudi }) {
  const oggi = todayIso();
  const oggiD = new Date(oggi + 'T12:00:00');

  // Elenco dei mesi/anni presenti nell'archivio (sorted desc: piu' recente primo).
  const mesiDisponibili = (() => {
    const set = new Set();
    reports.forEach(r => {
      const d = new Date(r.date + 'T12:00:00');
      set.add(`${d.getFullYear()}-${String(d.getMonth()).padStart(2,'0')}`);
    });
    const keyCorrente = `${oggiD.getFullYear()}-${String(oggiD.getMonth()).padStart(2,'0')}`;
    set.add(keyCorrente); // mese corrente sempre visibile anche se ancora senza rapporti
    return [...set].sort((a,b)=>b.localeCompare(a)).map(key => {
      const [y,m] = key.split('-').map(Number);
      return { key, y, m, label:`${MONTH_NAMES[m]} ${y}` };
    });
  })();

  const meseKeyCorrente = `${oggiD.getFullYear()}-${String(oggiD.getMonth()).padStart(2,'0')}`;
  const idxCorrente = Math.max(0, mesiDisponibili.findIndex(m => m.key === meseKeyCorrente));
  const [meseIdx, setMeseIdx] = useState(idxCorrente);
  const [tuttoArchivio, setTuttoArchivio] = useState(false);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);

  const { dataDa, dataA, label } = (() => {
    if (tuttoArchivio) return { dataDa: '2020-01-01', dataA: oggi, label: 'Tutto l\'archivio' };
    const m = mesiDisponibili[meseIdx];
    if (!m) return { dataDa: '2020-01-01', dataA: oggi, label: 'Nessun rapporto' };
    const primo = new Date(m.y, m.m, 1);
    const ultimo = new Date(m.y, m.m+1, 0);
    return { dataDa: isoDate(primo), dataA: isoDate(ultimo), label: `${MONTH_NAMES[m.m]} ${m.y}` };
  })();

  // Fetch batch di tutte le entries dei rapporti in archivio: un'unica query,
  // poi filtriamo client-side ogni volta che cambia il periodo.
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        if (reports.length === 0) { setEntries([]); setLoading(false); return; }
        const c = await sb();
        const ids = reports.map(r=>r.id);
        const { data } = await c.from('hrs_report_entries').select('*').in('report_id', ids);
        if (alive) setEntries(data||[]);
      } catch(e) { console.error('Stats load:', e); }
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, [reports]);

  // Aggregazione filtrata per periodo: ore/giorni/breakdown per area per ogni collaboratore.
  const reportDateById = Object.fromEntries(reports.map(r=>[r.id, r.date]));
  const stats = (() => {
    const idsInPeriodo = new Set(reports.filter(r => r.date >= dataDa && r.date <= dataA).map(r=>r.id));
    const filtered = entries.filter(e => idsInPeriodo.has(e.report_id));
    const map = {};
    filtered.forEach(e => {
      if (e.area === 'ASS') return;
      // Interinali: lo stesso collaboratore di PLAN per tutti, quindi la
      // riga si distingue col nome, se no le ore finiscono tutte insieme.
      const key = e.agent_id ? `${e.agent_id}|${e.agent_name}` : `manuale:${e.agent_name}`;
      if (!map[key]) map[key] = { key, nome: e.agent_name, oreTot: 0, giorni: new Set(), byArea: {} };
      const ore = calcOre(e.inizio, e.fine, e.pausa);
      map[key].oreTot += ore;
      const date = reportDateById[e.report_id];
      if (date) map[key].giorni.add(date);
      if (!map[key].byArea[e.area]) map[key].byArea[e.area] = { ore: 0, giorni: new Set() };
      map[key].byArea[e.area].ore += ore;
      if (date) map[key].byArea[e.area].giorni.add(date);
    });
    return Object.values(map)
      .map(s => ({ ...s, giorni: s.giorni.size, byArea: Object.fromEntries(Object.entries(s.byArea).map(([a,v])=>[a,{ore:v.ore, giorni:v.giorni.size}])) }))
      .sort((a,b)=>(a.nome||'').localeCompare(b.nome||'','it'));
  })();

  const totOre = stats.reduce((t,s)=>t+s.oreTot, 0);
  const oreMax = Math.max(1, ...stats.map(s=>s.oreTot));

  const puoIndietro = !tuttoArchivio && meseIdx < mesiDisponibili.length - 1;
  const puoAvanti = !tuttoArchivio && meseIdx > 0;
  const goIndietro = () => { setTuttoArchivio(false); setMeseIdx(i => Math.min(i+1, mesiDisponibili.length-1)); };
  const goAvanti   = () => { setTuttoArchivio(false); setMeseIdx(i => Math.max(i-1, 0)); };

  const areaMeta = id => { const a = AREE_TUTTE.find(x=>x.id===id); return a && { ...a, nome:nomeAreaEsteso(a) }; };
  const areaInfo = id => areaMeta(id) || (id?.startsWith('LS_') ? {...LS_BASE, id, nome:id} : {id, nome:id, bg:'#9ca3af', light:'#f3f4f6', border:'#e5e7eb'});

  return (
    <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.65)', zIndex:50, display:'flex', flexDirection:'column', justifyContent:'flex-end' }}>
      <div style={{ background:'#fff', borderRadius:'24px 24px 0 0', maxHeight:'92vh', display:'flex', flexDirection:'column' }}>
        <div style={{ padding:'1.25rem 1.25rem 0.75rem', borderBottom:'1px solid #f3f4f6', flexShrink:0 }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            <div>
              <div style={{ fontWeight:800, color:'#111827', fontSize:'1.05rem', display:'inline-flex', alignItems:'center', gap:8 }}>
                <Icon name="stats" size={18}/>Statistiche collaboratori
              </div>
              <div style={{ fontSize:'0.72rem', color:'#9ca3af', marginTop:2 }}>{label} · {stats.length} coll. · {totOre.toFixed(2)}h totali</div>
            </div>
            <button onClick={onChiudi} style={{ width:36, height:36, borderRadius:'50%', background:'#f3f4f6', border:'none', fontSize:'1.3rem', cursor:'pointer', fontWeight:700 }}>×</button>
          </div>
          <div style={{ display:'flex', gap:6, marginTop:12, alignItems:'center' }}>
            <button onClick={goIndietro} disabled={!puoIndietro}
              style={{ width:38, height:38, borderRadius:10, border:'1px solid #e5e7eb', background:puoIndietro?'#fff':'#f9fafb', color:puoIndietro?'#111827':'#d1d5db', fontWeight:800, fontSize:'1rem', cursor:puoIndietro?'pointer':'not-allowed', flexShrink:0 }}>←</button>
            <div style={{ flex:1, textAlign:'center', padding:'0.55rem 0.4rem', borderRadius:10, border:!tuttoArchivio?'2px solid '+ORANGE:'1px solid #e5e7eb', background:!tuttoArchivio?'#fff7ed':'#fff', color:!tuttoArchivio?ORANGE_DARK:'#374151', fontWeight:800, fontSize:'0.85rem', cursor:'default', minHeight:38, display:'flex', alignItems:'center', justifyContent:'center', textTransform:'capitalize' }}>
              {tuttoArchivio ? 'Tutto' : (mesiDisponibili[meseIdx]?.label || '—')}
            </div>
            <button onClick={goAvanti} disabled={!puoAvanti}
              style={{ width:38, height:38, borderRadius:10, border:'1px solid #e5e7eb', background:puoAvanti?'#fff':'#f9fafb', color:puoAvanti?'#111827':'#d1d5db', fontWeight:800, fontSize:'1rem', cursor:puoAvanti?'pointer':'not-allowed', flexShrink:0 }}>→</button>
            <button onClick={()=>setTuttoArchivio(v=>!v)}
              style={{ padding:'0 0.75rem', height:38, borderRadius:10, border:tuttoArchivio?'2px solid '+ORANGE:'1px solid #e5e7eb', background:tuttoArchivio?'#fff7ed':'#fff', color:tuttoArchivio?ORANGE_DARK:'#374151', fontWeight:700, fontSize:'0.72rem', cursor:'pointer', flexShrink:0 }}>
              Tutto
            </button>
          </div>
        </div>
        <div style={{ flex:1, overflowY:'auto', padding:'0.75rem 1rem 1.5rem' }}>
          {loading && <div style={{ textAlign:'center', color:'#9ca3af', padding:'2rem', fontSize:'0.85rem' }}>Caricamento…</div>}
          {!loading && stats.length === 0 && <div style={{ textAlign:'center', color:'#9ca3af', padding:'2rem', fontSize:'0.85rem', fontStyle:'italic' }}>Nessun dato per il periodo selezionato</div>}
          {!loading && stats.map((s, i) => {
            const barPct = (s.oreTot / oreMax) * 100;
            return (
              <div key={s.key} style={{ background:'#fff', border:'1px solid #e5e7eb', borderRadius:14, padding:'0.75rem 0.9rem', marginBottom:8 }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:6 }}>
                  <div style={{ display:'flex', alignItems:'center', gap:8, minWidth:0, flex:1 }}>
                    <span style={{ background:'#f3f4f6', color:'#6b7280', borderRadius:6, padding:'2px 7px', fontSize:'0.68rem', fontWeight:800, minWidth:22, textAlign:'center' }}>{i+1}</span>
                    <div style={{ fontWeight:700, color:'#111827', fontSize:'0.9rem', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{s.nome}</div>
                  </div>
                  <div style={{ textAlign:'right', flexShrink:0, marginLeft:8 }}>
                    <div style={{ fontWeight:800, color:ORANGE_DARK, fontSize:'0.95rem' }}>{s.oreTot.toFixed(2)}h</div>
                    <div style={{ fontSize:'0.68rem', color:'#9ca3af' }}>{s.giorni} giorni</div>
                  </div>
                </div>
                <div style={{ height:4, background:'#f3f4f6', borderRadius:99, overflow:'hidden', marginBottom:8 }}>
                  <div style={{ height:'100%', background:ORANGE, width:`${barPct}%`, transition:'width 0.3s' }}/>
                </div>
                <div style={{ display:'flex', flexWrap:'wrap', gap:4 }}>
                  {Object.entries(s.byArea).sort((a,b)=>b[1].ore-a[1].ore).map(([areaId, v]) => {
                    const m = areaInfo(areaId);
                    return (
                      <span key={areaId} style={{ background:m.light, border:`1px solid ${m.border}`, color:'#374151', borderRadius:8, padding:'2px 7px', fontSize:'0.68rem', fontWeight:700, display:'inline-flex', alignItems:'center', gap:4 }}>
                        {m.icon && <span style={{ color:m.bg, display:'inline-flex' }}><Icon name={m.icon} size={12}/></span>}
                        {m.label||m.nome}: <b>{v.ore.toFixed(1)}h</b> · {v.giorni}g
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── RIFATTURAZIONI ───────────────────────────────────────────────────────────
// Le fatture dei fornitori di materiali arrivano in ufficio, Paolo le carica
// su PLAN e qui JAS dice, per ogni articolo, su quale cantiere va messo.
// Niente prezzi da toccare: si sceglie solo la destinazione.
// La riga gia' proposta dal sistema (perche' lo stesso articolo era gia'
// stato smistato, o perche' chi l'ha ritirato quel giorno era su quel
// cantiere) resta in giallo finche' non viene confermata con un tocco.

// Di quale ditta e' una fattura (Paolo 02.01.2027): dal mese di gennaio 2027 lo
// scrive l'ufficio caricandola, prima e' tutto DELTA. null = non ancora detto.
// STESSA REGOLA in PLAN (rifDitta, rifDestDi): cambiarle insieme.
export const dittaFattura = f => String(f?.mese || '') >= DATA_DUE_AZIENDE.slice(0, 7) ? (f.azienda || null) : 'DEL';
// Le fatture di un mondo. Senza ditta si vede in tutt'e due: meglio che perderla.
export const fattureDi = (fatture, az) => (fatture || []).filter(f => !az || !dittaFattura(f) || dittaFattura(f) === az);
// Nessuno rifattura a se stesso: «Beloedil SA» solo nelle fatture DELTA,
// «DELTAgroup» solo in quelle Beloedil.
export const destinazioniDi = (dest, ditta) => (dest || []).filter(d => d.attiva && d.codice !== (ditta === 'BEL' ? 'BELOEDIL' : 'DELTAGROUP'))
  .map(d => d.speciale === 'esclusa' ? { ...d, nome:`Non si rifattura (${azienda(ditta || 'DEL').nome})` } : d);
// Righe delle benne che sistema PLAN da solo: il noleggio mensile del cassone
// resta a carico nostro, l'adeguamento 6% si divide sui trasporti. JAS non le
// smista e non contano. STESSA REGOLA in PLAN (rifRigaAutomatica).
export const rigaAutomatica = (r, f) => f?.tipo === 'benne'
  && /^(noleggio cassone$|ttpcp|adeguamento costi di trasporto)/.test(String(r?.descrizione || '').toLowerCase().replace(/\s+/g, ' ').trim());
// Le fatture finite, mese per mese, dal piu' recente.
export const archivioFatture = fatture => {
  const m = new Map();
  (fatture || []).forEach(f => { const k = String(f.mese || f.data || '').slice(0, 7); if (!m.has(k)) m.set(k, []); m.get(k).push(f); });
  return [...m].sort((a, b) => b[0].localeCompare(a[0])).map(([k, items]) => ({ k, nome: /^\d{4}-\d{2}$/.test(k) ? `${MONTH_NAMES[+k.slice(5) - 1]} ${k.slice(0, 4)}` : 'Senza mese', items }));
};

const RIF_COLORI = {
  AS:        { bg:'#2563eb', light:'#eff6ff', border:'#bfdbfe' },
  PS:        { bg:'#16a34a', light:'#f0fdf4', border:'#bbf7d0' },
  T2:        { bg:'#db2777', light:'#fdf2f8', border:'#fbcfe8' },
  T3:        { bg:'#4f46e5', light:'#eef2ff', border:'#c7d2fe' },
  DELTAGROUP:{ bg:'#c41230', light:'#fef2f2', border:'#fecaca' },
  ADRIAN:    { bg:'#7c3aed', light:'#f5f3ff', border:'#ddd6fe' },
  SERFONTANA:{ bg:'#0891b2', light:'#ecfeff', border:'#a5f3fc' },
  BELOEDIL:  { bg:'#d97706', light:'#fffbeb', border:'#fde68a' },
  DELTA:     { bg:'#6b7280', light:'#f3f4f6', border:'#d1d5db' },
};
const rifCol = cod => RIF_COLORI[cod] || { bg:'#6b7280', light:'#f3f4f6', border:'#e5e7eb' };
const rifGiorno = d => { if(!d) return ''; const x=new Date(d+'T12:00:00'); return `${String(x.getDate()).padStart(2,'0')}.${String(x.getMonth()+1).padStart(2,'0')}`; };

function VistaRifatturazioni({ az = null }) {
  const [dest, setDest] = useState([]);
  const [tutteFatture, setFatture] = useState([]);
  const fatture = fattureDi(tutteFatture, az);
  const [meseAperto, setMeseAperto] = useState(null);
  const [prog, setProg] = useState({});
  const [sel, setSel] = useState(null);
  const [righe, setRighe] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingRighe, setLoadingRighe] = useState(false);
  const [sheet, setSheet] = useState(null);   // {righe:[...], titolo}
  const [salvando, setSalvando] = useState(false);
  const selRef = useRef(null);
  // Si cambia ditta mentre una fattura e' aperta: si torna all'elenco.
  useEffect(() => { setSel(null); setSheet(null); setMeseAperto(null); }, [az]);

  const destAttive = destinazioniDi(dest, sel ? dittaFattura(sel) : az);
  const destMap = Object.fromEntries(dest.map(d => [d.codice, d]));
  const nomeDest = cod => (destAttive.find(d => d.codice === cod) || destMap[cod] || {}).nome || cod;
  // Sul bottone della riga ci sta poco: "Stadio Lugano — PS" diventa "PS".
  const nomeBreve = cod => { const n = nomeDest(cod); const p = String(n).split('—'); return (p.length > 1 ? p[p.length - 1] : n).trim(); };
  const nArticoli = n => `${n} articol${n === 1 ? 'o' : 'i'}`;

  const carica = async () => {
    try {
      const c = await sb();
      const { data: d } = await c.from('hrs_destinazioni').select('*').order('ordine');
      setDest(d || []);
      const { data: f } = await c.from('hrs_fatture').select('*').order('data', { ascending:false }).limit(100);
      setFatture(f || []);
      const ids = (f || []).map(x => x.id);
      if (ids.length) {
        const { data: rr } = await c.from('hrs_fattura_righe').select('fattura_id,destinazione,assegnata_da,descrizione').in('fattura_id', ids);
        const p = {}, perId = Object.fromEntries((f || []).map(x => [x.id, x]));
        (rr || []).forEach(r => { if (rigaAutomatica(r, perId[r.fattura_id])) return; const v = p[r.fattura_id] || (p[r.fattura_id] = { tot:0, fatte:0 }); v.tot++; if (r.destinazione && r.assegnata_da) v.fatte++; });
        setProg(p);
      } else setProg({});
    } catch (e) { console.warn('Rifatturazioni:', e); }
    setLoading(false);
  };
  const caricaRighe = async id => {
    if (!id) { setRighe([]); return; }
    setLoadingRighe(true);
    try {
      const c = await sb();
      const { data } = await c.from('hrs_fattura_righe').select('*').eq('fattura_id', id).order('nr');
      setRighe(data || []);
    } catch (e) { console.warn('Righe:', e); }
    setLoadingRighe(false);
  };

  useEffect(() => {
    let ch = null;
    carica();
    (async () => {
      const c = await sb();
      ch = c.channel('hrs_rifatture_jas')
        .on('postgres_changes', { event:'*', schema:'public', table:'hrs_fattura_righe' }, () => { carica(); if (selRef.current) caricaRighe(selRef.current); })
        .on('postgres_changes', { event:'*', schema:'public', table:'hrs_fatture' }, () => carica())
        .subscribe();
    })();
    return () => { if (ch) sb().then(cc => { try { cc.removeChannel(ch); } catch (e) {} }); };
  }, []);
  useEffect(() => { selRef.current = sel ? sel.id : null; if (sel) caricaRighe(sel.id); }, [sel && sel.id]);

  // Una destinazione su una o piu' righe in un colpo solo.
  const assegna = async (listaRighe, codice) => {
    if (!listaRighe.length) return;
    setSalvando(true);
    // Si assegna, non si toglie: dall'app ogni riga esce con un cantiere.
    const patch = { destinazione:codice, rifatturare: destMap[codice] && destMap[codice].speciale === 'esclusa' ? 'no' : 'si', assegnata_da:'JAS', assegnata_at:new Date().toISOString() };
    const ids = listaRighe.map(r => r.id);
    setRighe(rs => rs.map(r => ids.includes(r.id) ? { ...r, ...patch } : r));
    try {
      const c = await sb();
      const { error } = await c.from('hrs_fattura_righe').update(patch).in('id', ids);
      if (error) throw error;
      await carica();
    } catch (e) {
      alert('Non sono riuscita a salvare: ' + (e.message || e));
      if (sel) caricaRighe(sel.id);
    }
    setSalvando(false);
    setSheet(null);
  };

  const apriAllegato = async path => {
    if (!path) return;
    try {
      const c = await sb();
      const { data } = await c.storage.from('hrs-fatture').createSignedUrl(path, 300);
      if (data && data.signedUrl) window.open(data.signedUrl, '_blank');
    } catch (e) { alert('Documento non disponibile'); }
  };

  // ── Elenco fatture ────────────────────────────────────────────────────
  if (!sel) {
    const daFare = fatture.filter(f => { const p = prog[f.id]; return p && p.fatte < p.tot; });
    const fatte  = fatture.filter(f => { const p = prog[f.id]; return p && p.tot > 0 && p.fatte === p.tot; });
    const cardFattura = (f, completa) => {
      const p = prog[f.id] || { tot:0, fatte:0 };
      const pct = p.tot ? Math.round(p.fatte / p.tot * 100) : 0;
      return (
        <button key={f.id} onClick={() => setSel(f)}
          style={{ width:'100%', textAlign:'left', background:'#fff', border:`2px solid ${completa ? '#d1fae5' : '#fed7aa'}`, borderRadius:14, padding:'0.85rem 1rem', marginBottom:10, cursor:'pointer', display:'block' }}>
          <div style={{ display:'flex', alignItems:'center', gap:10 }}>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontWeight:800, fontSize:'1rem', color:'#111827' }}>{f.fornitore}</div>
              <div style={{ fontSize:'0.75rem', color:'#6b7280', marginTop:2 }}>
                {f.numero}{f.data ? ' · ' + rifGiorno(f.data) : ''}
              </div>
              {!dittaFattura(f) && <div style={{ fontSize:'0.7rem', color:'#dc2626', fontWeight:700, marginTop:2 }}>Ditta da indicare: avvisare l'ufficio</div>}
            </div>
            <div style={{ textAlign:'right' }}>
              <div style={{ fontWeight:900, fontSize:'1.1rem', color: completa ? '#16a34a' : ORANGE_DARK }}>{p.fatte}/{p.tot}</div>
              <div style={{ fontSize:'0.65rem', color:'#9ca3af', textTransform:'uppercase', letterSpacing:'0.05em' }}>articoli</div>
            </div>
            <Icon name="chevronRight" size={18} style={{ color:'#9ca3af' }}/>
          </div>
          <div style={{ height:6, background:'#f3f4f6', borderRadius:3, marginTop:10, overflow:'hidden' }}>
            <div style={{ width:pct + '%', height:'100%', background: completa ? '#16a34a' : ORANGE, borderRadius:3 }}/>
          </div>
        </button>
      );
    };
    return (
      <div style={{ flex:1, overflowY:'auto', padding:'1rem' }}>
        {loading && <div style={{ textAlign:'center', color:'#9ca3af', padding:'3rem', fontSize:'0.9rem' }}>Caricamento…</div>}
        {!loading && fatture.length === 0 && (
          <div style={{ textAlign:'center', padding:'3rem 1rem', color:'#9ca3af' }}>
            <Icon name="empty" size={40} style={{ color:'#d1d5db' }}/>
            <div style={{ fontSize:'0.9rem', marginTop:10 }}>Nessuna fattura{az ? ` per ${azienda(az).nome}` : ' da smistare'}.</div>
            <div style={{ fontSize:'0.78rem', marginTop:4, color:'#d1d5db' }}>Quando l'ufficio ne carica una, compare qui.</div>
          </div>
        )}
        {!loading && daFare.length > 0 && (<>
          <div style={{ fontSize:'0.72rem', fontWeight:800, color:ORANGE_DARK, textTransform:'uppercase', letterSpacing:'0.06em', marginBottom:8 }}>Da smistare</div>
          {daFare.map(f => cardFattura(f, false))}
        </>)}
        {!loading && fatture.length > 0 && daFare.length === 0 && (
          <div style={{ display:'flex', alignItems:'center', gap:8, background:'#f0fdf4', border:'1px solid #bbf7d0', color:'#16a34a', borderRadius:14, padding:'0.8rem 1rem', fontWeight:700, fontSize:'0.85rem' }}>
            <Icon name="check" size={16}/>Niente da smistare{az ? ` in ${azienda(az).nome}` : ''}
          </div>
        )}
        {!loading && fatte.length > 0 && (<>
          <div style={{ fontSize:'0.72rem', fontWeight:800, color:'#6b7280', textTransform:'uppercase', letterSpacing:'0.06em', margin:'18px 0 8px' }}>Archivio</div>
          {archivioFatture(fatte).map(m => (
            <div key={m.k} style={{ marginBottom:8 }}>
              <button onClick={() => setMeseAperto(x => x === m.k ? null : m.k)} aria-expanded={meseAperto === m.k}
                style={{ width:'100%', display:'flex', alignItems:'center', gap:8, background:'#fff', border:'1px solid #e5e7eb', borderRadius:14, padding:'0.85rem 1rem', cursor:'pointer', marginBottom: meseAperto === m.k ? 8 : 0 }}>
                <span style={{ flex:1, textAlign:'left', fontWeight:800, fontSize:'0.92rem', color:'#111827' }}>{m.nome}</span>
                <span style={{ fontSize:'0.75rem', color:'#6b7280', fontWeight:600 }}>{m.items.length} fattur{m.items.length === 1 ? 'a' : 'e'}</span>
                <Icon name="chevronRight" size={16} style={{ color:'#9ca3af', transform: meseAperto === m.k ? 'rotate(90deg)' : 'none', transition:'transform 0.15s' }}/>
              </button>
              {meseAperto === m.k && m.items.map(f => cardFattura(f, true))}
            </div>
          ))}
        </>)}
      </div>
    );
  }

  // ── Dettaglio fattura ─────────────────────────────────────────────────
  // Le righe arrivano quasi sempre a gruppi: una fornitura, un giorno, una
  // persona che e' andata a ritirarla. Smistare il gruppo intero e' il gesto
  // piu' frequente, quindi sta in cima a ogni gruppo.
  const gruppi = [];
  righe.forEach(r => {
    const chiave = `${r.bolla || '-'}|${r.data_fornitura || '-'}|${r.ritirata_da || '-'}`;
    let g = gruppi.find(x => x.chiave === chiave);
    if (!g) { g = { chiave, bolla:r.bolla, data:r.data_fornitura, chi:r.ritirata_da, items:[] }; gruppi.push(g); }
    g.items.push(r);
  });
  const auto = r => rigaAutomatica(r, sel);
  const mancanti = righe.filter(r => !auto(r) && !(r.destinazione && r.assegnata_da));

  return (
    <div style={{ flex:1, display:'flex', flexDirection:'column', overflow:'hidden' }}>
      {/* Testata */}
      <div style={{ padding:'0.75rem 1rem', background:'#fff', borderBottom:'1px solid #e5e7eb' }}>
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          <button onClick={() => setSel(null)} style={{ background:'#f3f4f6', border:'none', borderRadius:10, padding:'0.45rem 0.7rem', cursor:'pointer', fontWeight:700, fontSize:'0.8rem', color:'#374151' }}>←</button>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontWeight:800, fontSize:'0.95rem', color:'#111827' }}>{sel.fornitore}</div>
            <div style={{ fontSize:'0.72rem', color:'#6b7280' }}>{sel.numero}{sel.data ? ' · ' + rifGiorno(sel.data) : ''}</div>
          </div>
          {sel.bolle_path && (
            <button onClick={() => apriAllegato(sel.bolle_path)} title="Le bolle scansionate"
              style={{ background:'#fff7ed', border:`2px solid ${ORANGE}`, color:ORANGE_DARK, borderRadius:10, padding:'0.45rem 0.7rem', cursor:'pointer', fontWeight:800, fontSize:'0.75rem' }}>Bolle</button>
          )}
          {sel.file_path && (
            <button onClick={() => apriAllegato(sel.file_path)} style={{ background:'#f3f4f6', border:'none', color:'#374151', borderRadius:10, padding:'0.45rem 0.7rem', cursor:'pointer', fontWeight:800, fontSize:'0.75rem' }}>PDF</button>
          )}
        </div>
        <div style={{ marginTop:8, fontSize:'0.75rem', color: mancanti.length ? ORANGE_DARK : '#16a34a', fontWeight:700 }}>
          {mancanti.length ? `${mancanti.length} articol${mancanti.length === 1 ? 'o' : 'i'} da indicare` : 'Tutto smistato ✓'}
        </div>
      </div>

      {/* Righe */}
      <div style={{ flex:1, overflowY:'auto', padding:'0.85rem' }}>
        {loadingRighe && <div style={{ textAlign:'center', color:'#9ca3af', padding:'2rem', fontSize:'0.85rem' }}>Caricamento…</div>}
        {gruppi.map(g => {
          const sue = g.items.filter(r => !auto(r));
          const daFareGruppo = sue.filter(r => !(r.destinazione && r.assegnata_da));
          return (
            <div key={g.chiave} style={{ marginBottom:18 }}>
              <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8, flexWrap:'wrap' }}>
                <div style={{ flex:1, minWidth:150 }}>
                  <div style={{ fontWeight:800, fontSize:'0.82rem', color:'#374151' }}>
                    {g.chi ? `Ritirata da ${g.chi}` : g.bolla ? `Bolla ${g.bolla}` : 'Senza indicazione di ritiro'}
                  </div>
                  <div style={{ fontSize:'0.7rem', color:'#9ca3af' }}>
                    {g.data ? rifGiorno(g.data) : '—'}{g.bolla && g.chi ? ' · bolla ' + g.bolla : ''} · {nArticoli(g.items.length)}
                  </div>
                </div>
                {sue.length > 0 && <button onClick={() => setSheet({ righe:daFareGruppo.length ? daFareGruppo : sue, titolo: daFareGruppo.length && daFareGruppo.length < sue.length ? nArticoli(daFareGruppo.length) + ' rimasti' : 'Tutti i ' + nArticoli(sue.length) })}
                  style={{ background:'#fff7ed', border:`2px solid ${ORANGE}`, color:ORANGE_DARK, borderRadius:12, padding:'0.5rem 0.8rem', cursor:'pointer', fontWeight:800, fontSize:'0.75rem' }}>
                  Tutti a…
                </button>}
              </div>
              {g.items.map(r => {
                if (auto(r)) return (
                  <div key={r.id} style={{ background:'#f9fafb', border:'1px solid #e5e7eb', borderRadius:14, padding:'0.7rem 0.85rem', marginBottom:8 }}>
                    <div style={{ fontWeight:700, fontSize:'0.88rem', color:'#6b7280', lineHeight:1.3 }}>{r.descrizione}</div>
                    <div style={{ fontSize:'0.72rem', color:'#9ca3af', marginTop:3 }}>Ci pensa l'ufficio: non va smistata</div>
                  </div>
                );
                const col = rifCol(r.destinazione);
                const proposta = r.destinazione && !r.assegnata_da;
                return (
                  <div key={r.id} style={{ background:'#fff', border:`2px solid ${proposta ? '#fde68a' : r.destinazione ? col.border : '#e5e7eb'}`, borderRadius:14, padding:'0.7rem 0.85rem', marginBottom:8 }}>
                    <div style={{ fontWeight:700, fontSize:'0.88rem', color:'#111827', lineHeight:1.3 }}>{r.descrizione || r.articolo}</div>
                    <div style={{ fontSize:'0.72rem', color:'#9ca3af', marginTop:3 }}>
                      {Number(r.qta).toFixed(2).replace(/\.00$/, '')} {r.um || 'pz'}{r.articolo ? ' · ' + r.articolo : ''}
                    </div>
                    <button onClick={() => setSheet({ righe:[r], titolo:r.descrizione || r.articolo })} disabled={salvando}
                      style={{ marginTop:8, width:'100%', padding:'0.6rem', borderRadius:12, cursor:'pointer', fontWeight:800, fontSize:'0.82rem',
                        border: r.destinazione ? `2px solid ${col.bg}` : '2px dashed #d1d5db',
                        background: r.destinazione ? (proposta ? '#fffbeb' : col.light) : '#fff',
                        color: r.destinazione ? col.bg : '#9ca3af' }}>
                      {r.destinazione ? (proposta ? `${nomeBreve(r.destinazione)} — conferma` : nomeBreve(r.destinazione)) : 'Scegli il cantiere'}
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Foglio delle destinazioni */}
      {sheet && (
        <div onClick={() => !salvando && setSheet(null)}
          style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.45)', zIndex:800, display:'flex', alignItems:'flex-end' }}>
          <div onClick={e => e.stopPropagation()}
            style={{ width:'100%', background:'#fff', borderRadius:'20px 20px 0 0', padding:'1rem 1rem 1.6rem', maxHeight:'82vh', overflowY:'auto' }}>
            <div style={{ width:40, height:4, background:'#e5e7eb', borderRadius:2, margin:'0 auto 12px' }}/>
            <div style={{ fontWeight:800, fontSize:'0.95rem', color:'#111827', marginBottom:4 }}>A chi si rifattura?</div>
            <div style={{ fontSize:'0.78rem', color:'#6b7280', marginBottom:14 }}>{sheet.titolo}</div>
            {destAttive.map(d => {
              const col = rifCol(d.codice);
              return (
                <button key={d.codice} onClick={() => assegna(sheet.righe, d.codice)} disabled={salvando}
                  style={{ width:'100%', textAlign:'left', padding:'0.95rem 1rem', marginBottom:8, borderRadius:14, cursor:'pointer',
                    border:`2px solid ${col.border}`, background:col.light, color:col.bg, fontWeight:800, fontSize:'0.92rem' }}>
                  {d.nome}
                </button>
              );
            })}
            {/* Niente "in sospeso": ogni riga finisce su un cantiere. Si
                sbaglia? si ritocca la riga e si sceglie un'altra destinazione. */}
          </div>
        </div>
      )}
    </div>
  );
}

function VistaArchivio({ reports, onSelectDate }) {
  const [reportSel,setReportSel]=useState(null);
  const [showPeriodo,setShowPeriodo]=useState(false);
  const [showStats,setShowStats]=useState(false);
  const byMese={};
  reports.forEach(r=>{
    const d=new Date(r.date+'T12:00:00');
    const key=`${d.getFullYear()}-${String(d.getMonth()).padStart(2,'0')}`;
    const label=`${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
    if(!byMese[key])byMese[key]={label,items:[]};
    byMese[key].items.push(r);
  });
  const mesi=Object.entries(byMese).sort((a,b)=>b[0].localeCompare(a[0])).map(([,v])=>v);
  const oT=t=>t?new Date(t).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'}):'';
  return(
    <div style={{flex:1,overflowY:'auto',padding:'1rem'}}>
      {reports.length>0 && (
        <div style={{ display:'flex', gap:8, marginBottom:14 }}>
          <button onClick={()=>setShowPeriodo(true)}
            style={{ flex:1, padding:'0.85rem 0.6rem', borderRadius:14, border:`2px solid ${ORANGE}`, background:'#fff7ed', color:ORANGE_DARK, fontWeight:800, fontSize:'0.82rem', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            <Icon name="download" size={16}/>Esporta periodo
          </button>
          <button onClick={()=>setShowStats(true)}
            style={{ flex:1, padding:'0.85rem 0.6rem', borderRadius:14, border:`2px solid #4f46e5`, background:'#eef2ff', color:'#4338ca', fontWeight:800, fontSize:'0.82rem', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            <Icon name="stats" size={16}/>Stats coll.
          </button>
        </div>
      )}
      {mesi.length===0&&<div style={{textAlign:'center',color:'#9ca3af',padding:'3rem',fontSize:'0.9rem'}}>Nessun rapporto in archivio</div>}
      {mesi.map(m=>(
        <div key={m.label}>
          <div style={{fontWeight:700,color:'#6b7280',fontSize:'0.72rem',textTransform:'uppercase',letterSpacing:'0.05em',marginBottom:8,marginTop:8}}>{m.label}</div>
          {m.items.map(r=>(
            <button key={r.id} onClick={()=>setReportSel(r)}
              style={{width:'100%',textAlign:'left',background:'#fff',border:'1px solid #f3f4f6',borderRadius:16,padding:'1rem',marginBottom:8,cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div>
                <div style={{fontWeight:700,color:'#111827'}}>{fmtDateLong(r.date)}</div>
                <div style={{fontSize:'0.78rem',color:'#9ca3af',marginTop:2}}>{r.submitted_at?`Inviato ${oT(r.submitted_at)}`:''}{r.version>1?` · v${r.version}`:''}</div>
              </div>
              <div style={{display:'flex',alignItems:'center',gap:8}}>
                <span style={{background:r.status==='corrected'?'#ffedd5':'#f0fdf4',color:r.status==='corrected'?'#ea580c':'#16a34a',borderRadius:99,padding:'4px 10px',fontSize:'0.78rem',fontWeight:700,display:'inline-flex',alignItems:'center'}}>
                  <Icon name={r.status==='corrected'?'edit':'check'} size={14}/>
                </span>
                <span style={{color:'#9ca3af',display:'inline-flex',alignItems:'center'}}><Icon name="chevronRight" size={16}/></span>
              </div>
            </button>
          ))}
        </div>
      ))}
      {reportSel&&<ModaleDettaglioArchivio report={reportSel} onChiudi={()=>setReportSel(null)} onModifica={onSelectDate}/>}
      {showPeriodo&&<ModalePeriodo reports={reports} onChiudi={()=>setShowPeriodo(false)}/>}
      {showStats&&<ModaleStatsCollaboratori reports={reports} onChiudi={()=>setShowStats(false)}/>}
    </div>
  );
}


// ── ADMIN SETTIMANA VIEW ──────────────────────────────────────────────────────
export function AdminSettimanaView({ mondoServizi, shiftsSettimana, agentiDB, reports, ignoredDates, setIgnoredDates }) {
  const oggi = new Date(); oggi.setHours(0,0,0,0);
  const giorni = Array.from({length:7},(_,i)=>{ const d=new Date(oggi);d.setDate(oggi.getDate()+i);return d; });
  const agMap={}; (agentiDB||[]).forEach(a=>{agMap[a.id]=a;});
  const oggiStr = todayIso();
  const ignored = ignoredDates || new Set();

  const ignoraGiorno = async (iso) => {
    if(!window.confirm(`Eliminare il giorno ${fmtDateLong(iso)}?\n\nNon apparirà più tra i rapporti mancanti né nell'app di JAS.`)) return;
    try {
      const c = await sb();
      const { error } = await c.from('hrs_ignored_dates').upsert({ date: iso });
      if(error) throw error;
      setIgnoredDates(prev => new Set([...prev, iso]));
    } catch(e){
      console.error(e);
      window.alert('Errore durante l\'eliminazione: ' + (e.message||e));
    }
  };

  // Giorni passati senza rapporto (escluse date ignorate)
  const passatiMancanti=[];
  for(let i=1;i<=GIORNI_INDIETRO;i++){
    const d=new Date(oggi);d.setDate(oggi.getDate()-i);
    const iso=isoDate(d);
    if(!(reports||[]).find(r=>r.date===iso)
       && shiftsSettimana.filter(s=>s.date===iso).length>0
       && !ignored.has(iso))
      passatiMancanti.unshift({d,iso});
  }

  const renderGiorno=(d,iso,mostraElimina=false)=>{
    const shiftsG=shiftsSettimana.filter(s=>s.date===iso);
    const pianificati=[...new Set(shiftsG.map(s=>agMap[s.agent_id]?.name).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'it'));
    const gruppi=!dueAziende(iso)?[{id:'tutti',nome:null,nomi:pianificati}]:MONDI.map(m=>({id:m.id,nome:nomeMondo(m.id),
      nomi:[...new Set(turniDelMondo(shiftsSettimana,iso,m.id,mondoServizi).map(s=>agMap[s.agent_id]?.name).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'it'))})).filter(g=>g.nomi.length);
    const report=(reports||[]).find(r=>r.date===iso)||null;
    const isToday=iso===oggiStr;
    const mancante=!report&&iso<oggiStr&&pianificati.length>0;

    return(
      <div key={iso} style={{ background:mancante?'#fef2f2':isToday?'#fff7ed':'#fff', border:`1px solid ${mancante?'#fecaca':isToday?'#fed7aa':'#f3f4f6'}`, borderRadius:16, padding:'0.9rem 1rem', marginBottom:10 }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8 }}>
          <span style={{ fontWeight:800, fontSize:'0.95rem', color:mancante?'#dc2626':isToday?ORANGE_DARK:'#111827' }}>
            {DAY_SHORT[d.getDay()]} {d.getDate()} {MON_SHORT[d.getMonth()]}
            {isToday?' · Oggi':''}
          </span>
          <div style={{ display:'flex', gap:6, alignItems:'center' }}>
            {report
              ? <span style={{ background:'#f0fdf4', color:'#16a34a', borderRadius:99, padding:'2px 10px', fontSize:'0.72rem', fontWeight:700 }}>✓ Ricevuto</span>
              : iso<=oggiStr&&pianificati.length>0
                ? <span style={{ background:'#fef2f2', color:'#dc2626', borderRadius:99, padding:'2px 10px', fontSize:'0.72rem', fontWeight:700 }}>⚠ Mancante</span>
                : <span style={{ background:'#f3f4f6', color:'#9ca3af', borderRadius:99, padding:'2px 10px', fontSize:'0.72rem', fontWeight:700 }}>In attesa</span>
            }
            {mostraElimina && (
              <button onClick={(ev)=>{ev.stopPropagation();ignoraGiorno(iso);}} title="Rimuovi dalla lista"
                style={{ background:'#fff', border:'1px solid #fecaca', borderRadius:8, width:28, height:28, cursor:'pointer', fontSize:'0.85rem', display:'flex', alignItems:'center', justifyContent:'center', padding:0, lineHeight:1 }}>
                🗑️
              </button>
            )}
          </div>
        </div>

        {pianificati.length>0 ? gruppi.map(g=>(
          <div key={g.id} style={{ marginTop:g===gruppi[0]?0:8 }}>
            <div style={{ fontSize:'0.68rem', color:'#9ca3af', fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:4 }}>
              {g.nome||'Pianificati'} ({g.nomi.length})
            </div>
            <div style={{ display:'flex', flexWrap:'wrap', gap:4 }}>
              {g.nomi.map(n=>(
                <span key={n} style={{ background:'#f9fafb', border:'1px solid #e5e7eb', borderRadius:8, padding:'2px 8px', fontSize:'0.7rem', color:'#374151' }}>{n}</span>
              ))}
            </div>
          </div>
        )) : (
          <div style={{ fontSize:'0.78rem', color:'#9ca3af', fontStyle:'italic' }}>Nessun collaboratore pianificato</div>
        )}

        {/* Riepilogo rapporto se disponibile */}
        {report && (
          <div style={{ marginTop:8, paddingTop:8, borderTop:'1px solid #f3f4f6' }}>
            <div style={{ fontSize:'0.68rem', color:'#9ca3af', fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:4 }}>
              Rapporto · {new Date(report.submitted_at).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})}
              {report.version>1&&<span style={{ color:'#ea580c', marginLeft:6 }}>v{report.version}</span>}
            </div>
            <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
              {areeDelGiorno(report.date).filter(a=>a.id!=='ASS'&&!a.id.startsWith('D_')).map(area=>(
                <span key={area.id} style={{ background:area.light, border:`1px solid ${area.border}`, borderRadius:8, padding:'2px 8px', fontSize:'0.7rem', color:'#374151', fontWeight:600 }}>
                  {area.label}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return(
    <div style={{ flex:1, overflowY:'auto', padding:'1rem' }}>
      <div style={{ textAlign:'center', color:'#9ca3af', fontSize:'0.75rem', marginBottom:'1rem', fontWeight:500 }}>
        Pianificato vs Ricevuto · Solo lettura
      </div>
      {passatiMancanti.length>0&&(
        <div style={{ marginBottom:'0.75rem' }}>
          <div style={{ fontSize:'0.68rem', fontWeight:700, color:'#dc2626', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:6 }}>⚠️ Rapporti mancanti</div>
          {passatiMancanti.map(({d,iso})=>renderGiorno(d,iso,true))}
        </div>
      )}
      {giorni.map(d=>renderGiorno(d,isoDate(d)))}
    </div>
  );
}

// ── VISTA ADMIN ───────────────────────────────────────────────────────────────
function VistaAdmin({ mondoServizi, reports, agentiDB, shiftsSettimana, ignoredDates, setIgnoredDates }) {
  const [tab, setTab] = useState('oggi');
  const [reportSel, setReportSel] = useState(null);
  const [entries, setEntries] = useState([]);
  const [sezioni, setSezioni] = useState([]);
  const [loadingRpt, setLoadingRpt] = useState(false);
  const [showCondividi, setShowCondividi] = useState(false);

  const DATA_OGGI = todayIso();
  const rOggi = reports.find(r => r.date === DATA_OGGI) || null;

  const caricaReport = async (r) => {
    setLoadingRpt(true);
    try {
      const c = await sb();
      const { data: en } = await c.from('hrs_report_entries').select('*').eq('report_id', r.id);
      const { data: se } = await c.from('hrs_report_sections').select('*').eq('report_id', r.id);
      setEntries(en || []);
      setSezioni(se || []);
      setReportSel(r);
    } catch(e) { console.error(e); }
    setLoadingRpt(false);
  };

  useEffect(() => { if (rOggi && tab === 'oggi') caricaReport(rOggi); }, [rOggi?.id, tab]);

  const oT = t => t ? new Date(t).toLocaleTimeString('it-IT', {hour:'2-digit',minute:'2-digit'}) : '';

  const renderRapporto = (r, en, se) => {
    if (!r) return <div style={{ textAlign:'center', color:'#9ca3af', padding:'3rem', fontSize:'0.9rem' }}>Nessun rapporto inviato oggi</div>;
    const aree = [...AREE_TUTTE, ...se.filter(s=>s.area.startsWith('LS_')).map(s=>({...LS_BASE, id:s.area, nome:s.lavorazione_nome||s.area}))];
    const totOreGiornata = en.filter(e=>e.area!=='ASS').reduce((t,e)=>t+calcOre(e.inizio,e.fine,e.pausa),0);
    return (
      <div style={{ padding:'1rem', paddingBottom:120 }}>
        {/* Header rapporto */}
        <div style={{ background:'#fff', border:'1px solid #f3f4f6', borderRadius:16, padding:'1rem', marginBottom:'1rem' }}>
          <div style={{ fontWeight:800, color:'#111827', marginBottom:4 }}>{fmtDateLong(r.date)}</div>
          <div style={{ fontSize:'0.78rem', color:'#9ca3af' }}>
            Inviato {oT(r.submitted_at)} · {en.length} collaboratori · v{r.version||1}
            {r.status==='corrected' && <span style={{ color:'#ea580c', marginLeft:6 }}>· Corretto</span>}
          </div>
          <div style={{ marginTop:8, padding:'6px 10px', background:'#fff7ed', borderRadius:10, display:'inline-block' }}>
            <span style={{ fontSize:'0.8rem', fontWeight:700, color:ORANGE_DARK }}>Totale ore giornata: {totOreGiornata.toFixed(2)}h</span>
          </div>
        </div>

        {/* Sezioni */}
        {aree.map(area => {
          const agentiSez = en.filter(e=>e.area===area.id);
          if (agentiSez.length===0) return null;
          const ossSezione = se.find(s=>s.area===area.id)?.osservazione||'';
          const totSez = agentiSez.filter(e=>e.area!=='ASS').reduce((t,e)=>t+calcOre(e.inizio,e.fine,e.pausa),0);
          return (
            <div key={area.id} style={{ marginBottom:'1rem' }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', background:area.light, border:`1px solid ${area.border}`, borderRadius:14, padding:'0.75rem 1rem', marginBottom:6 }}>
                <span style={{ fontWeight:700, color:'#111827', display:'inline-flex', alignItems:'center', gap:8 }}>
                  <span style={{ color:area.bg, display:'inline-flex' }}><Icon name={area.icon} size={20}/></span>
                  {nomeAreaEsteso(area)}
                </span>
                <div style={{ display:'flex', gap:8, alignItems:'center' }}>
                  <span style={{ fontSize:'0.72rem', fontWeight:700, color:'#6b7280' }}>{totSez.toFixed(1)}h tot.</span>
                  <span style={{ background:area.bg, color:'#fff', borderRadius:99, padding:'2px 10px', fontSize:'0.75rem', fontWeight:700 }}>{agentiSez.length}</span>
                </div>
              </div>
              {agentiSez.map((e,i) => (
                <div key={i} style={{ background:area.light, border:`1px solid ${area.border}`, borderRadius:12, padding:'0.75rem 1rem', marginBottom:4 }}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
                    <div>
                      <div style={{ fontWeight:600, color:'#111827', fontSize:'0.9rem' }}>{e.agent_name}{e.is_extra&&<span style={{ fontSize:'0.65rem', color:'#ea580c', marginLeft:6 }}>+aggiunto</span>}</div>
                      {e.area!=='ASS' && e.inizio && <div style={{ fontSize:'0.72rem', color:'#6b7280', marginTop:1 }}>{fmtTime(e.inizio)}–{fmtTime(e.fine)} · p.{e.pausa ?? 30}' · <b>{calcOre(e.inizio,e.fine,e.pausa).toFixed(2)}h</b></div>}
                      {e.area==='ASS' && <div style={{ fontSize:'0.72rem', color:'#dc2626', marginTop:1, display:'inline-flex', alignItems:'center', gap:4 }}><Icon name="userMinus" size={12}/><span>{e.nota||'Assente'}</span></div>}
                      {e.nota&&e.area!=='ASS' && <div style={{ fontSize:'0.7rem', color:'#9ca3af', marginTop:1 }}>📝 {e.nota}</div>}
                      {e.shift_inizio && <div style={{ fontSize:'0.65rem', color:'#d1d5db', marginTop:1 }}>Piano: {e.shift_inizio}–{e.shift_fine}</div>}
                    </div>
                  </div>
                </div>
              ))}
              {ossSezione && (
                <div style={{ background:'#f9fafb', border:'1px solid #e5e7eb', borderRadius:10, padding:'0.6rem 0.8rem', marginTop:4 }}>
                  <div style={{ fontSize:'0.65rem', fontWeight:700, color:'#9ca3af', textTransform:'uppercase', marginBottom:3 }}>Lavoro svolto</div>
                  <div style={{ fontSize:'0.82rem', color:'#374151' }}>{ossSezione}</div>
                </div>
              )}
            </div>
          );
        })}

        {/* Nota generale */}
        {r.nota_generale && (
          <div style={{ background:'#f9fafb', border:'1px solid #e5e7eb', borderRadius:14, padding:'0.75rem 1rem', marginBottom:'1rem' }}>
            <div style={{ fontSize:'0.65rem', fontWeight:700, color:'#9ca3af', textTransform:'uppercase', marginBottom:4 }}>📝 Nota generale</div>
            <div style={{ fontSize:'0.85rem', color:'#374151' }}>{r.nota_generale}</div>
          </div>
        )}
      </div>
    );
  };

  // Riepilogo ore per area del mese corrente
  const renderRiepilogo = () => {
    const ora = new Date();
    const meseStr = `${ora.getFullYear()}-${String(ora.getMonth()+1).padStart(2,'0')}`;
    const rptMese = reports.filter(r=>r.date.startsWith(meseStr));
    // Per ora mostriamo solo conteggio rapporti — le ore aggregate richiedono carico entries
    return (
      <div style={{ padding:'1rem' }}>
        <div style={{ fontWeight:700, color:'#111827', marginBottom:'1rem' }}>{MONTH_NAMES[ora.getMonth()]} {ora.getFullYear()}</div>
        <div style={{ background:'#fff', border:'1px solid #f3f4f6', borderRadius:16, padding:'1rem', marginBottom:'1rem', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
          <div style={{ fontSize:'0.85rem', color:'#6b7280' }}>Rapporti inviati</div>
          <div style={{ fontWeight:800, fontSize:'1.5rem', color:ORANGE }}>{rptMese.length}</div>
        </div>
        <div style={{ fontSize:'0.75rem', color:'#9ca3af', textAlign:'center', fontStyle:'italic' }}>Il riepilogo ore per area è disponibile nel tab HRS di PLAN</div>
        <div style={{ marginTop:'1.5rem', fontWeight:700, color:'#6b7280', fontSize:'0.75rem', textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:8 }}>Ultimi rapporti</div>
        {reports.slice(0,10).map(r=>(
          <button key={r.id} onClick={()=>{ caricaReport(r); setTab('oggi'); }}
            style={{ width:'100%', display:'flex', justifyContent:'space-between', alignItems:'center', background:'#fff', border:'1px solid #f3f4f6', borderRadius:14, padding:'0.85rem 1rem', marginBottom:8, cursor:'pointer' }}>
            <div>
              <div style={{ fontWeight:700, color:'#111827', fontSize:'0.9rem' }}>{fmtDateLong(r.date)}</div>
              <div style={{ fontSize:'0.75rem', color:'#9ca3af', marginTop:1 }}>v{r.version||1} · {oT(r.submitted_at)}</div>
            </div>
            <span style={{ background:r.status==='corrected'?'#ffedd5':'#f0fdf4', color:r.status==='corrected'?'#ea580c':'#16a34a', borderRadius:99, padding:'3px 10px', fontSize:'0.75rem', fontWeight:700, display:'inline-flex', alignItems:'center' }}>
              <Icon name={r.status==='corrected'?'edit':'check'} size={14}/>
            </span>
          </button>
        ))}
      </div>
    );
  };

  return (
    <div style={{ flex:1, display:'flex', flexDirection:'column', overflow:'hidden' }}>
      {/* Sub-tab admin */}
      <div style={{ display:'flex', gap:1, background:'#f3f4f6', padding:4, margin:'8px 12px', borderRadius:14, flexShrink:0 }}>
        {[{id:'oggi',icon:'oggi',l:'Oggi'},{id:'settimana',icon:'calendar',l:'Settimana'},{id:'archivio',icon:'archive',l:'Archivio'},{id:'riepilogo',icon:'stats',l:'Riepilogo'}].map(t=>(
          <button key={t.id} onClick={()=>{ setTab(t.id); if(t.id==='oggi'&&rOggi)caricaReport(rOggi); }}
            style={{ flex:1, padding:'0.6rem 0', borderRadius:10, border:'none', cursor:'pointer', fontWeight:700, fontSize:'0.78rem',
              background:tab===t.id?'#fff':'transparent', color:tab===t.id?ORANGE_DARK:'#6b7280',
              display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            <Icon name={t.icon} size={18}/>{t.l}
          </button>
        ))}
      </div>

      <div style={{ flex:1, overflowY:'auto' }}>
        {tab==='oggi' && (
          loadingRpt
            ? <div style={{ display:'flex', justifyContent:'center', padding:'3rem' }}><div style={{ width:36,height:36,border:`3px solid ${ORANGE}`,borderTopColor:'transparent',borderRadius:'50%',animation:'spin 0.8s linear infinite' }}/></div>
            : reportSel
              ? renderRapporto(reportSel, entries, sezioni)
              : renderRapporto(null, [], [])
        )}
        {tab==='settimana' && <AdminSettimanaView mondoServizi={mondoServizi} shiftsSettimana={shiftsSettimana} agentiDB={agentiDB} reports={reports} ignoredDates={ignoredDates} setIgnoredDates={setIgnoredDates}/>}
        {tab==='archivio' && <VistaArchivio reports={reports}/>}
        {tab==='riepilogo' && renderRiepilogo()}
      </div>
    </div>
  );
}

// ── MODALE CHANGELOG (Novita' in HRS) ────────────────────────────────────────
// ── MODALE PENDENZE HRS ──────────────────────────────────────────────────────
// Format "N tempo fa" per la data di creazione/risoluzione.
const fmtRelTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const diffMin = Math.floor((now - d) / 60000);
  if (diffMin < 1) return 'ora';
  if (diffMin < 60) return `${diffMin} min fa`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h fa`;
  const diffG = Math.floor(diffH / 24);
  if (diffG < 7) return `${diffG}g fa`;
  return d.toLocaleDateString('it-IT', { day:'2-digit', month:'short' });
};

// Formatta size file human-readable
const fmtSize = (b) => {
  if (!b && b !== 0) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1024*1024) return `${(b/1024).toFixed(0)} KB`;
  return `${(b/(1024*1024)).toFixed(1)} MB`;
};

const MAX_FILE_MB = 5;

function ModaleRisolvi({ pendenza, onConferma, onChiudi }) {
  const [nota, setNota] = useState('');
  const [files, setFiles] = useState([]);
  const [salvando, setSalvando] = useState(false);
  const fileInputRef = useRef(null);

  const onFilesSelected = (e) => {
    const scelti = Array.from(e.target.files || []);
    const validi = [];
    for (const f of scelti) {
      if (f.size > MAX_FILE_MB * 1024 * 1024) {
        alert(`"${f.name}" supera ${MAX_FILE_MB} MB e non verra' allegato.`);
        continue;
      }
      const isImg = f.type.startsWith('image/');
      const isPdf = f.type === 'application/pdf';
      if (!isImg && !isPdf) {
        alert(`"${f.name}" non e' un tipo supportato (solo immagini e PDF).`);
        continue;
      }
      validi.push(f);
    }
    setFiles(prev => [...prev, ...validi]);
    // reset input per permettere re-selezione dello stesso file
    if (fileInputRef.current) fileInputRef.current.value = '';
  };
  const removeFile = (idx) => setFiles(prev => prev.filter((_,i)=>i!==idx));

  return (
    <div onClick={e=>e.stopPropagation()}
      style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)', zIndex:1200, display:'flex', justifyContent:'center', alignItems:'center', padding:'16px' }}>
      <div style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:480, padding:'1.25rem 1.25rem 1rem', boxShadow:'0 20px 60px rgba(0,0,0,0.4)', maxHeight:'92vh', overflowY:'auto' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'0.75rem' }}>
          <div style={{ fontWeight:800, color:'#111827', fontSize:'1rem', display:'inline-flex', alignItems:'center', gap:6 }}>
            <Icon name="check" size={16}/>Risolvi pendenza
          </div>
          <button onClick={onChiudi} disabled={salvando} style={{ width:32, height:32, borderRadius:'50%', background:'#f3f4f6', border:'none', fontSize:'1.1rem', cursor:'pointer', fontWeight:700 }}>×</button>
        </div>
        <div style={{ background:'#f9fafb', border:'1px solid #e5e7eb', borderRadius:10, padding:'0.7rem 0.85rem', marginBottom:'0.9rem' }}>
          <div style={{ fontSize:'0.65rem', color:'#9ca3af', fontWeight:700, textTransform:'uppercase', letterSpacing:'0.05em', marginBottom:3 }}>Pendenza</div>
          <div style={{ fontWeight:700, color:'#111827', fontSize:'0.9rem' }}>{pendenza.title}</div>
          {pendenza.description && <div style={{ fontSize:'0.78rem', color:'#6b7280', marginTop:4, whiteSpace:'pre-wrap' }}>{pendenza.description}</div>}
        </div>
        <div style={{ fontSize:'0.72rem', color:'#6b7280', marginBottom:6 }}>Nota di risoluzione (opzionale)</div>
        <textarea value={nota} onChange={e=>setNota(e.target.value.slice(0,500))} rows={3}
          placeholder="Come hai risolto? Es. Fatturato, chiamato Samuele, ecc."
          style={{ width:'100%', border:'2px solid #e5e7eb', borderRadius:10, padding:'0.7rem', fontSize:'0.9rem', resize:'none', background:'#fff', boxSizing:'border-box' }}/>

        {/* Allegati (facoltativi) */}
        <div style={{ marginTop:'0.9rem' }}>
          <div style={{ fontSize:'0.72rem', color:'#6b7280', marginBottom:6 }}>Allega file (opzionale) — foto o PDF, max {MAX_FILE_MB} MB ciascuno</div>
          {files.length > 0 && (
            <div style={{ display:'flex', flexDirection:'column', gap:6, marginBottom:8 }}>
              {files.map((f, i) => (
                <div key={i} style={{ display:'flex', alignItems:'center', gap:8, background:'#f9fafb', border:'1px solid #e5e7eb', borderRadius:10, padding:'6px 8px' }}>
                  <span style={{ color:'#6b7280', display:'inline-flex' }}>
                    <Icon name={f.type.startsWith('image/')?'oggi':'oggi'} size={16}/>
                  </span>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:'0.78rem', color:'#111827', fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{f.name}</div>
                    <div style={{ fontSize:'0.68rem', color:'#9ca3af' }}>{fmtSize(f.size)}</div>
                  </div>
                  <button onClick={()=>removeFile(i)} disabled={salvando}
                    style={{ background:'#fff', border:'1px solid #fecaca', color:'#dc2626', borderRadius:6, padding:'2px 8px', fontSize:'0.68rem', fontWeight:700, cursor:'pointer' }}>× Rimuovi</button>
                </div>
              ))}
            </div>
          )}
          <input ref={fileInputRef} type="file" accept="image/*,application/pdf" multiple
            onChange={onFilesSelected} style={{ display:'none' }} disabled={salvando}/>
          <button onClick={()=>fileInputRef.current?.click()} disabled={salvando}
            style={{ width:'100%', padding:'0.65rem', borderRadius:10, border:'2px dashed #cbd5e1', background:'#f8fafc', color:'#475569', fontWeight:700, fontSize:'0.78rem', cursor:'pointer', display:'inline-flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            <Icon name="plus" size={14}/>Allega file
          </button>
        </div>

        <div style={{ display:'flex', gap:8, marginTop:'0.9rem' }}>
          <button onClick={onChiudi} disabled={salvando}
            style={{ flex:1, padding:'0.75rem', borderRadius:12, border:'2px solid #e5e7eb', background:'#fff', color:'#374151', fontWeight:700, fontSize:'0.85rem', cursor:'pointer' }}>Annulla</button>
          <button onClick={async()=>{setSalvando(true); await onConferma(nota, files); setSalvando(false);}} disabled={salvando}
            style={{ flex:1, padding:'0.75rem', borderRadius:12, border:'none', background:'#16a34a', color:'#fff', fontWeight:800, fontSize:'0.85rem', cursor:salvando?'wait':'pointer', opacity:salvando?0.7:1, display:'inline-flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            {salvando?'Salvo…':<><Icon name="check" size={14}/>Conferma</>}
          </button>
        </div>
      </div>
    </div>
  );
}

// Griglia allegati di una pendenza: thumbnail immagini + link PDF.
function AllegatiPendenza({ files, onImageClick }) {
  if (!files || files.length === 0) return null;
  const images = files.filter(f => (f.mime||'').startsWith('image/'));
  const pdfs   = files.filter(f => f.mime === 'application/pdf');
  const altri  = files.filter(f => !((f.mime||'').startsWith('image/')) && f.mime !== 'application/pdf');
  return (
    <div style={{ marginTop:8, display:'flex', flexWrap:'wrap', gap:6 }}>
      {images.map(f => (
        <button key={f.id} onClick={()=>onImageClick(f)}
          style={{ width:64, height:64, borderRadius:8, border:'1px solid #e5e7eb', padding:0, overflow:'hidden', cursor:'pointer', background:'#f9fafb' }}>
          <img src={f.url} alt={f.filename} style={{ width:'100%', height:'100%', objectFit:'cover', display:'block' }}/>
        </button>
      ))}
      {pdfs.map(f => (
        <a key={f.id} href={f.url} target="_blank" rel="noopener noreferrer"
          style={{ display:'inline-flex', alignItems:'center', gap:6, background:'#fff', border:'1px solid #e5e7eb', borderRadius:8, padding:'6px 10px', fontSize:'0.72rem', color:'#111827', fontWeight:600, textDecoration:'none', maxWidth:220 }}>
          <span style={{ color:'#dc2626', display:'inline-flex' }}><Icon name="oggi" size={14}/></span>
          <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{f.filename}</span>
        </a>
      ))}
      {altri.map(f => (
        <a key={f.id} href={f.url} target="_blank" rel="noopener noreferrer"
          style={{ display:'inline-flex', alignItems:'center', gap:6, background:'#fff', border:'1px solid #e5e7eb', borderRadius:8, padding:'6px 10px', fontSize:'0.72rem', color:'#111827', fontWeight:600, textDecoration:'none', maxWidth:220 }}>
          <Icon name="download" size={14}/>
          <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{f.filename}</span>
        </a>
      ))}
    </div>
  );
}

// Lightbox fullscreen per anteprima immagini allegate.
function LightboxImmagine({ file, onChiudi }) {
  if (!file) return null;
  return (
    <div onClick={(e)=>{ e.stopPropagation(); onChiudi(); }}
      style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.92)', zIndex:1500, display:'flex', flexDirection:'column', justifyContent:'center', alignItems:'center', padding:'2rem 1rem' }}>
      <img src={file.url} alt={file.filename}
        style={{ maxWidth:'100%', maxHeight:'80vh', objectFit:'contain', borderRadius:6 }}
        onClick={e=>e.stopPropagation()}/>
      <div onClick={e=>e.stopPropagation()}
        style={{ marginTop:12, display:'flex', gap:8, alignItems:'center' }}>
        <a href={file.url} target="_blank" rel="noopener noreferrer" download={file.filename}
          style={{ background:'#fff', color:'#111827', border:'none', borderRadius:10, padding:'8px 14px', fontSize:'0.82rem', fontWeight:700, textDecoration:'none', display:'inline-flex', alignItems:'center', gap:6 }}>
          <Icon name="download" size={14}/>Scarica
        </a>
        <button onClick={onChiudi}
          style={{ background:'transparent', color:'#fff', border:'2px solid rgba(255,255,255,0.4)', borderRadius:10, padding:'8px 14px', fontSize:'0.82rem', fontWeight:700, cursor:'pointer' }}>
          Chiudi
        </button>
      </div>
    </div>
  );
}

function ModalePendenze({ aperte, storiche, onRisolvi, onChiudi }) {
  const [tab, setTab] = useState('aperte');
  const [daRisolvere, setDaRisolvere] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const highCount = aperte.filter(p=>p.priority==='high').length;
  const sortAperte = [...aperte].sort((a,b) => {
    if (a.priority === 'high' && b.priority !== 'high') return -1;
    if (b.priority === 'high' && a.priority !== 'high') return 1;
    return new Date(b.created_at) - new Date(a.created_at);
  });
  return (
    <div onClick={onChiudi}
      style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)', zIndex:1000, display:'flex', justifyContent:'center', alignItems:'flex-start', padding:'6vh 16px 16px', overflowY:'auto' }}>
      <div onClick={e=>e.stopPropagation()}
        style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:520, boxShadow:'0 20px 60px rgba(0,0,0,0.4)', display:'flex', flexDirection:'column', maxHeight:'88vh' }}>
        <div style={{ padding:'1rem 1.25rem', borderBottom:'1px solid #e5e7eb', flexShrink:0 }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            <div>
              <div style={{ fontFamily:'Barlow Condensed, Impact, sans-serif', fontWeight:900, fontSize:'1.3rem', letterSpacing:'0.04em', color:'#111827', textTransform:'uppercase', display:'inline-flex', alignItems:'center', gap:8 }}>
                <Icon name="tasks" size={22}/>Pendenze HRS
              </div>
              <div style={{ fontSize:'0.7rem', color:'#6b7280', marginTop:2 }}>{aperte.length} aperte{highCount>0?` · ${highCount} urgenti`:''}</div>
            </div>
            <button onClick={onChiudi} style={{ width:36, height:36, borderRadius:'50%', background:'#f3f4f6', border:'none', fontSize:'1.3rem', cursor:'pointer', fontWeight:700 }}>×</button>
          </div>
          <div style={{ display:'flex', gap:6, marginTop:12 }}>
            <button onClick={()=>setTab('aperte')}
              style={{ flex:1, padding:'0.5rem', borderRadius:10, border:tab==='aperte'?'2px solid #dc2626':'1px solid #e5e7eb', background:tab==='aperte'?'#fef2f2':'#fff', color:tab==='aperte'?'#dc2626':'#374151', fontWeight:700, fontSize:'0.78rem', cursor:'pointer' }}>Aperte ({aperte.length})</button>
            <button onClick={()=>setTab('storico')}
              style={{ flex:1, padding:'0.5rem', borderRadius:10, border:tab==='storico'?'2px solid #6b7280':'1px solid #e5e7eb', background:tab==='storico'?'#f3f4f6':'#fff', color:tab==='storico'?'#374151':'#374151', fontWeight:700, fontSize:'0.78rem', cursor:'pointer' }}>📜 Storico</button>
          </div>
        </div>
        <div style={{ flex:1, overflowY:'auto', padding:'0.85rem 1rem' }}>
          {tab === 'aperte' && (
            <>
              {sortAperte.length === 0 && (
                <div style={{ textAlign:'center', color:'#16a34a', padding:'2.5rem 1rem', fontSize:'0.9rem' }}>
                  <div style={{ fontSize:'2.5rem', marginBottom:8 }}>🎉</div>
                  <div style={{ fontWeight:700 }}>Nessuna pendenza aperta</div>
                  <div style={{ fontSize:'0.75rem', color:'#9ca3af', marginTop:4 }}>Tutto in regola!</div>
                </div>
              )}
              {sortAperte.map(p => {
                const isHigh = p.priority === 'high';
                return (
                  <div key={p.id}
                    style={{ borderLeft:`4px solid ${isHigh?'#dc2626':'#f59e0b'}`, background:isHigh?'#fef2f2':'#fffbeb', border:`1px solid ${isHigh?'#fecaca':'#fde68a'}`, borderRadius:10, padding:'0.85rem 1rem', marginBottom:10 }}>
                    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', gap:8, marginBottom:6 }}>
                      <div style={{ fontWeight:800, color:'#111827', fontSize:'0.95rem', flex:1 }}>
                        {p.title}
                        {p.azienda && <span style={{ background:azienda(p.azienda).tema, color:'#fff', fontSize:'0.58rem', padding:'2px 7px', borderRadius:99, fontWeight:800, letterSpacing:'0.04em', marginLeft:6, whiteSpace:'nowrap' }}>{azienda(p.azienda).nome}</span>}
                      </div>
                      {isHigh && <span style={{ background:'#dc2626', color:'#fff', fontSize:'0.6rem', padding:'2px 7px', borderRadius:99, fontWeight:800, letterSpacing:'0.04em', flexShrink:0 }}>URGENTE</span>}
                    </div>
                    {p.description && (
                      <div style={{ fontSize:'0.83rem', color:'#374151', lineHeight:1.45, whiteSpace:'pre-wrap', marginBottom:8 }}>{p.description}</div>
                    )}
                    <AllegatiPendenza files={p.files} onImageClick={setLightbox}/>
                    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:8, marginTop:8 }}>
                      <div style={{ fontSize:'0.7rem', color:'#9ca3af' }}>
                        {p.created_by_name || 'Admin'} · {fmtRelTime(p.created_at)}
                      </div>
                      <button onClick={()=>setDaRisolvere(p)}
                        style={{ background:'#16a34a', border:'none', color:'#fff', borderRadius:8, padding:'5px 12px', fontSize:'0.75rem', fontWeight:800, cursor:'pointer', display:'inline-flex', alignItems:'center', gap:4 }}>
                        <Icon name="check" size={12}/>Risolvi
                      </button>
                    </div>
                  </div>
                );
              })}
            </>
          )}
          {tab === 'storico' && (
            <>
              {storiche.length === 0 && (
                <div style={{ textAlign:'center', color:'#9ca3af', padding:'2rem', fontSize:'0.85rem', fontStyle:'italic' }}>Nessuna pendenza risolta di recente</div>
              )}
              {storiche.map(p => (
                <div key={p.id} style={{ background:'#f9fafb', border:'1px solid #e5e7eb', borderRadius:10, padding:'0.75rem 0.9rem', marginBottom:8, opacity:0.85 }}>
                  <div style={{ fontWeight:700, color:'#111827', fontSize:'0.9rem', textDecoration:'line-through', textDecorationColor:'#9ca3af' }}>{p.title}</div>
                  {p.description && (
                    <div style={{ fontSize:'0.78rem', color:'#6b7280', lineHeight:1.4, whiteSpace:'pre-wrap', marginTop:4 }}>{p.description}</div>
                  )}
                  <AllegatiPendenza files={p.files} onImageClick={setLightbox}/>
                  <div style={{ marginTop:6, padding:'6px 8px', background:'#f0fdf4', border:'1px solid #bbf7d0', borderRadius:6 }}>
                    <div style={{ fontSize:'0.7rem', color:'#16a34a', fontWeight:700, display:'inline-flex', alignItems:'center', gap:4 }}>
                      <Icon name="check" size={12}/>Risolta da {p.resolved_by_name || 'anonimo'} · {fmtRelTime(p.resolved_at)}
                    </div>
                    {p.resolution_note && <div style={{ fontSize:'0.75rem', color:'#374151', marginTop:3, fontStyle:'italic' }}>"{p.resolution_note}"</div>}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
      {daRisolvere && (
        <ModaleRisolvi pendenza={daRisolvere}
          onChiudi={()=>setDaRisolvere(null)}
          onConferma={async (nota, files)=>{ await onRisolvi(daRisolvere, nota, files); setDaRisolvere(null); }}/>
      )}
      {lightbox && <LightboxImmagine file={lightbox} onChiudi={()=>setLightbox(null)}/>}
    </div>
  );
}

const CHANGELOG_TYPE_META = {
  feature:     { color:'#16a34a', bg:'#f0fdf4', border:'#bbf7d0', label:'novita\'' },
  improvement: { color:'#0891b2', bg:'#ecfeff', border:'#a5f3fc', label:'miglioramento' },
  fix:         { color:'#d97706', bg:'#fffbeb', border:'#fde68a', label:'correzione' },
  notice:      { color:'#7c3aed', bg:'#f5f3ff', border:'#ddd6fe', label:'avviso' },
};
function ModaleChangelog({ entries, readIds, onMarkRead, onMarkAllRead, onChiudi }) {
  const nonLette = entries.filter(e => !readIds.has(e.id));
  const fmtEntryDate = iso => {
    if (!iso) return '';
    const d = new Date(iso + 'T12:00:00');
    return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
  };
  return (
    <div onClick={onChiudi}
      style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.7)', zIndex:1000, display:'flex', justifyContent:'center', alignItems:'flex-start', padding:'8vh 16px 16px', overflowY:'auto' }}>
      <div onClick={e=>e.stopPropagation()}
        style={{ background:'#fff', borderRadius:16, width:'100%', maxWidth:520, boxShadow:'0 20px 60px rgba(0,0,0,0.4)', display:'flex', flexDirection:'column', maxHeight:'84vh' }}>
        <div style={{ padding:'1rem 1.25rem', borderBottom:'1px solid #e5e7eb', display:'flex', justifyContent:'space-between', alignItems:'center', flexShrink:0 }}>
          <div>
            <div style={{ fontFamily:'Barlow Condensed, Impact, sans-serif', fontWeight:900, fontSize:'1.35rem', letterSpacing:'0.04em', color:'#111827', textTransform:'uppercase' }}>✨ Novita' in HRS</div>
            <div style={{ fontSize:'0.7rem', color:'#6b7280', marginTop:2 }}>{entries.length} aggiornamenti · {nonLette.length} da leggere</div>
          </div>
          <button onClick={onChiudi} style={{ width:36, height:36, borderRadius:'50%', background:'#f3f4f6', border:'none', fontSize:'1.3rem', cursor:'pointer', fontWeight:700 }}>×</button>
        </div>
        <div style={{ flex:1, overflowY:'auto', padding:'1rem 1.25rem' }}>
          {entries.length === 0 && (
            <div style={{ textAlign:'center', color:'#9ca3af', fontSize:'0.9rem', padding:'2rem 0', fontStyle:'italic' }}>Nessuna novita' al momento.</div>
          )}
          {entries.map(e => {
            const meta = CHANGELOG_TYPE_META[e.type] || CHANGELOG_TYPE_META.notice;
            const isNew = !readIds.has(e.id);
            return (
              <div key={e.id}
                style={{ borderLeft:`4px solid ${meta.color}`, background:isNew?meta.bg:'#fafafa', border:`1px solid ${isNew?meta.border:'#e5e7eb'}`, borderRadius:10, padding:'0.85rem 1rem', marginBottom:10, position:'relative' }}>
                <div style={{ display:'flex', alignItems:'flex-start', gap:8, marginBottom:6 }}>
                  <span style={{ fontSize:'1.15rem', lineHeight:1 }}>{e.icon || '•'}</span>
                  <div style={{ flex:1 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap' }}>
                      <span style={{ fontWeight:800, color:'#111827', fontSize:'0.95rem' }}>{e.title}</span>
                      <span style={{ background:meta.color, color:'#fff', fontSize:'0.62rem', padding:'2px 7px', borderRadius:99, fontWeight:800, textTransform:'uppercase', letterSpacing:'0.04em' }}>{meta.label}</span>
                      {isNew && <span style={{ background:'#dc2626', color:'#fff', fontSize:'0.6rem', padding:'2px 7px', borderRadius:99, fontWeight:800, letterSpacing:'0.04em' }}>NUOVO</span>}
                    </div>
                    <div style={{ fontFamily:'monospace', fontSize:'0.7rem', color:'#9ca3af', marginTop:2 }}>{fmtEntryDate(e.entry_date)}</div>
                  </div>
                </div>
                {e.description && (
                  <div style={{ fontSize:'0.85rem', color:'#374151', lineHeight:1.5, whiteSpace:'pre-wrap', marginTop:6 }}>{e.description}</div>
                )}
                {isNew && (
                  <button onClick={()=>onMarkRead(e.id)}
                    style={{ marginTop:8, background:'#fff', border:`1px solid ${meta.color}`, color:meta.color, borderRadius:8, padding:'4px 10px', fontSize:'0.72rem', fontWeight:700, cursor:'pointer' }}>
                    ✓ Segna come letta
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {nonLette.length > 0 && (
          <div style={{ padding:'0.75rem 1.25rem', borderTop:'1px solid #e5e7eb', flexShrink:0 }}>
            <button onClick={onMarkAllRead}
              style={{ width:'100%', padding:'0.7rem', borderRadius:12, border:'none', background:'#16a34a', color:'#fff', fontWeight:700, fontSize:'0.85rem', cursor:'pointer' }}>
              ✓ Segna tutte come lette ({nonLette.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── APP ───────────────────────────────────────────────────────────────────────
export default function App() {
  const [logged, setLogged] = useState(false);
  const [ruolo, setRuolo] = useState(null);
  const [tab, setTab] = useState('oggi');
  const [loading, setLoading] = useState(true);
  const [loadingData, setLoadingData] = useState(false);

  const [dataTarget, setDataTarget] = useState(todayIso()); // data compilazione attiva
  const [agentiOggi, setAgentiOggi]   = useState([]);
  const [tuttiAgenti, setTuttiAgenti] = useState([]);
  const [agentiDB, setAgentiDB]       = useState([]);
  const [shiftsSettimana, setShiftsSettimana] = useState([]);
  const [reports, setReports]         = useState([]);
  const [reportOggi, setReportOggi]   = useState(null);
  const [reportIeri, setReportIeri]   = useState(null);
  const [hrsSvcIds, setHrsSvcIds]     = useState([]);
  // Quali fra quei servizi sono il controllo accessi: i loro collaboratori
  // vanno in fondo all'elenco, con l'indicazione accanto al nome.
  const svcCARef = useRef(new Set());
  // service_id → mondo (es. 'BEL_SF'), letto dal nome del servizio di PLAN.
  const svcAzRef = useRef(new Map());
  // Servizi che l'app segue solo dal 2027 (Serfontana, logistica)
  const svcNuoviRef = useRef(new Set());
  const seguito = s => s.date >= DATA_DUE_AZIENDE || !svcNuoviRef.current.has(s.service_id);
  const [agMap, setAgMap]             = useState({});
  const [ignoredDates, setIgnoredDates] = useState(new Set());
  const [refreshing, setRefreshing]   = useState(false);

  const [datiAgenti, setDatiAgenti]   = useState({});
  const [osservazioni, setOsservazioni] = useState({});
  const [lavorazioni, setLavorazioni] = useState([]);
  // Allegati gia' caricati per sezione: { [areaId]: [{ id, path, filename, mime, url }] }
  const [fileSezioni, setFileSezioni] = useState({});
  // Allegati scelti ma non ancora caricati: { [areaId]: [{ f, url }] }. Vivono qui
  // e non in VistaOggi per non perderli quando JAS cambia tab prima di inviare.
  const [nuoviFileSez, setNuoviFileSez] = useState({});
  // Date per cui la bozza e' gia' stata valutata in questa sessione: evita che
  // cambiando tab venga riapplicata una bozza superata.
  const bozzaValutataRef = useRef({});
  const [inviato, setInviato]         = useState(false);
  const [notifica, setNotifica]       = useState(null);
  const notificaTimerRef              = useRef(null);
  const seenShiftIdsRef               = useRef(new Set());
  // Dal 01.01.2027 l'app ha due ambienti, uno per azienda: si passa dall'uno
  // all'altro coi due bottoni sotto la frase del giorno.
  const [ambiente, setAmbiente] = useState(null);
  const [quoteIndex, setQuoteIndex]   = useState(() => getQuoteIndexForToday());
  const [pendenzeAperte, setPendenzeAperte]     = useState([]);
  const [pendenzeStoriche, setPendenzeStoriche] = useState([]);
  // Dal 01.01.2027 ogni pendenza e' di un reparto: si vedono solo le sue.
  const [pendenzeOpen, setPendenzeOpen]         = useState(false);
  const [toastPendenza, setToastPendenza]       = useState(null);
  const toastPendenzaTimerRef                   = useRef(null);
  const [changelog, setChangelog]     = useState([]);
  const [changelogReadIds, setChangelogReadIds] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem(CHANGELOG_LS_KEY) || '[]')); }
    catch { return new Set(); }
  });
  const [changelogOpen, setChangelogOpen] = useState(false);

  const DATA_OGGI = todayIso();
  const DATA_IERI = yesterdayIso();

  // Carica i dati per una data specifica (oggi o giorno passato)
  const caricaDataTarget = useCallback(async (date, svcIds, agMapRef) => {
    setLoadingData(true);
    // Il giorno si ricarica dal DB: la bozza di questa data torna valutabile.
    if (bozzaValutataRef.current) bozzaValutataRef.current[date] = false;
    try {
      const c = await sb();
      const { data:sData } = await c.from('shifts').select('*').eq('date',date).in('service_id',svcIds);
      const agGiorno=righeDelGiorno((sData||[]).filter(seguito), agMapRef, svcCARef.current, svcAzRef.current);

      setAgentiOggi(agGiorno);
      setDataTarget(date);
      setLavorazioni([]);
      setOsservazioni({});
      setFileSezioni({});
      // Cambio giorno: gli allegati scelti e non ancora inviati erano del giorno precedente.
      setNuoviFileSez(prev => {
        Object.values(prev).flat().forEach(({url}) => { if (url) URL.revokeObjectURL(url); });
        return {};
      });

      const { data:rpts2 } = await c.from('hrs_reports').select('*').order('date',{ascending:false}).limit(90);
      setReports(rpts2||[]);
      const rData = (rpts2||[]).find(r=>r.date===date)||null;
      setReportOggi(rData);
      setReportIeri((rpts2||[]).find(r=>r.date===DATA_IERI)||null);

      if (!rData) {
        const dIniz={};
        agGiorno.forEach(ag=>{dIniz[ag.id]=datiIniziali(ag);});
        setDatiAgenti(dIniz); setInviato(false);
      } else {
        setInviato(true);
        const{data:entries}=await c.from('hrs_report_entries').select('*').eq('report_id',rData.id);
        const{data:sezioni}=await c.from('hrs_report_sections').select('*').eq('report_id',rData.id);
        const nuoviDati={}; const nuoviAgenti=[...agGiorno];
        const idsInLista=new Set(nuoviAgenti.map(a=>a.id));
        // Raggruppa le entries per agent_id per rilevare i turni SPLIT (piu' righe stesso agente).
        const entriesByAgent = {};
        const extraManuali = [];
        // Gli interinali hanno tutti lo stesso collaboratore di PLAN: a
        // distinguerli e' il nome, se no due operatori diventerebbero un
        // turno spezzato di una persona sola.
        (entries||[]).forEach(e=>{
          if (e.agent_id) {
            const k = chiaveRigaEntry(e, agMapRef);
            if (!entriesByAgent[k]) entriesByAgent[k] = [];
            entriesByAgent[k].push(e);
          } else {
            extraManuali.push(e);
          }
        });
        Object.entries(entriesByAgent).forEach(([aid, ents])=>{
          const sorted = ents.sort((a,b)=>String(a.inizio||'').localeCompare(String(b.inizio||'')));
          const primoNota = sorted.find(e=>e.nota)?.nota || '';
          if (sorted.length === 1) {
            const e = sorted[0];
            const _ini = e.inizio || (e.area==='ASS'?null:'07:00');
            const _fin = e.fine   || (e.area==='ASS'?null:'17:00');
            nuoviDati[aid] = { area:e.area, inizio:_ini, fine:_fin, pausa:String(e.pausa ?? 30), nota:primoNota };
          } else {
            // Turno spezzato: formato segmenti
            nuoviDati[aid] = {
              segmenti: sorted.map(e => ({
                area: e.area,
                inizio: e.inizio || '07:00',
                fine: e.fine || '12:00',
                pausa: String(e.pausa ?? 0),
              })),
              nota: primoNota,
            };
          }
          if(!idsInLista.has(aid)){
            // Riga di un interinale che in PLAN non c'e' piu' (nome cambiato
            // dopo l'invio): torna col nome che aveva, non come "aggiunto".
            const op = typeof aid==='string' && aid.startsWith('op:');
            const ag = op ? null : agMapRef?.[aid];
            nuoviAgenti.push(op
              ? {id:aid, nome:sorted[0].agent_name, agenteId:sorted[0].agent_id, agenzia:true, fuoriPlan:true, extra:false, shift_inizio:null, shift_fine:null}
              : {id:aid, nome:ag?.name||sorted[0].agent_name, extra:true, shift_inizio:null, shift_fine:null});
            idsInLista.add(aid);
          }
        });
        extraManuali.forEach(e=>{
          const xid=`extra_${e.id}`;
          const _ini = e.inizio || (e.area==='ASS'?null:'07:00');
          const _fin = e.fine   || (e.area==='ASS'?null:'17:00');
          nuoviAgenti.push({id:xid, nome:e.agent_name, extra:true});
          nuoviDati[xid] = { area:e.area, inizio:_ini, fine:_fin, pausa:String(e.pausa ?? 30), nota:e.nota||'' };
        });
        // Chi e' stato pianificato dopo l'invio (es. un nome TPS aggiunto) parte
        // dagli orari di PLAN: senza, la sua riga si salvava senza ore.
        agGiorno.forEach(ag=>{ if(!nuoviDati[ag.id]) nuoviDati[ag.id]=datiIniziali(ag); });
        setAgentiOggi(nuoviAgenti); setDatiAgenti(nuoviDati);
        const nuoveOss={}; (sezioni||[]).forEach(s=>{nuoveOss[s.area]=s.osservazione;}); setOsservazioni(nuoveOss);

        // Allegati delle sezioni, raggruppati per area.
        try {
          const { data:fRows } = await c.from('hrs_report_section_files')
            .select('*').eq('report_id', rData.id).order('uploaded_at',{ascending:true});
          const perArea={};
          (fRows||[]).forEach(f=>{
            const { data:urlData } = c.storage.from(BUCKET_SEZIONI).getPublicUrl(f.path);
            if(!perArea[f.area]) perArea[f.area]=[];
            perArea[f.area].push({ ...f, url: urlData?.publicUrl || '' });
          });
          setFileSezioni(perArea);
        } catch(e){ console.warn('Allegati sezione:', e); }
        // Ricostruisci le Lavorazioni Speciali (LS) dal DB: le entries/sections
        // hanno area='LS_<id>' e lavorazione_nome, ma la lista `lavorazioni` era
        // resettata a [] all'inizio. Senza questo, agenti+osservazioni assegnati
        // a una LS scompaiono dalla UI al ricarico.
        const lavRic=[]; const lavIds=new Set();
        const raccogliLS=(area,nome)=>{
          if(!area||!area.startsWith('LS_')||!nome)return;
          const rawId=area.slice(3);
          if(lavIds.has(rawId))return;
          lavIds.add(rawId);
          const numId=Number(rawId);
          lavRic.push({id:Number.isFinite(numId)?numId:rawId,nome});
        };
        (entries||[]).forEach(e=>raccogliLS(e.area,e.lavorazione_nome));
        (sezioni||[]).forEach(s=>raccogliLS(s.area,s.lavorazione_nome));
        if(lavRic.length>0)setLavorazioni(lavRic);
      }
    } catch(e){console.error(e);}
    setLoadingData(false);
  }, [DATA_IERI]);

  const loadData = useCallback(async () => {
    if (!logged) return;
    setLoading(true);
    try {
      const c = await sb();
      // I servizi HRS di PLAN: stadio, Glassfloor, controllo accessi e, dal
      // 2027, anche Serfontana e logistica (prima l'app non li seguiva).
      const { data:svcHrs } = await c.from('services').select('id,name').ilike('name', '%HRS%');
      const hrsServices = (svcHrs||[]).filter(s => tipoServizio(s.name));
      const svcIds = hrsServices.map(s=>s.id);
      svcCARef.current = new Set(hrsServices.filter(s=>tipoServizio(s.name)==='CA').map(s=>s.id));
      svcNuoviRef.current = new Set(hrsServices.filter(s=>['SF','SD','LO'].includes(tipoServizio(s.name))).map(s=>s.id));
      svcAzRef.current = new Map(hrsServices.map(s=>[s.id, mondoDiServizio(s.name)]).filter(([,az])=>az));
      setHrsSvcIds(svcIds);
      console.log('Servizi HRS trovati:', hrsServices.map(s=>s.name));

      const { data:agenti } = await c.from('agents').select('id,name').order('name');
      setTuttiAgenti(agenti||[]);
      setAgentiDB(agenti||[]);
      const aMap={}; (agenti||[]).forEach(a=>{aMap[a.id]=a;});
      setAgMap(aMap);

      if (svcIds.length>0) {
        const oggi=new Date(); oggi.setHours(0,0,0,0);
        const fine7=new Date(oggi); fine7.setDate(oggi.getDate()+6);
        const inizioIndietro=new Date(oggi); inizioIndietro.setDate(oggi.getDate()-GIORNI_INDIETRO);
        const{data:sWeek}=await c.from('shifts').select('*').gte('date',isoDate(inizioIndietro)).lte('date',isoDate(fine7)).in('service_id',svcIds);
        setShiftsSettimana((sWeek||[]).filter(turnoDelGiorno).filter(seguito));

        // Carica date ignorate (giorni esclusi dalla lista rapporti mancanti)
        const { data:ignored } = await c.from('hrs_ignored_dates').select('date');
        setIgnoredDates(new Set((ignored||[]).map(r=>r.date)));

        await caricaDataTarget(DATA_OGGI, svcIds, aMap);
      }
    } catch(e){console.error('Load error:',e);}
    setLoading(false);
  }, [logged, DATA_OGGI, caricaDataTarget]);

  useEffect(()=>{ loadData(); },[loadData]);

  // Carica la frase del giorno: check override in daily_phrase, altrimenti indice deterministico.
  useEffect(() => {
    if (!logged) return;
    let alive = true;
    (async () => {
      try {
        const c = await sb();
        const oggi = todayIso();
        const { data } = await c.from('daily_phrase').select('phrase').eq('date', oggi).limit(1);
        if (!alive) return;
        let idx = getQuoteIndexForToday();
        if (data && data[0] && data[0].phrase) {
          try {
            const parsed = JSON.parse(data[0].phrase);
            if (typeof parsed?.index === 'number' && parsed.index >= 0 && parsed.index < QUOTES.length) idx = parsed.index;
          } catch {}
        }
        setQuoteIndex(idx);
      } catch (e) { console.warn('Quote load:', e); }
    })();
    return () => { alive = false; };
  }, [logged]);

  // Carica le novita' (Changelog HRS) da Supabase — tabella hrs_changelog.
  useEffect(() => {
    if (!logged) return;
    let alive = true;
    (async () => {
      try {
        const c = await sb();
        const { data } = await c.from('hrs_changelog')
          // Tutte le colonne: la colonna del reparto (azienda) arriva da sola
          // quando il database l'ha; chiederla per nome prima dell'SQL farebbe
          // fallire la lettura e le novita' sparirebbero.
          .select('*')
          .eq('active', true)
          .order('entry_date', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(20);
        if (alive && data) setChangelog(data);
      } catch (e) { console.warn('Changelog load:', e); }
    })();
    return () => { alive = false; };
  }, [logged]);

  const markChangelogRead = (id) => {
    setChangelogReadIds(prev => {
      const next = new Set(prev); next.add(id);
      try { localStorage.setItem(CHANGELOG_LS_KEY, JSON.stringify([...next])); } catch {}
      return next;
    });
  };
  const markAllChangelogRead = () => {
    setChangelogReadIds(prev => {
      const next = new Set(prev);
      // "Letto tutto" vale per le novita' che si stanno vedendo: quelle
      // dell'altro reparto restano da leggere.
      delReparto(changelog, dueAziende(dataTarget) ? mondo(ambiente)?.az : null).forEach(e => next.add(e.id));
      try { localStorage.setItem(CHANGELOG_LS_KEY, JSON.stringify([...next])); } catch {}
      return next;
    });
  };

  // Carica pendenze HRS (aperte e storico ultime 20 risolte).
  // Aggancia agli array di pendenze i loro allegati (files) con URL pubblici.
  const attachFiles = async (c, pendenze) => {
    if (!pendenze || pendenze.length === 0) return pendenze;
    const ids = pendenze.map(p=>p.id);
    const { data: rows } = await c.from('hrs_pendenza_files').select('*').in('pendenza_id', ids).order('uploaded_at', { ascending: true });
    const byPendenza = {};
    (rows||[]).forEach(f => {
      const { data: urlData } = c.storage.from('hrs-pendenze').getPublicUrl(f.path);
      const url = urlData?.publicUrl || '';
      if (!byPendenza[f.pendenza_id]) byPendenza[f.pendenza_id] = [];
      byPendenza[f.pendenza_id].push({ ...f, url });
    });
    return pendenze.map(p => ({ ...p, files: byPendenza[p.id] || [] }));
  };

  const loadPendenze = useCallback(async () => {
    try {
      const c = await sb();
      const [a, s] = await Promise.all([
        c.from('hrs_pendenze').select('*').eq('resolved', false).order('created_at', { ascending: false }).limit(100),
        c.from('hrs_pendenze').select('*').eq('resolved', true).order('resolved_at', { ascending: false }).limit(20),
      ]);
      const aperteConFiles   = await attachFiles(c, a.data || []);
      const storicheConFiles = await attachFiles(c, s.data || []);
      setPendenzeAperte(aperteConFiles);
      setPendenzeStoriche(storicheConFiles);
    } catch(e) { console.warn('Pendenze load:', e); }
  }, []);

  useEffect(() => {
    if (!logged) return;
    loadPendenze();
  }, [logged, loadPendenze]);

  // Subscription realtime sulle pendenze HRS: nuove pendenze → toast + refresh.
  useEffect(() => {
    if (!logged) return;
    let ch = null;
    let alive = true;
    (async () => {
      const c = await sb();
      ch = c.channel('hrs_pendenze_changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'hrs_pendenze' }, (payload) => {
          if (!alive) return;
          if (payload.eventType === 'INSERT') {
            const p = payload.new;
            if (!p.resolved && ruolo === 'jas') {
              setToastPendenza({ titolo: p.title, urgente: p.priority === 'high' });
              if (toastPendenzaTimerRef.current) clearTimeout(toastPendenzaTimerRef.current);
              toastPendenzaTimerRef.current = setTimeout(() => setToastPendenza(null), 7000);
            }
          }
          // Ricarichiamo sempre l'intera lista in modo che anche gli allegati
          // (che vivono in una tabella separata) siano attaccati correttamente.
          loadPendenze();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'hrs_pendenza_files' }, () => {
          if (!alive) return;
          loadPendenze();
        })
        .subscribe();
    })();
    return () => {
      alive = false;
      if (ch) { try { ch.unsubscribe(); } catch {} }
      if (toastPendenzaTimerRef.current) { clearTimeout(toastPendenzaTimerRef.current); toastPendenzaTimerRef.current = null; }
    };
  }, [logged, ruolo, loadPendenze]);

  const risolviPendenza = async (pendenza, nota, files) => {
    try {
      const c = await sb();
      const risolutore = ruolo === 'jas' ? 'JAS' : 'Admin';
      const now = new Date().toISOString();

      // 1) Upload eventuali allegati sul bucket privato prima dell'update.
      let uploadCount = 0;
      if (files && files.length > 0) {
        for (const f of files) {
          const extMatch = /\.([a-z0-9]+)$/i.exec(f.name || '');
          const ext = extMatch ? extMatch[1].toLowerCase() : (f.type === 'application/pdf' ? 'pdf' : 'bin');
          const objPath = `${pendenza.id}/${generaUuid()}.${ext}`;
          const { error: upErr } = await c.storage.from('hrs-pendenze').upload(objPath, f, {
            cacheControl: '3600',
            upsert: false,
            contentType: f.type || 'application/octet-stream',
          });
          if (upErr) { console.warn('Upload allegato:', upErr); continue; }
          const { error: dbErr } = await c.from('hrs_pendenza_files').insert({
            pendenza_id: pendenza.id,
            path: objPath,
            filename: f.name,
            mime: f.type,
            size: f.size,
            uploaded_by_name: risolutore,
          });
          if (dbErr) console.warn('Insert allegato:', dbErr);
          else uploadCount++;
        }
      }

      // 2) Update pendenza → risolta.
      await c.from('hrs_pendenze').update({
        resolved: true,
        resolved_at: now,
        resolved_by_name: risolutore,
        resolution_note: nota || null,
      }).eq('id', pendenza.id);

      // 3) Ricarica le pendenze (per allegare i file appena caricati alla card storica).
      loadPendenze();

      // Notifica Telegram — solo su risoluzione.
      const priorityLabel = pendenza.priority === 'high' ? ' <b>[URGENTE]</b>' : '';
      const notaLine = nota ? `\n<i>Nota:</i> ${nota}` : '';
      const filesLine = uploadCount > 0 ? `\n<i>Allegati:</i> ${uploadCount} file` : '';
      sendTelegram(`✅ <b>Pendenza risolta</b>${priorityLabel} da <b>${risolutore}</b>\n<b>${pendenza.title}</b>${notaLine}${filesLine}`);
    } catch(e) { console.error('Risoluzione pendenza:', e); alert('Errore durante la risoluzione. Riprova.'); }
  };

  // Subscription realtime: nuovi turni pianificati (INSERT su shifts) sui servizi HRS Stadio.
  // Mostra un toast a JAS e ricarica la vista se il turno cade sulla data attualmente aperta.
  useEffect(() => {
    if (!logged || ruolo !== 'jas' || hrsSvcIds.length === 0) return;
    let ch = null;
    let alive = true;
    (async () => {
      const c = await sb();
      const hrsIds = new Set(hrsSvcIds);
      ch = c.channel('hrs_shifts_new')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'shifts' }, (payload) => {
          if (!alive) return;
          const s = payload.new;
          if (!s || !hrsIds.has(s.service_id)) return;
          // Turno inserito su un giorno gia' passato: non riapre nulla, nessun avviso.
          if (!turnoDelGiorno(s) || !seguito(s)) return;
          if (seenShiftIdsRef.current.has(s.id)) return;
          seenShiftIdsRef.current.add(s.id);
          const nome = agMap[s.agent_id]?.name || s.agent_id || 'Collaboratore';
          const ora = s.start_time ? String(s.start_time).slice(0,5) : '';
          const fin = s.end_time ? String(s.end_time).slice(0,5) : '';
          const orario = ora ? ` · ${ora}${fin?`–${fin}`:''}` : '';
          setNotifica({ nome, data: s.date, testo: `${nome} · ${fmtDateLong(s.date)}${orario}` });
          if (notificaTimerRef.current) clearTimeout(notificaTimerRef.current);
          notificaTimerRef.current = setTimeout(() => setNotifica(null), 7000);
          // Se il turno cade sulla data che l'utente sta guardando, ricarica in background
          if (s.date === dataTarget) { caricaDataTarget(dataTarget, hrsSvcIds, agMap); }
        })
        .subscribe();
    })();
    return () => {
      alive = false;
      if (ch) { try { ch.unsubscribe(); } catch(e){} }
      if (notificaTimerRef.current) { clearTimeout(notificaTimerRef.current); notificaTimerRef.current = null; }
    };
  }, [logged, ruolo, hrsSvcIds, agMap, dataTarget, caricaDataTarget]);

  const handleSelectDate = useCallback(async (iso) => {
    setTab('oggi');
    await caricaDataTarget(iso, hrsSvcIds, agMap);
  }, [hrsSvcIds, agMap, caricaDataTarget]);

  const tornaAdOggi = useCallback(async () => {
    await caricaDataTarget(DATA_OGGI, hrsSvcIds, agMap);
  }, [DATA_OGGI, hrsSvcIds, agMap, caricaDataTarget]);

  const handleRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      // Aggiorna eventuali service worker (safety net per PWA future).
      if ('serviceWorker' in navigator) {
        try {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map(r => r.update()));
        } catch {}
      }
      // Hard reload con cache-buster: su iOS Safari / PWA da home screen,
      // il bundle JS/CSS resta in cache. Un semplice loadData() ricarica
      // solo i dati DB e le modifiche di codice dell'ultimo deploy non
      // appaiono. Cambiare il query param forza fetch fresh di index.html.
      const url = new URL(window.location.href);
      url.searchParams.set('_r', String(Date.now()));
      window.location.replace(url.toString());
    } catch(e) {
      console.error('Refresh error:', e);
      // Fallback: reload classico.
      try { window.location.reload(); } catch {}
      setRefreshing(false);
    }
  }, [refreshing]);

  if (!logged) return <LoginScreen onLogin={r=>{
    setLogged(true);
    setRuolo(r);
    if (r === 'jas') {
      const ora = new Date().toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});
      const dataOggi = fmtDateLong(todayIso());
      sendTelegram(`🔓 <b>JAS</b> ha effettuato l'accesso — ${dataOggi} · ${ora}`);
    }
  }}/>;

  // Dal 01.01.2027: prima di entrare si sceglie il reparto.
  if (ruolo === 'jas' && dueAziende(dataTarget) && !ambiente)
    return <ScegliReparto onScegli={setAmbiente}/>;

  const repAttivo = dueAziende(dataTarget) ? mondo(ambiente)?.az : null;
  const pendAperte   = delReparto(pendenzeAperte, repAttivo);
  const pendStoriche = delReparto(pendenzeStoriche, repAttivo);
  // Le novita' dell'app: quelle del reparto piu' quelle che valgono per tutti.
  const novita       = delReparto(changelog, repAttivo);

  const isPassato = dataTarget !== DATA_OGGI;

  return (
    <div style={{ height:'100vh', display:'flex', flexDirection:'column', background:'#f9fafb', maxWidth:520, margin:'0 auto' }}>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}@keyframes slideDown{from{transform:translateY(-100%);opacity:0}to{transform:translateY(0);opacity:1}}@keyframes chPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.15)}}@keyframes micPulse{0%,100%{box-shadow:0 0 0 0 rgba(220,38,38,0.6)}50%{box-shadow:0 0 0 8px rgba(220,38,38,0)}}`}</style>

      {changelogOpen && (
        <ModaleChangelog entries={novita} readIds={changelogReadIds}
          onMarkRead={markChangelogRead} onMarkAllRead={markAllChangelogRead}
          onChiudi={()=>setChangelogOpen(false)}/>
      )}

      {pendenzeOpen && (
        <ModalePendenze aperte={pendAperte} storiche={pendStoriche}
          onRisolvi={risolviPendenza}
          onChiudi={()=>setPendenzeOpen(false)}/>
      )}

      {/* TOAST nuova pendenza HRS (JAS) */}
      {toastPendenza && (
        <div onClick={()=>{ setPendenzeOpen(true); setToastPendenza(null); }}
          style={{ position:'fixed', top:12, left:12, right:12, maxWidth:496, margin:'0 auto', background:toastPendenza.urgente?'#dc2626':'#f59e0b', color:'#fff', padding:'0.85rem 1rem', borderRadius:14, zIndex:200, boxShadow:'0 8px 24px rgba(0,0,0,0.25)', display:'flex', alignItems:'center', gap:10, cursor:'pointer', animation:'slideDown 0.25s ease-out' }}>
          <Icon name="tasks" size={22}/>
          <div style={{ flex:1, fontSize:'0.85rem', lineHeight:1.35 }}>
            <div style={{ fontWeight:800, marginBottom:1 }}>{toastPendenza.urgente?'Nuova pendenza URGENTE':'Nuova pendenza'}</div>
            <div style={{ opacity:0.95 }}>{toastPendenza.titolo}</div>
          </div>
          <button onClick={(e)=>{ e.stopPropagation(); setToastPendenza(null); }}
            style={{ background:'rgba(255,255,255,0.2)', border:'none', color:'#fff', fontSize:'1.1rem', cursor:'pointer', padding:'2px 8px', borderRadius:8, fontWeight:700 }}>×</button>
        </div>
      )}

      {/* TOAST nuovo turno pianificato (JAS) */}
      {notifica && (
        <div onClick={()=>{ if(notifica?.data && notifica.data!==dataTarget){ handleSelectDate(notifica.data); } setNotifica(null); }}
          style={{ position:'fixed', top:12, left:12, right:12, maxWidth:496, margin:'0 auto', background:'#2563eb', color:'#fff', padding:'0.85rem 1rem', borderRadius:14, zIndex:200, boxShadow:'0 8px 24px rgba(37,99,235,0.35)', display:'flex', alignItems:'center', gap:10, cursor:'pointer', animation:'slideDown 0.25s ease-out' }}>
          <Icon name="calendar" size={22}/>
          <div style={{ flex:1, fontSize:'0.85rem', lineHeight:1.35 }}>
            <div style={{ fontWeight:800, marginBottom:1 }}>Nuovo turno pianificato</div>
            <div style={{ opacity:0.95 }}>{notifica.testo}</div>
          </div>
          <button onClick={(e)=>{ e.stopPropagation(); setNotifica(null); }}
            style={{ background:'rgba(255,255,255,0.2)', border:'none', color:'#fff', fontSize:'1.1rem', cursor:'pointer', padding:'2px 8px', borderRadius:8, fontWeight:700 }}>×</button>
        </div>
      )}

      {/* HEADER — dal 01.01.2027 prende il colore dell'azienda scelta */}
      <div style={{ background:dueAziende(dataTarget)?aziendaDiMondo(ambiente).tema:ORANGE, color:'#fff', padding:'2.5rem 1rem 0.75rem', flexShrink:0, transition:'background 0.2s' }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'0.75rem' }}>
          <div>
            <div style={{ fontWeight:900, fontSize:dueAziende(dataTarget)?'1.15rem':'1.5rem', whiteSpace:'nowrap', letterSpacing:'0.06em' }}>HRS {dueAziende(dataTarget) && mondo(ambiente) ? mondo(ambiente).cantiere.toUpperCase() : 'STADIO'}</div>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginTop:2 }}>
              <div style={{ fontSize:'0.78rem', opacity:0.85 }}>{fmtDateLong(dataTarget)}</div>
              {isPassato && (
                <button onClick={tornaAdOggi}
                  style={{ fontSize:'0.68rem', background:'rgba(255,255,255,0.25)', border:'none', borderRadius:8, padding:'2px 8px', color:'#fff', cursor:'pointer', fontWeight:700 }}>
                  ← Oggi
                </button>
              )}
            </div>
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            {(() => {
              const aperteCount = pendAperte.length;
              const highCount = pendAperte.filter(p=>p.priority==='high').length;
              return (
                <button onClick={()=>setPendenzeOpen(true)} title="Pendenze HRS"
                  style={{ position:'relative', width:38, height:38, borderRadius:'50%', background:'rgba(255,255,255,0.2)', border:'2px solid rgba(255,255,255,0.4)', color:'#fff', cursor:'pointer', fontSize:'1rem', display:'flex', alignItems:'center', justifyContent:'center', padding:0, lineHeight:1 }}>
                  <Icon name="tasks" size={18}/>
                  {aperteCount > 0 && (
                    <span style={{ position:'absolute', top:-4, right:-4, minWidth:18, height:18, padding:'0 5px', borderRadius:9, background:highCount>0?'#dc2626':'#f59e0b', color:'#fff', fontSize:'0.65rem', fontWeight:900, display:'flex', alignItems:'center', justifyContent:'center', boxShadow:'0 2px 6px rgba(0,0,0,0.25)', animation:'chPulse 2s ease-in-out infinite' }}>
                      {aperteCount}
                    </span>
                  )}
                </button>
              );
            })()}
            {(() => {
              const nonLette = novita.filter(e => !changelogReadIds.has(e.id)).length;
              return (
                <button onClick={()=>setChangelogOpen(true)} title="Novita' in HRS"
                  style={{ position:'relative', width:38, height:38, borderRadius:'50%', background:'rgba(255,255,255,0.2)', border:'2px solid rgba(255,255,255,0.4)', color:'#fff', cursor:'pointer', fontSize:'1rem', display:'flex', alignItems:'center', justifyContent:'center', padding:0, lineHeight:1 }}>
                  ✨
                  {nonLette > 0 && (
                    <span style={{ position:'absolute', top:-4, right:-4, minWidth:18, height:18, padding:'0 5px', borderRadius:9, background:'#dc2626', color:'#fff', fontSize:'0.65rem', fontWeight:900, display:'flex', alignItems:'center', justifyContent:'center', boxShadow:'0 2px 6px rgba(0,0,0,0.25)', animation:'chPulse 2s ease-in-out infinite' }}>
                      {nonLette}
                    </span>
                  )}
                </button>
              );
            })()}
            <button onClick={handleRefresh} disabled={refreshing} title="Aggiorna"
              style={{ width:38, height:38, borderRadius:'50%', background:'rgba(255,255,255,0.2)', border:'2px solid rgba(255,255,255,0.4)', color:'#fff', cursor:refreshing?'wait':'pointer', fontSize:'1rem', display:'flex', alignItems:'center', justifyContent:'center', padding:0, lineHeight:1 }}>
              <span style={{ display:'inline-block', animation:refreshing?'spin 0.8s linear infinite':'none' }}>🔄</span>
            </button>
            <div style={{ width:42, height:42, borderRadius:'50%', background:'rgba(255,255,255,0.2)', border:'2px solid rgba(255,255,255,0.4)', display:'flex', alignItems:'center', justifyContent:'center', fontWeight:900, fontSize:'0.8rem' }}>
              {ruolo==='admin'?'ADM':'JAS'}
            </div>
          </div>
        </div>
        {/* FRASE DEL GIORNO — sincronizzata con PLAN */}
        {quoteIndex !== null && QUOTES[quoteIndex] && (
          <div style={{ background:'rgba(255,255,255,0.14)', border:'1px solid rgba(255,255,255,0.22)', borderRadius:12, padding:'8px 12px', marginBottom:'0.65rem', textAlign:'center' }}>
            <div style={{ fontFamily:'Georgia, "Cormorant Garamond", serif', fontStyle:'italic', fontWeight:700, fontSize:'0.9rem', color:'#fff', lineHeight:1.35, letterSpacing:'0.01em', textShadow:'0 1px 1px rgba(0,0,0,0.08)' }}>
              "{QUOTES[quoteIndex][0]}"
            </div>
            <div style={{ fontFamily:'monospace', fontSize:'0.62rem', fontWeight:700, color:'rgba(255,255,255,0.9)', marginTop:4, letterSpacing:'0.05em', textTransform:'uppercase' }}>
              — {QUOTES[quoteIndex][1]}
            </div>
          </div>
        )}
        {/* AZIENDA e, sotto, CANTIERE — solo dal 01.01.2027 */}
        {ruolo==='jas' && dueAziende(dataTarget) && (() => {
          const attuale = mondo(ambiente) || MONDI[0];
          const bottone = (chiave, scelta, testo, piccolo, vai) => (
            <button key={chiave} onClick={vai}
              style={{ flex:1, padding:piccolo?'0.5rem':'0.65rem 0.5rem', borderRadius:12, cursor:'pointer', fontWeight:800, fontSize:piccolo?'0.78rem':'0.82rem', letterSpacing:'0.04em',
                background:scelta?'#fff':'rgba(255,255,255,0.14)', color:scelta?azienda(attuale.az).tema:'#fff',
                border:scelta?'2px solid #fff':'2px solid rgba(255,255,255,0.35)' }}>
              {testo}
            </button>
          );
          // Cambiando azienda si resta sullo stesso cantiere.
          const vai = (az, cantiere) => setAmbiente(MONDI.find(m => m.az === az && m.cantiere === cantiere).id);
          return (
            <div style={{ display:'flex', flexDirection:'column', gap:6, marginBottom:'0.65rem' }}>
              <div style={{ display:'flex', gap:8 }}>{AZIENDE.map(az => bottone(az.id, az.id === attuale.az, az.nome, false, ()=>vai(az.id, attuale.cantiere)))}</div>
              <div style={{ display:'flex', gap:8 }}>{['Stadio','Serfontana'].map(k => bottone(k, k === attuale.cantiere, k, true, ()=>vai(attuale.az, k)))}</div>
            </div>
          );
        })()}
        {ruolo==='jas' && (
        <div style={{ display:'flex', background:'rgba(0,0,0,0.18)', borderRadius:16, padding:4, gap:4 }}>
          {[{id:'oggi',icon:'oggi',l:'Oggi'},{id:'settimana',icon:'calendar',l:'Sett.'},{id:'archivio',icon:'archive',l:'Archivio'},{id:'fatture',icon:'tasks',l:'Fatture'}].map(t=>(
            <button key={t.id} onClick={()=>setTab(t.id)}
              style={{ flex:1, padding:'0.6rem 0', borderRadius:12, border:'none', cursor:'pointer', fontWeight:700, fontSize:'0.8rem',
                background:tab===t.id?'#fff':'transparent', color:tab===t.id?ORANGE_DARK:'rgba(255,255,255,0.85)',
                display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}>
              <Icon name={t.icon} size={16}/>{t.l}
            </button>
          ))}
        </div>
        )}
      </div>

      {IS_PROVA && (
        <div style={{ background:'#fbbf24', color:'#111827', fontFamily:'monospace', fontSize:'0.62rem', fontWeight:700, letterSpacing:'0.1em', textAlign:'center', padding:'3px 6px' }}>
          VERSIONE DI PROVA — NON E&#39; L&#39;APP UFFICIALE{(import.meta.env && import.meta.env.VITE_HRS_VER) ? ` · ${import.meta.env.VITE_HRS_VER}` : ''}
        </div>
      )}
      {/* STATUS BANNER */}
      <StatusBanner reportOggi={reports.find(r=>r.date===DATA_OGGI)||null} reportIeri={reportIeri}/>

      {/* CONTENUTO */}
      {loading ? (
        <div style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:16 }}>
          <div style={{ width:44, height:44, border:`4px solid ${ORANGE}`, borderTopColor:'transparent', borderRadius:'50%', animation:'spin 0.8s linear infinite' }}/>
          <div style={{ color:'#9ca3af', fontSize:'0.9rem' }}>Caricamento…</div>
        </div>
      ) : (
        <div style={{ flex:1, display:'flex', flexDirection:'column', overflow:'hidden' }}>
          {ruolo==='admin' ? (
            <VistaAdmin mondoServizi={svcAzRef.current} reports={reports} agentiDB={agentiDB} shiftsSettimana={shiftsSettimana} ignoredDates={ignoredDates} setIgnoredDates={setIgnoredDates}/>
          ) : (
            <>
              {tab==='oggi' && (
                loadingData ? (
                  <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center' }}>
                    <div style={{ width:36, height:36, border:`3px solid ${ORANGE}`, borderTopColor:'transparent', borderRadius:'50%', animation:'spin 0.8s linear infinite' }}/>
                  </div>
                ) : (
                  <VistaOggi agenti={agentiOggi} setAgenti={setAgentiOggi}
                    datiAgenti={datiAgenti} setDatiAgenti={setDatiAgenti}
                    osservazioni={osservazioni} setOsservazioni={setOsservazioni}
                    lavorazioni={lavorazioni} setLavorazioni={setLavorazioni}
                    tuttiAgenti={tuttiAgenti} inviato={inviato} setInviato={setInviato}
                    reportOggi={reportOggi} setReportOggi={setReportOggi} dataOggi={dataTarget}
                    pendenzeAperte={pendAperte} onApriPendenze={()=>setPendenzeOpen(true)}
                    fileSezioni={fileSezioni} setFileSezioni={setFileSezioni}
                    nuoviFileSez={nuoviFileSez} setNuoviFileSez={setNuoviFileSez}
                    bozzaValutataRef={bozzaValutataRef} ambiente={ambiente||'BEL_ST'}/>
                )
              )}
              {tab==='settimana' && <VistaSettimana ambiente={dueAziende(DATA_OGGI)?ambiente:null} mondoServizi={svcAzRef.current} shiftsSettimana={shiftsSettimana} agentiDB={agentiDB} reports={reports} ignoredDates={ignoredDates} onSelectDate={handleSelectDate}/>}
              {tab==='archivio' && <VistaArchivio reports={reports} onSelectDate={handleSelectDate}/>}
              {tab==='fatture' && <VistaRifatturazioni az={dueAziende(DATA_OGGI) ? mondo(ambiente||'BEL_ST').az : null}/>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

