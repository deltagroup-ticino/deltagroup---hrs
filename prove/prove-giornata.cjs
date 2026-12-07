// ═══════════════════════════════════════════════════════════════════════
// L'elenco della giornata come lo vede JAS, provato sul codice vero
// dell'app (src/app.jsx), senza browser: si impacchetta il file e si
// chiamano le due funzioni che costruiscono le righe.
//
//   node prove/prove-giornata.cjs
// ═══════════════════════════════════════════════════════════════════════
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prove-giornata-'));
const pacco = path.join(tmp, 'app.cjs');
execFileSync(path.join(__dirname, '..', 'node_modules', '.bin', 'esbuild'),
  [path.join(__dirname, '..', 'src', 'app.jsx'),
   // React entra nel pacchetto: cosi' gira anche fuori dalla cartella.
   '--bundle', '--format=cjs', '--jsx=automatic', '--platform=node',
   '--define:process.env.NODE_ENV="production"', '--outfile=' + pacco],
  { stdio: ['ignore', 'ignore', 'inherit'] });
const { righeDelGiorno, chiaveRigaEntry, datiIniziali, pianoRiga } = require(pacco);

let ok = 0, ko = 0;
const prova = t => console.log('\n── ' + t + ' ' + '─'.repeat(Math.max(0, 62 - t.length)));
const dice = (t, cond) => { if (cond) { ok++; console.log('  ✓ ' + t); } else { ko++; console.log('  ✗ ' + t); } };
const uguale = (t, visto, atteso) => dice(t + (visto === atteso ? '' : ` — visto ${JSON.stringify(visto)}, atteso ${JSON.stringify(atteso)}`), visto === atteso);

// Il mondo di prova: il collaboratore dell'agenzia, due dei nostri, uno
// sul controllo accessi. Stessi dati di PLAN: l'agenzia e' UN agente solo.
const AG = {
  'ag-tps':    { id:'ag-tps',    name:'TPS (Team Personnel Solution SA)' },
  'ag-barone': { id:'ag-barone', name:'BARONE DONATO' },
  'ag-adamo':  { id:'ag-adamo',  name:'ADAMO MICHELE' },
  'ag-aksoz':  { id:'ag-aksoz',  name:'AKSöZ OLGIN' },
};
const CA = new Set(['svc-ca']);
const turno = (id, agent_id, extra={}) => ({ id, agent_id, service_id:'svc-stadio', date:'2026-12-12', start_time:'07:30:00', end_time:'17:00:00', created_at:'2026-12-03T17:00:00Z', ...extra });

// ── PROVA 1 — i nomi scritti in PLAN diventano righe ──────────────────
prova('1. Un turno TPS con due nomi, due righe nell\'elenco');
let righe = righeDelGiorno([
  turno('t1','ag-barone'),
  turno('t2','ag-tps',{ operatori:['Rossi Vasco','Finardi Eugenio'] }),
  turno('t3','ag-adamo'),
], AG, CA);
uguale('le righe sono quattro', righe.length, 4);
uguale('prima i nostri, in ordine alfabetico', righe.map(r=>r.nome).slice(0,2).join(' | '), 'ADAMO MICHELE | BARONE DONATO');
uguale('poi gli interinali, col nome dell\'operatore', righe.map(r=>r.nome).slice(2).join(' | '), 'TPS - Finardi Eugenio | TPS - Rossi Vasco');
dice('ogni operatore ha la sua riga, distinta', new Set(righe.map(r=>r.id)).size === 4);
dice('le righe interinali restano attaccate al collaboratore di PLAN', righe.slice(2).every(r=>r.agenteId==='ag-tps'));
uguale('gli orari sono quelli del turno', righe[2].shift_inizio + '–' + righe[2].shift_fine, '07:30–17:00');
dice('nessuna riga risulta "aggiunta a mano"', righe.every(r=>r.extra===false));

