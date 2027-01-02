// ═══════════════════════════════════════════════════════════════════════
// Le due aziende (BELOEDIL e DELTAgroup) dal 01.01.2027, provate sul
// codice vero dell'app (src/app.jsx), senza browser e senza database.
//
//   node prove/prove-due-aziende.cjs
// ═══════════════════════════════════════════════════════════════════════
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');

// React resta fuori dal pacchetto (se no ne girano due copie e gli hook
// esplodono) e il pacchetto va dentro node_modules, dove 'react' si trova.
const cache = path.join(__dirname, '..', 'node_modules', '.cache', 'prove-due-aziende');
fs.mkdirSync(cache, { recursive:true });
const pacco = path.join(cache, 'app.cjs');
execFileSync(path.join(__dirname, '..', 'node_modules', '.bin', 'esbuild'),
  [path.join(__dirname, '..', 'src', 'app.jsx'),
   '--bundle', '--format=cjs', '--jsx=automatic', '--platform=node',
   '--external:react', '--external:react/jsx-runtime', '--external:react-dom',
   '--define:process.env.NODE_ENV="production"', '--outfile=' + pacco],
  { stdio: ['ignore', 'ignore', 'inherit'] });
const { dueAziende, aziendaDiArea, areeDiMondo, mondoDiArea, mondoDiServizio, lavorazioniSalvate, personeSalvate, mondiDaTurni, righeSezione, MONDI, aziendaDiServizio, servizioDiArea, delReparto, pdfHeader, cartaIntestata,
        AZIENDE, ScegliAzienda, ScegliReparto, VistaOggi, righeDelGiorno } = require(pacco);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let ok = 0, ko = 0;
const prova = t => console.log('\n── ' + t + ' ' + '─'.repeat(Math.max(0, 62 - t.length)));
const dice = (t, cond) => { if (cond) { ok++; console.log('  ✓ ' + t); } else { ko++; console.log('  ✗ ' + t); } };
const uguale = (t, visto, atteso) => dice(t + (visto === atteso ? '' : ` — visto ${JSON.stringify(visto)}, atteso ${JSON.stringify(atteso)}`), visto === atteso);

prova('1. La divisione parte il 01.01.2027, non prima');
uguale('31.12.2026: ancora una sola azienda', dueAziende('2026-12-31'), false);
uguale('01.01.2027: due aziende', dueAziende('2027-01-01'), true);
uguale('un giorno del 2027', dueAziende('2027-06-15'), true);
uguale('giorno mancante: non si divide niente', dueAziende(''), false);
uguale('giorno nullo: non si divide niente', dueAziende(null), false);

prova('2. Ogni area sa di che azienda e\'');
[['AS','BEL'],['PS','BEL'],['T2','BEL'],['T3','BEL'],
 ['AC','BEL'],['SF','BEL'],['SF_AC','BEL'],['LS_SF_17','BEL'],
 ['D_T2','DEL'],['D_T3','DEL'],['D_AS','DEL'],['D_PS','DEL'],
 ['CA','DEL'],['FB','DEL'],['LO','DEL'],['SF_CA','DEL'],['SF_SO','DEL'],['SF_TR','DEL']].forEach(([area, az]) =>
  uguale(`${area} → ${az}`, aziendaDiArea(area), az));
uguale('un lavoro speciale creato da JAS → BELOEDIL', aziendaDiArea('LS_1764252000000'), 'BEL');
uguale('"Assente" non e\' di nessuna azienda', aziendaDiArea('ASS'), null);
uguale('area sconosciuta: resta a DELTAgroup', aziendaDiArea('XX'), 'DEL');
uguale('area vuota: nessuna azienda', aziendaDiArea(''), null);

