// ═══════════════════════════════════════════════════════════════════════
// Banco di prova per le Rifatturazioni.
//
// Un database in memoria che si comporta come Supabase per le poche cose
// che le due app gli chiedono, MA con gli stessi permessi del database
// vero: chi entra come "anon" (l'app di JAS) puo' leggere tutto e
// scrivere SOLO le colonne della destinazione. Serve a provare il giro
// completo — PDF, lettura, proposta, smistamento, totali — senza toccare
// il database di produzione.
// ═══════════════════════════════════════════════════════════════════════
const http = require('http'), fs = require('fs'), path = require('path');

const COLONNE_ANON = ['destinazione', 'rifatturare', 'nota', 'assegnata_da', 'assegnata_at'];
const PERMESSI = {
  anon: {
    hrs_destinazioni:   { select: true },
    hrs_fatture:        { select: true },
    hrs_fattura_righe:  { select: true, update: COLONNE_ANON },
    hrs_tariffe:        {},                       // JAS non vede i prezzi
    agents:             { select: true },
    hrs_reports:        { select: true },
    hrs_report_entries: { select: true },
  },
  authenticated: {
    hrs_destinazioni:   { select: true },
    hrs_fatture:        { select: true, insert: true, update: true, delete: true },
    hrs_fattura_righe:  { select: true, insert: true, update: true, delete: true },
    hrs_tariffe:        { select: true, insert: true, update: true, delete: true },
    agents:             { select: true },
    hrs_reports:        { select: true },
    hrs_report_entries: { select: true },
  },
};

let db = {};
let seq = 0;
const uid = () => `id${++seq}`;

function seed() {
  seq = 0;
  db = {
    hrs_tariffe: [],                 // vuoto: valgono i prezzi scritti nel programma
    hrs_destinazioni: [
      { codice:'ADRIAN', nome:'Adrian', attiva:true, ordine:10, ccg_pct:1.5, speciale:null },
      { codice:'AS', nome:'Stadio Lugano — AS', attiva:true, ordine:20, ccg_pct:1.5, speciale:null },
      { codice:'BELOEDIL', nome:'Beloedil SA', attiva:true, ordine:30, ccg_pct:0, speciale:null },
      { codice:'CA', nome:'Stadio Lugano — Controllo accessi', attiva:true, ordine:35, ccg_pct:1.5, speciale:null },
      { codice:'PS', nome:'Stadio Lugano — PS', attiva:true, ordine:40, ccg_pct:1.5, speciale:null },
      { codice:'SERFONTANA', nome:'Serfontana', attiva:true, ordine:50, ccg_pct:1.5, speciale:null },
      { codice:'T2', nome:'Stadio Lugano — Tappa 2', attiva:true, ordine:60, ccg_pct:1.5, speciale:null },
      { codice:'DELTA', nome:'Non si rifattura (DELTAgroup)', attiva:true, ordine:90, ccg_pct:0, speciale:'esclusa' },
    ],
    // Curcio NON e' in anagrafica: cosi' la sua fornitura non puo' essere
    // dedotta dal rapporto e tocca alla memoria degli articoli.
    agents: [{ id:'ag-barone', name:'BARONE DONATO' }],
    hrs_reports: [
      { id:'rep-24', date:'2026-08-24' },
      { id:'rep-26', date:'2026-08-26' },
      { id:'rep-27', date:'2026-08-27' },
      { id:'rep-31', date:'2026-08-31' },
    ],
    hrs_report_entries: [
      { report_id:'rep-24', agent_id:'ag-barone', area:'PS' },
      { report_id:'rep-26', agent_id:'ag-barone', area:'PS' },
      { report_id:'rep-27', agent_id:'ag-barone', area:'T2' },
    ],
    // Una fattura vecchia gia' smistata: serve sia come memoria degli
    // articoli, sia come caso di quadratura che non torna (netto 999.00).
    hrs_fatture: [
      { id:'fat-vecchia', fornitore:'Edilgroup SA', numero:'FV26/000001', data:'2026-07-31', mese:'2026-07',
        netto:999.00, iva:null, totale:null, ricarico_pct:20, cantiere:'STADIO, Lugano', file_path:null,
        stato:'da-smistare', created_at:'2026-07-31T10:00:00Z', created_by:'prova' },
    ],
    hrs_fattura_righe: [
      { id:'riga-storica', fattura_id:'fat-vecchia', nr:'10000', articolo:'35050229',
        descrizione:'PRESA CORRENTE CEE 400V-32A 5 POLI ROSSO', um:'PZ', qta:1, listino:8.95,
        ribasso:null, netto_unit:8.95, importo:8.95, iva_pct:8.1, ordine:null, bolla:null,
        data_fornitura:'2026-07-20', ritirata_da:null, durevole:false,
        destinazione:'SERFONTANA', rifatturare:'si', nota:null, assegnata_da:'JAS',
        assegnata_at:'2026-07-31T11:00:00Z', created_at:'2026-07-31T10:00:00Z' },
    ],
  };
}
seed();