// ── PROVA 2 — turno dell'agenzia senza nomi ───────────────────────────
prova('2. Senza nomi in PLAN, la riga resta quella dell\'agenzia');
righe = righeDelGiorno([turno('t1','ag-barone'), turno('t2','ag-tps')], AG, CA);
uguale('le righe sono due', righe.length, 2);
uguale('la seconda e\' l\'agenzia', righe[1].nome, 'TPS (Team Personnel Solution SA)');
righe = righeDelGiorno([turno('t2','ag-tps',{ operatori:[] })], AG, CA);
uguale('elenco vuoto vale come nessun nome', righe.length, 1);
righe = righeDelGiorno([turno('t2','ag-tps',{ operatori:['  ', ''] })], AG, CA);
uguale('nomi lasciati in bianco: non fanno righe', righe[0].nome, 'TPS (Team Personnel Solution SA)');

// ── PROVA 3 — l'ordine: nostri, interinali, controllo accessi ─────────
prova('3. Gli interinali dopo i nostri, il controllo accessi in fondo');
righe = righeDelGiorno([
  turno('t1','ag-tps',{ operatori:['Rossi Vasco'] }),
  turno('t2','ag-aksoz',{ service_id:'svc-ca' }),
  turno('t3','ag-barone'),
], AG, CA);
uguale('l\'ordine', righe.map(r=>r.nome).join(' | '), 'BARONE DONATO | TPS - Rossi Vasco | AKSöZ OLGIN');
dice('il controllo accessi resta segnato come tale', righe[2].ca === true);

// ── PROVA 4 — due turni TPS lo stesso giorno ──────────────────────────
prova('4. Due turni TPS nello stesso giorno, con orari diversi');
righe = righeDelGiorno([
  turno('t1','ag-tps',{ operatori:['Rossi Vasco'] }),
  turno('t2','ag-tps',{ operatori:['Finardi Eugenio'], start_time:'13:00:00' }),
], AG, CA);
uguale('due righe, una per operatore', righe.length, 2);
uguale('ognuna coi suoi orari', righe.find(r=>/Finardi/.test(r.nome)).shift_inizio, '13:00');
righe = righeDelGiorno([
  turno('t1','ag-tps',{ operatori:['Rossi Vasco'] }),
  turno('t2','ag-tps',{ operatori:['Rossi Vasco'] }),
], AG, CA);
uguale('lo stesso nome due volte non si sdoppia', righe.length, 1);

// ── PROVA 5 — rileggendo un rapporto gia' inviato ─────────────────────
prova('5. Riaprendo il rapporto, le ore tornano all\'operatore giusto');
const e1 = { agent_id:'ag-tps', agent_name:'TPS - Rossi Vasco', area:'PS', inizio:'07:30', fine:'17:00' };
const e2 = { agent_id:'ag-tps', agent_name:'TPS - Finardi Eugenio', area:'AS', inizio:'07:30', fine:'12:00' };
const e3 = { agent_id:'ag-barone', agent_name:'BARONE DONATO', area:'PS', inizio:'07:30', fine:'17:00' };
dice('due operatori non diventano un turno spezzato di uno solo',
  chiaveRigaEntry(e1, AG) !== chiaveRigaEntry(e2, AG));
righe = righeDelGiorno([turno('t2','ag-tps',{ operatori:['Rossi Vasco','Finardi Eugenio'] })], AG, CA);
uguale('la chiave coincide con la riga dell\'elenco',
  chiaveRigaEntry(e1, AG), righe.find(r=>r.nome==='TPS - Rossi Vasco').id);
uguale('per i nostri la chiave resta il collaboratore', chiaveRigaEntry(e3, AG), 'ag-barone');