prova('3. Ogni area sta in un mondo solo');
const AREE = ['T2','T3','AS','PS','D_T2','D_T3','D_AS','D_PS','SF','SF_AC','SF_CA','SF_SO','SF_TR','CA','FB','LO','AC','ASS','LS_9','LS_SF_9'].map(id => ({ id, nome:id }));
const nel = (m, ass) => areeDiMondo(AREE, m, ass).map(a=>a.id);
uguale('BELOEDIL Stadio', nel('BEL_ST').join(','), 'T2,T3,AS,PS,AC,LS_9');
uguale('BELOEDIL Serfontana', nel('BEL_SF').join(','), 'SF,SF_AC,LS_SF_9');
uguale('DELTAgroup Stadio', nel('DEL_ST').join(','), 'D_T2,D_T3,D_AS,D_PS,CA,FB,LO');
uguale('DELTAgroup Serfontana', nel('DEL_SF').join(','), 'SF_CA,SF_SO,SF_TR');
uguale('nessuna area persa, nessuna doppia', MONDI.flatMap(m=>nel(m.id)).sort().join(), AREE.map(a=>a.id).filter(a=>a!=='ASS').sort().join());
dice('gli assenti si possono aggiungere a ogni rapporto', MONDI.every(m=>nel(m.id,true).includes('ASS')));
uguale('"Assente" non ha un mondo', mondoDiArea('ASS'), null);
uguale('elenco vuoto: nessun errore', areeDiMondo(null, 'BEL_ST').length, 0);

prova('3-bis. I rapporti salvati si rileggono interi');
const RIGHE = [
  { id:1, agent_id:'tps', agent_name:'TPS - Uno', area:'PS', inizio:'07:00', fine:'12:00', pausa:0 },
  { id:2, agent_id:'tps', agent_name:'TPS - Due', area:'PS', inizio:'07:00', fine:'17:00', pausa:30 },
  { id:3, agent_id:'a1', agent_name:'BARONI MARCO', area:'PS', inizio:'13:00', fine:'17:00', pausa:0 },
  { id:4, agent_id:'a1', agent_name:'BARONI MARCO', area:'PS', inizio:'07:00', fine:'12:00', pausa:0 },
  { id:5, agent_id:'a2', agent_name:'CORTI LUISA', area:'LS_176', lavorazione_nome:'Muretto', inizio:'07:00', fine:'12:00', pausa:0 },
  { id:6, agent_id:'a3', agent_name:'DEMIR ALI', area:'LS_SF_176', lavorazione_nome:'Scala', inizio:'07:00', fine:'12:00', pausa:0 },
];
const salv = personeSalvate(RIGHE);
uguale('due nomi TPS restano due persone', salv.agenti.filter(a=>/TPS/.test(a.nome)).length, 2);
uguale('due fasce nella stessa area = due righe', righeSezione(salv.agenti.filter(a=>a.nome==='BARONI MARCO'), salv.dati, 'PS').map(r=>r.inizio).join(), '07:00,13:00');
uguale('i lavori speciali si ritrovano col loro nome', lavorazioniSalvate(RIGHE).map(l=>`LS_${l.id}=${l.nome}`).join(), 'LS_176=Muretto,LS_SF_176=Scala');
const dove = mondiDaTurni([{date:'2027-01-11',agent_id:'a1',service_id:'s'},{date:'2027-01-11',agent_id:'tps',service_id:'s',operatori:['Uno']},{date:'2027-01-11',agent_id:'tps',service_id:'f',operatori:['Due']}],
  [{id:'s',name:'HRS - Stadio - Lavori Accessori'},{id:'f',name:'HRS - Serfontana - Lavori Accessori'}]);
uguale('un assente sta nel mondo in cui era pianificato', dove('2027-01-11',{agent_id:'a1',agent_name:'BARONI MARCO'}).join(), 'BEL_ST');
uguale('e un interinale nel suo, non in quello del collega', dove('2027-01-11',{agent_id:'tps',agent_name:'TPS - Due'}).join(), 'BEL_SF');

prova('4. La scelta del rapporto mostra tutt\'e due le aziende');
const html = renderToStaticMarkup(React.createElement(ScegliAzienda, { onScegli(){}, onChiudi(){} }));
dice('c\'e\' BELOEDIL', html.includes('BELOEDIL'));
dice('c\'e\' DELTAgroup', html.includes('DELTAgroup'));
uguale('quattro bottoni, uno per mondo', (html.match(/<button/g)||[]).length, 5); // 4 mondi + la ×
uguale('le aziende sono due', AZIENDE.length, 2);

