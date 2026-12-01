// Le prove delle fatture benne: lettura della fattura Puricelli vera,
// listino fisso, smistamento per bolla e resoconto che deve venire
// identico a quello che Paolo ha spedito a HRS per ottobre.
(async function () {
  const B = window.Banco;
  window.confirm = () => true;
  const righeTabella = () => [...document.querySelectorAll('table tbody tr')];
  const cella = (tr, i) => (tr.children[i] ? tr.children[i].textContent.trim() : '');
  const numero = s => (s || '').replace(/[−–—]/g, '-').replace(/[^\d.-]/g, '');

  // Le dodici bolle che a ottobre sono andate al PS. Le altre due
  // (deposito e pantografo) sono rimaste a carico nostro.
  const PS = ['257054','255443','257130','258543','257157','257583','257016','257094','257887','248756','257460','248729'];

  try {
    await B.reset();
    await B.finche(() => window.__monta, 'applicazione caricata', 20000);
    window.__monta();
    await B.finche(() => B.testo().includes('Rifatturazioni'), 'schermata rifatturazioni');
    const selMese = document.querySelector('select');
    if (selMese) B.scegliSelect(selMese, '');
    await B.aspetta(300);

    // ── PROVA B1 — la fattura Puricelli entra dentro e quadra ──────────
    B.prova('B1. Lettura della fattura benne Puricelli');
    await B.caricaPdf('/f2.pdf');
    await B.finche(() => B.testo().includes('Fatture lette'), 'anteprima della lettura', 30000);
    B.ok('riconosce il fornitore', B.testo().includes('Puricelli'), B.testo().slice(0, 240));
    B.ok('riconosce 49 righe', B.testo().includes('49 righe'), B.testo().slice(0, 240));
    B.ok('dice che quadra', B.testo().includes('quadra'));
    await B.cliccaEsatto('Carica');
    await B.finche(() => !B.testo().includes('Fatture lette'), 'chiusura anteprima', 15000);
    const d1 = await B.dump();
    const fatt = d1.hrs_fatture.find(f => String(f.numero).startsWith('128312'));
    B.ok('la fattura e\' salvata', !!fatt);
    B.uguale('riconosciuta come fattura benne', fatt && fatt.tipo, 'benne');
    B.uguale('netto di fattura', fatt && fatt.netto, 12444.8);
    B.uguale('mese di competenza = mese delle forniture', fatt && fatt.mese, '2026-10');
    const rb = d1.hrs_fattura_righe.filter(r => r.fattura_id === (fatt && fatt.id));
    B.uguale('righe salvate', rb.length, 49);
    B.uguale('somma delle righe = netto', Math.round(rb.reduce((t, r) => t + Number(r.importo), 0) * 100) / 100, 12444.8);
    B.uguale('il contenitore e\' quello della bolla', (rb.find(r => r.bolla === '257130' && /Smaltimento scarti/.test(r.descrizione)) || {}).contenitore, 'mc 20');
    B.uguale('il noleggio e\' escluso d\'ufficio', (rb.find(r => /Noleggio cassone/.test(r.descrizione)) || {}).voce, 'escluso');

    // ── PROVA B2 — le voci senza prezzo si segnalano ───────────────────
    B.prova('B2. Le voci fuori listino vengono segnalate');
    await B.cliccaTesto('128312');
    await B.finche(() => B.testo().includes('Righe smistate'), 'scheda della fattura');
    B.ok('avvisa sulle voci senza prezzo', B.testo().includes('prezzo da definire'), B.testo().slice(0, 300));
    const senza = righeTabella().filter(tr => cella(tr, 7).includes('prezzo da definire'));
    B.uguale('sono esattamente due', senza.length, 2);
    B.ok('sono attesa svuoto e pantografo',
      senza.map(tr => cella(tr, 2)).join(' | ').includes('Attesa per svuoto') &&
      senza.map(tr => cella(tr, 2)).join(' | ').includes('pantografo'),
      senza.map(tr => cella(tr, 2)).join(' | '));

    // ── PROVA B3 — il prezzo viene dal listino, non dal costo ──────────
    B.prova('B3. Il prezzo e\' quello fisso di listino');
    const rigaVia = righeTabella().find(tr => cella(tr, 2).startsWith('Viaggio cassone we-la-ki'));
    B.uguale('costo Puricelli', numero(cella(rigaVia, 5)), '80.00');
    B.uguale('prezzo HRS fisso', numero(cella(rigaVia, 9)), '137.41');
    const rigaBenna = righeTabella().find(tr => cella(tr, 2).startsWith('Viaggio benna mc 8'));
    B.uguale('la benna ha la sua tariffa', numero(cella(rigaBenna, 9)), '120.00');
    const smaltMc20 = righeTabella().find(tr => cella(tr, 1).includes('257130') && cella(tr, 2).startsWith('Smaltimento scarti'));
    B.uguale('smaltimento su bolla cassone', numero(cella(smaltMc20, 9)), '32.63');
    const smaltMc8 = righeTabella().find(tr => cella(tr, 1).includes('255443') && cella(tr, 2).startsWith('Smaltimento scarti'));
    B.uguale('smaltimento su bolla benna', numero(cella(smaltMc8, 9)), '28.50');

    // ── PROVA B4 — smistamento per bolla e resoconto di ottobre ────────
    B.prova('B4. Il resoconto PS di ottobre, cifra per cifra');
    // Ogni assegnazione ridisegna la tabella: le righe vanno ricercate
    // ogni volta, altrimenti si lavora su elementi non piu' attaccati.
    const daFare = () => righeTabella().filter(tr => {
      const bolla = cella(tr, 1).replace(/\D/g, '').slice(0, 6);
      const sel = tr.querySelector('select');
      return PS.includes(bolla) && sel && sel.value !== 'PS';
    });
    let giri = 0;
    while (daFare().length && giri++ < 80) {
      B.scegliSelect(daFare()[0].querySelector('select'), 'PS');
      await B.aspetta(70);
    }
    B.uguale('tutte le righe delle bolle PS sono assegnate', daFare().length, 0);
    await B.finche(() => B.testo().includes('Riepilogo per cantiere'), 'riepilogo per cantiere', 20000);
    await B.aspetta(600);
    const rPS = righeTabella().find(tr => cella(tr, 0).includes('PS') && cella(tr, 1).length < 4);
    B.ok('la riga del PS c\'e\'', !!rPS, righeTabella().map(tr => cella(tr, 0)).slice(-6).join(' / '));
    B.uguale('imponibile', numero(cella(rPS, 2)), '19048.80');
    B.uguale('CCG 1.50%', numero(cella(rPS, 3)), '-285.73');
    B.uguale('totale netto', numero(cella(rPS, 4)), '18763.07');
    B.uguale('IVA 8.1%', numero(cella(rPS, 5)), '1519.81');
    B.uguale('totale per HRS', numero(cella(rPS, 6)), '20282.88');
    B.uguale('costo Puricelli', numero(cella(rPS, 7)), '11233.20');
    B.uguale('margine', numero(cella(rPS, 8)), '7529.87');

    // ── PROVA B5 — il listino si cambia da qui ─────────────────────────
    B.prova('B5. Il listino e\' modificabile');
    await B.cliccaEsatto('Listino benne');
    await B.finche(() => B.testo().includes('Prezzi fissi verso HRS'), 'finestra del listino');
    B.ok('elenca le nove voci', (B.testo().match(/Viaggio|Consegna|Smaltimento|Adeguamento/g) || []).length >= 9);
    B.ok('spiega che non si ricalcolano dal costo', B.testo().includes('Non si ricalcolano dal costo Puricelli'));

    // ── PROVA B6 — la scheda Conti ────────────────────────────────────
    B.prova('B6. I conti del mese');
    await B.cliccaEsatto('Conti');
    await B.finche(() => B.testo().includes('Guadagno netto'), 'scheda conti', 15000);
    B.ok('mostra i cinque numeri', ['Speso', 'Rifatturato', 'Margine', 'A carico DELTA', 'Guadagno netto'].every(t => B.testo().includes(t)), B.testo().slice(0, 300));
    B.ok('elenca Puricelli', B.testo().includes('Puricelli'));
    B.ok('sotto ottobre, non sotto novembre', B.testo().includes('Ottobre 2026'), B.testo().slice(0, 600));
    B.ok('il rifatturato del PS e\' quello giusto', B.testo().includes('18\u2019763.07') || B.testo().includes("18'763.07"), B.testo().slice(0, 600));
    B.ok('avvisa che ci sono righe non smistate', B.testo().includes('non ancora smistate'), B.testo().slice(0, 600));

    B.fine(null);
  } catch (e) {
    B.ok('la prova e\' arrivata in fondo', false, e && e.message || e);
    B.fine(e);
  }
})();