// ── PROVA 6 — due turni della stessa persona (Paolo 07.12.2026) ──────
prova('6. Controllo Accessi 1 + 2 alla stessa persona: una riga, due fasce');
const CA2 = new Set(['svc-ca1','svc-ca2']);
righe = righeDelGiorno([
  turno('c2','ag-aksoz',{ service_id:'svc-ca2', start_time:'12:30:00', end_time:'18:00:00' }),
  turno('c1','ag-aksoz',{ service_id:'svc-ca1', start_time:'06:30:00', end_time:'12:30:00' }),
], AG, CA2);
uguale('una riga sola per la persona', righe.length, 1);
uguale('due fasce, la mattina prima', righe[0].fasce.map(f=>f.inizio+'-'+f.fine).join(' '), '06:30-12:30 12:30-18:00');
uguale('il piano mostra le due fasce', pianoRiga(righe[0]), '06:30–12:30 · 12:30–18:00');
let di = datiIniziali(righe[0]);
uguale('la riga parte con due fasce compilate', (di.segmenti||[]).map(f=>f.inizio+'-'+f.fine).join(' '), '06:30-12:30 12:30-18:00');
uguale('pausa di 30 minuti solo sulla prima fascia', di.segmenti.map(f=>f.pausa).join(','), '30,0');
dice('area da scegliere per ogni fascia, come sempre', di.segmenti.every(f=>f.area===null));
righe = righeDelGiorno([turno('t1','ag-barone')], AG, CA);
di = datiIniziali(righe[0]);
uguale('con un turno solo la riga resta come prima', JSON.stringify(di), JSON.stringify({inizio:'07:30',fine:'17:00',pausa:'30'}));
uguale('e il piano anche', pianoRiga(righe[0]), '07:30–17:00');
righe = righeDelGiorno([
  turno('t1','ag-tps',{ operatori:['Rossi Vasco'], start_time:'08:00:00', end_time:'12:00:00' }),
  turno('t2','ag-tps',{ operatori:['Rossi Vasco'], start_time:'13:00:00', end_time:'17:00:00' }),
], AG, CA);
uguale('nome ripetuto sullo stesso turno: una fascia sola', righeDelGiorno([turno('t2','ag-tps',{ operatori:['Rossi Vasco','Rossi Vasco'] })], AG, CA)[0].fasce.length, 1);
uguale('interinale su due turni: una riga con due fasce', righe.length+' '+righe[0].fasce.length, '1 2');

// ── PROVA 7 — telefono degli operatori (Paolo 07.12.2026) ─────────────
prova('7. Il telefono scritto in PLAN arriva sulla riga, non nel rapporto');
righe = righeDelGiorno([turno('t2','ag-tps',{ operatori:['Rossi Vasco','Finardi Eugenio'],
  operatori_tel:{ 'Rossi Vasco':' +41 79 123 45 67 ' } })], AG, CA);
uguale('Rossi ha il suo numero', righe.find(r=>r.nome==='TPS - Rossi Vasco').telefono, '+41 79 123 45 67');
uguale('Finardi senza numero: nessun numero', righe.find(r=>r.nome==='TPS - Finardi Eugenio').telefono, undefined);
dice('i valori di partenza del rapporto non contengono il numero',
  !JSON.stringify(datiIniziali(righe[0])).includes('123'));
righe = righeDelGiorno([turno('t2','ag-tps',{ operatori:['Rossi Vasco'], operatori_tel:'{"Rossi Vasco":"079 1"}' })], AG, CA);
uguale('numero arrivato come testo: si legge lo stesso', righe[0].telefono, '079 1');
righe = righeDelGiorno([turno('t2','ag-tps',{ operatori:['Rossi Vasco'] })], AG, CA);
uguale('turni senza la colonna: nessun numero, nessun errore', righe[0].telefono, undefined);
// Le voci salvate del rapporto si compongono campo per campo: il blocco
// che le costruisce non deve mai nominare il telefono.
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.jsx'), 'utf8');
const invio = src.slice(src.indexOf('const doInvia = async'), src.indexOf("hrs_report_revisions"));
dice('l\'invio del rapporto non legge il telefono', invio.length > 1000 && !/telefono/.test(invio));

console.log(`\n${ko ? '✗' : '✓'} ${ok} verifiche passate, ${ko} fallite\n`);
fs.rmSync(tmp, { recursive:true, force:true });
process.exit(ko ? 1 : 0);