const vale = (riga, f) => {
  const v = riga[f.col];
  if (f.op === 'eq') return String(v) === String(f.val);
  if (f.op === 'in') return f.val.map(String).includes(String(v));
  if (f.op === 'not_is_null') return v !== null && v !== undefined;
  return true;
};

function esegui(role, body) {
  const { table, op, filters = [], values, order, limit } = body;
  const perm = (PERMESSI[role] || {})[table];
  if (!perm) return { error: { code:'42501', message:`permission denied for table ${table}` } };

  if (op === 'select') {
    if (!perm.select) return { error: { code:'42501', message:'permission denied' } };
    let out = (db[table] || []).filter(r => filters.every(f => vale(r, f)));
    if (order) out = out.slice().sort((a, b) => {
      const x = a[order.col], y = b[order.col];
      const c = (x == null ? '' : String(x)).localeCompare(y == null ? '' : String(y), undefined, { numeric:true });
      return order.asc === false ? -c : c;
    });
    if (limit) out = out.slice(0, limit);
    return { data: out.map(r => ({ ...r })) };
  }

  if (op === 'insert') {
    if (!perm.insert) return { error: { code:'42501', message:`permission denied for table ${table}` } };
    const righe = (Array.isArray(values) ? values : [values]).map(v => ({ id: uid(), created_at:new Date().toISOString(), ...v }));
    if (table === 'hrs_fatture') {
      for (const r of righe) {
        if ((db.hrs_fatture || []).some(x => x.fornitore === r.fornitore && x.numero === r.numero))
          return { error: { code:'23505', message:'duplicate key value violates unique constraint' } };
      }
      righe.forEach(r => { if (r.ricarico_pct == null) r.ricarico_pct = 20; if (!r.stato) r.stato = 'da-smistare'; });
    }
    if (table === 'hrs_fattura_righe') righe.forEach(r => { if (!r.rifatturare) r.rifatturare = 'si'; });
    db[table] = (db[table] || []).concat(righe);
    return { data: righe.map(r => ({ ...r })) };
  }

  if (op === 'update') {
    if (!perm.update) return { error: { code:'42501', message:`permission denied for table ${table}` } };
    if (Array.isArray(perm.update)) {
      const vietate = Object.keys(values).filter(k => !perm.update.includes(k));
      if (vietate.length) return { error: { code:'42501', message:`permission denied for column ${vietate[0]} of table ${table}` } };
    }
    const tocca = (db[table] || []).filter(r => filters.every(f => vale(r, f)));
    tocca.forEach(r => Object.assign(r, values));
    return { data: tocca.map(r => ({ ...r })) };
  }

  if (op === 'delete') {
    if (!perm.delete) return { error: { code:'42501', message:`permission denied for table ${table}` } };
    const resta = (db[table] || []).filter(r => !filters.every(f => vale(r, f)));
    const tolte = (db[table] || []).length - resta.length;
    db[table] = resta;
    if (table === 'hrs_fatture') {
      const vivi = new Set(db.hrs_fatture.map(f => f.id));
      db.hrs_fattura_righe = db.hrs_fattura_righe.filter(r => vivi.has(r.fattura_id));
    }
    return { data: [], count: tolte };
  }
  return { error: { code:'42601', message:'operazione sconosciuta: ' + op } };
}

const TIPI = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.pdf':'application/pdf', '.json':'application/json', '.png':'image/png', '.svg':'image/svg+xml' };

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'POST' && (url === '/db' || url === '/reset')) {
    let raw = '';
    req.on('data', d => raw += d);
    req.on('end', () => {
      try {
        if (url === '/reset') { seed(); res.writeHead(200, { 'content-type':'application/json' }); return res.end('{"ok":true}'); }
        const body = JSON.parse(raw || '{}');
        const out = esegui(body.role || 'anon', body);
        res.writeHead(200, { 'content-type':'application/json' });
        res.end(JSON.stringify(out));
      } catch (e) {
        res.writeHead(500, { 'content-type':'application/json' });
        res.end(JSON.stringify({ error: { code:'500', message:String(e && e.message || e) } }));
      }
    });
    return;
  }
  if (url === '/dump') { res.writeHead(200, { 'content-type':'application/json' }); return res.end(JSON.stringify(db)); }
  const file = path.join(__dirname, url === '/' ? '/plan.html' : url);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('no'); }
    res.writeHead(200, { 'content-type': TIPI[path.extname(file)] || 'text/plain' });
    res.end(data);
  });
}).listen(8095, '127.0.0.1', () => console.log('banco di prova su 8095'));