prova('5. Prima del 2027 l\'app resta identica');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.jsx'), 'utf8');
dice('l\'elenco della giornata si divide solo da quella data',
  /if \(!dueAziende\(dataOggi\)\) return \(/.test(src));
dice('il rapporto di sezione prende l\'azienda solo da quella data',
  /const mId = dueAziende\(dataIso\) \?/.test(src));
dice('senza azienda l\'intestazione del PDF resta DELTAgroup',
  /doc\.text\(az \? az\.ragione : 'DELTAgroup Security & Services AG'/.test(src));

prova('6. Il reparto lo decide il servizio di PLAN');
uguale('Stadio - Lavori Accessori → BELOEDIL', aziendaDiServizio('HRS - Stadio - Lavori Accessori'), 'BEL');
uguale('Serfontana - Lavori Accessori → BELOEDIL', aziendaDiServizio('HRS - Serfontana - Lavori Accessori'), 'BEL');
uguale('Stadio senza Lavori Accessori → DELTAgroup', aziendaDiServizio('HRS - Stadio - Sicurezza'), 'DEL');
uguale('Serfontana - Controllo Accessi → DELTAgroup', aziendaDiServizio('HRS - Serfontana - Controllo Accessi'), 'DEL');
uguale('Gestione Logistica → DELTAgroup', aziendaDiServizio('HRS - Gestione Logistica'), 'DEL');
uguale('Glassfloor → BELOEDIL', aziendaDiServizio('HRS - Stadio - Lavori Accessori - Glassfloor'), 'BEL');
uguale('HRS - Controllo Accessi 1 → DELTAgroup', aziendaDiServizio('HRS - Controllo Accessi 1'), 'DEL');
uguale('HRS - Stadio C.A. → DELTAgroup', aziendaDiServizio('HRS - Stadio C.A.'), 'DEL');
uguale('un servizio che non c\'entra: nessun reparto', aziendaDiServizio('DELTApatrol'), null);
uguale('servizio senza nome: nessun reparto', aziendaDiServizio(''), null);

uguale('mondo: Stadio Lavori Accessori', mondoDiServizio('HRS - Stadio - Lavori Accessori'), 'BEL_ST');
uguale('mondo: Serfontana Lavori Accessori', mondoDiServizio('HRS - Serfontana - Lavori Accessori'), 'BEL_SF');
uguale('mondo: Serfontana Traffico', mondoDiServizio('HRS - Serfontana - Traffico'), 'DEL_SF');
uguale('mondo: Controllo Accessi 1', mondoDiServizio('HRS - Controllo Accessi 1'), 'DEL_ST');
const SERVIZI = new Map([['s-stadio','BEL_ST'], ['s-ca','DEL_ST']]);
const AG2 = { 'ag-1':{ id:'ag-1', name:'BARONI MARCO' }, 'ag-2':{ id:'ag-2', name:'CORTI LUISA' } };
const turno2 = (sid, aid, ini='08:00:00', fin='16:00:00') => ({ id:`t-${sid}-${aid}-${ini}`, service_id:sid, agent_id:aid, start_time:ini, end_time:fin, status:'confermato' });
let r2 = righeDelGiorno([turno2('s-stadio','ag-1'), turno2('s-ca','ag-2')], AG2, new Set(['s-ca']), SERVIZI);
uguale('chi e\' sullo stadio e\' di BELOEDIL', (r2.find(r=>r.nome==='BARONI MARCO').reparti||[]).join(), 'BEL_ST');
uguale('chi e\' sul controllo accessi e\' di DELTAgroup', (r2.find(r=>r.nome==='CORTI LUISA').reparti||[]).join(), 'DEL_ST');
r2 = righeDelGiorno([turno2('s-stadio','ag-1'), turno2('s-ca','ag-1','18:00:00','23:00:00')], AG2, new Set(['s-ca']), SERVIZI);
uguale('chi e\' su tutt\'e due i servizi sta in tutt\'e due i reparti', [...(r2[0].reparti||[])].sort().join(), 'BEL_ST,DEL_ST');
uguale('e resta una riga sola, con le due fasce', r2.length + '/' + r2[0].fasce.length, '1/2');
r2 = righeDelGiorno([turno2('s-altro','ag-1')], AG2, new Set(), SERVIZI);
uguale('servizio senza reparto: riga senza reparto, si vede in tutt\'e due', (r2[0].reparti||[]).length, 0);

prova('7. Ognuno vede solo il lavoro del suo reparto');
const dati = {
  a1: { segmenti:[{ area:'AS', inizio:'08:00', fine:'12:00', pausa:0 }] },
  a2: { segmenti:[{ area:'LO', inizio:'09:00', fine:'17:00', pausa:30 }] },
  a3: { segmenti:[{ area:'CA', inizio:'18:00', fine:'23:00', pausa:0 }] },
  a4: { segmenti:[] },
};
const agenti = [
  { id:'a1', nome:'BARONI MARCO', reparti:['BEL_ST'] },
  { id:'a2', nome:'CORTI LUISA',  reparti:['DEL_ST'] },
  { id:'a3', nome:'DEMIR ALI',    reparti:['DEL_ST'] },
  { id:'a4', nome:'ESPOSITO GINO', reparti:['BEL_ST'] },
];
const disegna = (data, ambiente) => renderToStaticMarkup(React.createElement(VistaOggi, {
  agenti, setAgenti(){}, datiAgenti:dati, setDatiAgenti(){}, osservazioni:{}, setOsservazioni(){},
  lavorazioni:[], setLavorazioni(){}, tuttiAgenti:[], inviato:false, setInviato(){},
  reportOggi:null, setReportOggi(){}, dataOggi:data, ambiente,
}));

const vistaBel = disegna('2027-01-10', 'BEL_ST');
const vistaDel = disegna('2027-01-10', 'DEL_ST');
dice('in BELOEDIL c\'e\' la sua gente', vistaBel.includes('BARONI MARCO') && vistaBel.includes('ESPOSITO GINO'));
dice('in BELOEDIL non c\'e\' la gente di DELTAgroup',
  !vistaBel.includes('CORTI LUISA') && !vistaBel.includes('DEMIR ALI'));
dice('in DELTAgroup c\'e\' la sua gente', vistaDel.includes('CORTI LUISA') && vistaDel.includes('DEMIR ALI'));
dice('in DELTAgroup non c\'e\' la gente di BELOEDIL',
  !vistaDel.includes('BARONI MARCO') && !vistaDel.includes('ESPOSITO GINO'));
dice('chi non e\' ancora assegnato si vede nel suo reparto',
  vistaBel.includes('Da assegnare') && !vistaDel.includes('Da assegnare'));
dice('in BELOEDIL ci sono le sue aree', vistaBel.includes('Arena Sportiva') && vistaBel.includes('Tappa 2'));
dice('in BELOEDIL non c\'e\' il Controllo accessi', !vistaBel.includes('Controllo accessi'));
dice('in DELTAgroup c\'e\' il Controllo accessi, con la sua gente', vistaDel.includes('Controllo accessi'));
dice('la Logistica si vede in DELTAgroup', vistaDel.includes('Logistica'));
dice('il conto degli assegnati e\' quello del reparto', /<b[^>]*>1<\/b>\/2 assegnati/.test(vistaBel));

// Le ore vanno alla societa' del cantiere (Paolo 31.12.2026): chi e' di
// DELTAgroup ma quel giorno ha lavorato all'Arena si vede in BELOEDIL.
const una = (reparti, segmenti, ambiente) => renderToStaticMarkup(React.createElement(VistaOggi, {
  agenti:[{ id:'a1', nome:'CORTI LUISA', reparti }], setAgenti(){}, datiAgenti:{ a1:{ segmenti } }, setDatiAgenti(){},
  osservazioni:{}, setOsservazioni(){}, lavorazioni:[], setLavorazioni(){}, tuttiAgenti:[],
  inviato:false, setInviato(){}, reportOggi:null, setReportOggi(){}, dataOggi:'2027-01-10', ambiente,
}));
const AS4 = { area:'AS', inizio:'13:00', fine:'16:00', pausa:0 }, LO9 = { area:'LO', inizio:'07:00', fine:'17:00', pausa:0 };
dice('di DELTAgroup, lavora all\'Arena: si vede in BELOEDIL', una(['DEL_ST'],[AS4],'BEL_ST').includes('CORTI LUISA'));
dice('e non resta in DELTAgroup con ore non sue', !una(['DEL_ST'],[AS4],'DEL_ST').includes('CORTI LUISA'));
dice('logistica e Arena insieme: in BELOEDIL c\'e\', con le sole ore dell\'Arena',
  una(['DEL_ST'],[LO9,AS4],'BEL_ST').includes('13:00–16:00') && !una(['DEL_ST'],[LO9,AS4],'BEL_ST').includes('07:00–17:00'));
dice('e in DELTAgroup con la sola logistica',
  una(['DEL_ST'],[LO9,AS4],'DEL_ST').includes('07:00–17:00') && !una(['DEL_ST'],[LO9,AS4],'DEL_ST').includes('13:00–16:00'));
dice('pianificato su tutt\'e due ma fatta solo la logistica: in BELOEDIL e\' ancora da assegnare',
  una(['DEL_ST','BEL_ST'],[LO9],'BEL_ST').includes('Da assegnare') && !una(['DEL_ST','BEL_ST'],[LO9],'DEL_ST').includes('Da assegnare'));
dice('assente: si vede nel suo reparto', una(['BEL_ST'],[{ area:'ASS' }],'BEL_ST').includes('CORTI LUISA') && !una(['BEL_ST'],[{ area:'ASS' }],'DEL_ST').includes('CORTI LUISA'));
const serf = disegna('2027-01-10', 'BEL_SF'), serfDel = disegna('2027-01-10', 'DEL_SF');
dice('Serfontana BELOEDIL: le sue aree, i lavori speciali e Altro Cliente', /presso Serfontana/.test(serf) && serf.includes('Lavori Speciali') && serf.includes('Altro Cliente') && !serf.includes('Arena Sportiva'));
dice('e nessuno di quelli dello Stadio', !/BARONI|CORTI|DEMIR|ESPOSITO/.test(serf));
dice('Serfontana DELTAgroup: traffico e sorveglianza, niente Altro Cliente', serfDel.includes('Traffico') && serfDel.includes('Sorveglianza') && !serfDel.includes('Altro Cliente') && !serfDel.includes('Lavori Speciali'));
dice('Altro Cliente nello Stadio sta in BELOEDIL e non in DELTAgroup', vistaBel.includes('Altro Cliente') && !vistaDel.includes('Altro Cliente'));
dice('Fenceboxes in DELTAgroup', vistaDel.includes('Fenceboxes') && !vistaBel.includes('Fenceboxes'));
dice('pianificato solo a Serfontana: non si vede nello Stadio', una(['BEL_SF'],[],'BEL_SF').includes('CORTI LUISA') && !una(['BEL_SF'],[],'BEL_ST').includes('CORTI LUISA'));

const nel2026 = disegna('2026-12-20', 'BEL_ST');
dice('nel 2026 si vedono tutti, come sempre',
  nel2026.includes('BARONI MARCO') && nel2026.includes('CORTI LUISA') && nel2026.includes('DEMIR ALI'));
dice('nel 2026 ci sono tutte le aree insieme',
  nel2026.includes('Arena Sportiva') && nel2026.includes('Logistica') && nel2026.includes('Controllo accessi'));
dice('nel 2026 Altro Cliente c\'e\' una volta sola', (nel2026.match(/presso Altro Cliente/g)||[]).length === 1 && !nel2026.includes('Traffico'));
dice('nel 2026 Serfontana non c\'e\' ancora', !nel2026.includes('Serfontana'));

prova('7-bis. Su quale servizio di PLAN va il turno');
const SVC = ['HRS - Stadio - Lavori Accessori - Glassfloor','HRS - Stadio - Lavori Accessori','HRS - Serfontana - Lavori Accessori','HRS - Controllo Accessi 2','HRS - Controllo Accessi 1','HRS - Gestione Logistica'].map(name=>({ id:name, name }));
const va = (a,d='2027-01-11') => (servizioDiArea(a,d,SVC)||{}).name;
uguale('Palazzetto → Stadio, non Glassfloor', va('PS'), 'HRS - Stadio - Lavori Accessori');
uguale('Serfontana → Serfontana', va('SF'), 'HRS - Serfontana - Lavori Accessori');
uguale('Controllo accessi → Controllo Accessi 1', va('CA'), 'HRS - Controllo Accessi 1');
uguale('Logistica → Gestione Logistica', va('LO'), 'HRS - Gestione Logistica');
uguale('Logistica nel 2026 → Stadio, come prima', va('LO','2026-12-20'), 'HRS - Stadio - Lavori Accessori');
uguale('Altro cliente → Stadio Lavori Accessori', va('AC'), 'HRS - Stadio - Lavori Accessori');
uguale('Altro cliente a Serfontana → Serfontana Lavori Accessori', va('SF_AC'), 'HRS - Serfontana - Lavori Accessori');
uguale('lavoro speciale a Serfontana → Serfontana Lavori Accessori', va('LS_SF_9'), 'HRS - Serfontana - Lavori Accessori');
uguale('traffico a Serfontana senza il servizio in PLAN: nessuno', va('SF_TR'), undefined);
uguale('col servizio: sceglie il Traffico, non la Sorveglianza', (servizioDiArea('SF_TR','2027-01-11',[...SVC,{id:'x',name:'HRS - Serfontana - Sorveglianza'},{id:'y',name:'HRS - Serfontana - Traffico'}])||{}).name, 'HRS - Serfontana - Traffico');
uguale('servizio che non esiste: nessuno, non uno a caso', servizioDiArea('SF','2027-01-11',SVC.slice(0,2)), null);

prova('8. Pendenze e novita\' sono del reparto');
const PEND = [
  { id:1, title:'Chiave smarrita', azienda:'BEL' },
  { id:2, title:'Badge rotto',     azienda:'DEL' },
  { id:3, title:'Vecchia pendenza' },
];
uguale('BELOEDIL vede la sua e la vecchia',
  delReparto(PEND,'BEL').map(p=>p.id).join(), '1,3');
uguale('DELTAgroup vede la sua e la vecchia',
  delReparto(PEND,'DEL').map(p=>p.id).join(), '2,3');
uguale('senza reparto si vedono tutte', delReparto(PEND,null).length, 3);
uguale('elenco vuoto: nessun errore', delReparto(null,'BEL').length, 0);
const NOV = [
  { id:'n1', title:'Nuovo rapporto BELOEDIL', azienda:'BEL' },
  { id:'n2', title:'Controllo accessi piu\' veloce', azienda:'DEL' },
  { id:'n3', title:'Novita\' che riguarda tutta l\'app' },
];
uguale('le novita\' di BELOEDIL e quelle di tutti',
  delReparto(NOV,'BEL').map(n=>n.id).join(), 'n1,n3');
uguale('le novita\' di DELTAgroup e quelle di tutti',
  delReparto(NOV,'DEL').map(n=>n.id).join(), 'n2,n3');
dice('la novita\' dell\'altro reparto non si vede mai',
  !delReparto(NOV,'BEL').some(n=>n.id==='n2'));
dice('"letto tutto" vale solo per le novita\' che si stanno vedendo',
  /delReparto\(changelog, dueAziende\(dataTarget\) \? mondo\(ambiente\)\?\.az : null\)\.forEach/.test(src));
dice('il pallino conta solo le novita\' del reparto',
  /const nonLette = novita\.filter/.test(src));
dice('l\'app legge le novita\' con tutte le colonne, cosi\' il reparto arriva\n     da solo quando il database ce l\'ha e prima dell\'SQL non si rompe niente',
  /hrs_changelog'\)[\s\S]{0,400}\.select\('\*'\)/.test(src));

prova('9. I due bottoni, la schermata iniziale e i colori');
dice('i bottoni ci sono solo dal 2027',
  /ruolo==='jas' && dueAziende\(dataTarget\) && \(\(\) =>/.test(src));
dice('dopo il PIN si sceglie il reparto',
  /if \(ruolo === 'jas' && dueAziende\(dataTarget\) && !ambiente\)/.test(src));
dice('l\'intestazione prende il colore del reparto',
  /background:dueAziende\(dataTarget\)\?aziendaDiMondo\(ambiente\)\.tema:ORANGE/.test(src));
uguale('BELOEDIL azzurro', AZIENDE[0].tema, '#0284c7');
uguale('DELTAgroup rosso', AZIENDE[1].tema, '#c41230');
const scelta = renderToStaticMarkup(React.createElement(ScegliReparto, { onScegli(){} }));
dice('la schermata iniziale propone tutt\'e due i reparti',
  scelta.includes('BELOEDIL') && scelta.includes('DELTAgroup'));
dice('coi loro colori', scelta.includes('#0284c7') && scelta.includes('#c41230'));
dice('anche la versione di prova segue la data: dicembre col metodo di prima',
  /export const dueAziende = \(dataIso\) => String/.test(src));
uguale('la scelta iniziale ha i quattro mondi', (scelta.match(/<button/g)||[]).length, 4);

prova('10. La carta intestata di Beloedil sui rapporti');
// Un finto foglio: segna quello che l'app gli chiede di disegnare.
const foglio = () => { const f = { img:[], testi:[], righe:[] };
  Object.assign(f, {
    setFont(){}, setFontSize(){}, setTextColor(){}, setDrawColor(){}, setLineWidth(){},
    addImage(d,t,x,y,w,h){ f.img.push({ d, t, x, y, w, h }); },
    text(t,x,y){ f.testi.push({ t, x, y }); },
    line(x1,y1,x2,y2){ f.righe.push({ x1, y1, x2, y2 }); },
  }); return f; };
const BEL = AZIENDE[0], DEL = AZIENDE[1];

(async () => {
  const carta = await cartaIntestata(BEL);
  dice('BELOEDIL ha la sua carta intestata', !!carta);
  dice('ed e\' una figura, non un disegno rifatto a mano',
    !!carta && /^data:image\/jpeg;base64,/.test(carta.CARTA_BELOEDIL));
  const cartaD = await cartaIntestata(DEL);
  dice('DELTAgroup ha la sua, non quella di Beloedil', !!cartaD?.CARTA_DELTA && !cartaD.CARTA_BELOEDIL);
  uguale('prima del 2027 non c\'e\' nessuna carta', await cartaIntestata(null), null);

  const fb = foglio();
  const yBel = pdfHeader(fb, 'Rapporto di Servizio', 'Arena Sportiva', BEL, carta);
  uguale('la carta e\' la prima cosa stampata', fb.img.length, 1);
  uguale('larga quanto il testo sotto (14 → 196 mm)', fb.img[0].x + fb.img[0].w, 196);
  dice('alta come l\'originale, non schiacciata',
    Math.abs(fb.img[0].h - fb.img[0].w * carta.CARTA_BELOEDIL_RAPPORTO) < 0.01);
  dice('il contenuto comincia sotto la carta', yBel > fb.img[0].y + fb.img[0].h);
  dice('col titolo in mezzo', fb.testi.some(t => t.t === 'Rapporto di Servizio' &&
    t.y > fb.img[0].y + fb.img[0].h && t.y < yBel));
  dice('la riga di separazione disegnata a mano non serve piu\'', fb.righe.length === 0);

  const fd = foglio();
  const yDel = pdfHeader(fd, 'Rapporto di Servizio', 'Controllo Accessi', DEL, cartaD);
  uguale('DELTAgroup: l\'aquila in alto', fd.img.length, 1);
  dice('non schiacciata', Math.abs(fd.img[0].h - fd.img[0].w * cartaD.CARTA_DELTA_RAPPORTO) < 0.01);
  dice('e il contenuto comincia sotto', yDel > fd.img[0].y + fd.img[0].h);
  const fs2 = foglio(); pdfHeader(fs2, 'Rapporto di Servizio', 'x', DEL, null);
  dice('se la carta non si scarica resta la ragione sociale scritta', fs2.testi.some(t => t.t === 'DELTAgroup Security & Services AG'));

  const fv = foglio();
  uguale('i rapporti di prima del 2027 non cambiano di una virgola',
    pdfHeader(fv, 'Rapporto di Servizio', 'Arena Sportiva'), 44);
  dice('nessuna carta sui rapporti vecchi', fv.img.length === 0);

  prova('La ditta la decide il turno: la zona non fa cambiare ditta');
{
  const { zonaDellaDitta, zoneDellaDitta } = require(pacco);
  for (const z of ['T2','T3','AS','PS']) { uguale(`DELTA in ${z}`, zonaDellaDitta(z, ['DEL_ST']), 'D_'+z); uguale(`BELOEDIL in D_${z}`, zonaDellaDitta('D_'+z, ['BEL_ST']), z); }
  uguale('pianificato per tutt\'e due: resta com\'e\'', zonaDellaDitta('T2', ['DEL_ST','BEL_ST']), 'T2');
  uguale('senza turno: resta com\'e\'', zonaDellaDitta('T2', []), 'T2');
  const ag = [{ id:'c', reparti:['DEL_ST'] }, { id:'b', reparti:['BEL_ST'] }], d = { c:{ area:null, segmenti:[{ area:'T2' },{ area:'CA' }] }, b:{ area:'T2' } };
  const n = zoneDellaDitta(ag, d);
  uguale('due fasce', n.c.segmenti.map(x => x.area).join(), 'D_T2,CA'); uguale('gli altri non si toccano', n.b, d.b);
  uguale('gia\' a posto: nessun cambiamento', zoneDellaDitta(ag, n), n);
}

prova('Fatture: ogni ditta le sue, e archivio per mese');
{
  const { dittaFattura, fattureDi, destinazioniDi, archivioFatture } = require(pacco);
  const f = [{ id:1, mese:'2026-11' }, { id:2, mese:'2026-12', data:'2027-01-05' }, { id:3, mese:'2027-01', azienda:'BEL' }, { id:4, mese:'2027-01', azienda:'DEL' }, { id:5, mese:'2027-01' }];
  uguale('BELOEDIL', fattureDi(f, 'BEL').map(x => x.id).join(), '3,5');
  uguale('DELTAgroup', fattureDi(f, 'DEL').map(x => x.id).join(), '1,2,4,5');
  uguale('dicembre caricata a gennaio: DELTA', dittaFattura(f[1]), 'DEL');
  const d = ['PS','BELOEDIL','DELTAGROUP'].map(codice => ({ codice, attiva:true }));
  uguale('destinazioni in DELTA', destinazioniDi(d, 'DEL').map(x => x.codice).join(), 'PS,BELOEDIL');
  uguale('destinazioni in BELOEDIL', destinazioniDi(d, 'BEL').map(x => x.codice).join(), 'PS,DELTAGROUP');
  const { rigaAutomatica } = require(pacco), b = { tipo:'benne' };
  uguale('benne: cassone mensile e adeguamento li fa PLAN', ['Noleggio cassone','Adeguamento costi di trasporto 6%'].every(x => rigaAutomatica({ descrizione:x }, b)), true);
  uguale('il resto lo smista JAS', ['Noleggio cassone con vostro materiale','Viaggio cassone we-la-ki mc 20','Noleggio pantografo'].some(x => rigaAutomatica({ descrizione:x }, b)), false);
  uguale('nei materiali nessuna riga automatica', rigaAutomatica({ descrizione:'Noleggio cassone' }, { tipo:'materiali' }), false);
  uguale('archivio', archivioFatture(f).map(m => `${m.nome} ${m.items.length}`).join(), 'Gennaio 2027 3,Dicembre 2026 1,Novembre 2026 1');
}

prova('Settimana: ogni mondo vede solo i suoi, anche nei giorni a venire');
{
  const { VistaSettimana, AdminSettimanaView, turniDelMondo } = require(pacco);
  const fra = n => { const d = new Date(); d.setDate(d.getDate()+n); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const g = fra(2), chi = { BEL_ST:'UNO STADIO', BEL_SF:'DUE SERFO', DEL_ST:'TRE ACCESSI', DEL_SF:'QUATTRO TRAFFICO' };
  const ids = Object.keys(chi), ms = new Map(ids.map(m => ['s'+m, m]));
  const turni = ids.map(m => ({ agent_id:'a'+m, service_id:'s'+m, date:g }));
  const base = { mondoServizi:ms, shiftsSettimana:turni, agentiDB:ids.map(m => ({ id:'a'+m, name:chi[m] })), reports:[], ignoredDates:new Set() };
  for (const m of ids) {
    const h = renderToStaticMarkup(React.createElement(VistaSettimana, { ...base, ambiente:m }));
    uguale(`${m}: solo i suoi`, ids.filter(x => h.includes(chi[x])).join(), m);
  }
  const h = renderToStaticMarkup(React.createElement(AdminSettimanaView, base));
  dice('ufficio: tutti, una volta sola, mondo per mondo', ids.every(m => h.split(chi[m]).length === 2) && /BELOEDIL Serfontana \(1\)/.test(h) && /DELTAgroup Stadio \(1\)/.test(h));
  uguale('dicembre: tutti insieme come prima', turniDelMondo(turni.map(t => ({ ...t, date:'2026-12-30' })), '2026-12-30', 'BEL_ST', ms).length, 4);
}

console.log(`\n${ko ? '✗' : '✓'} ${ok} verifiche passate, ${ko} fallite\n`);
  process.exit(ko ? 1 : 0);
})();
