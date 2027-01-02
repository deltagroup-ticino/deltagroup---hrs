# Banco di prova — Rifatturazioni

Prova il giro completo delle rifatturazioni **senza toccare il database
vero**: un finto Supabase in memoria con gli stessi permessi di quello di
produzione, le due app vere montate sopra, e uno script che clicca al
posto di Paolo (PLAN) e al posto di JAS (app HRS).

## Cosa prova

Lato ufficio — `prove-plan.js`

1. caricamento della fattura Edilgroup vera: 19 righe, testata, quadratura
2. proposte automatiche: da chi ha ritirato e dalla memoria degli articoli
3. smistamento totale e conti del resoconto (ricarico, CCG, IVA, margine)
4. stessa fattura caricata due volte
5. quadratura che non torna
6. riga aggiunta a mano
7. fattura trascinata dentro: evidenziazione, file non PDF
   rifiutato, lettura identica a quella del bottone

Lato JAS — `prove-hrs.js`

7. la fattura caricata in ufficio arriva nell'app, raggruppata per ritiro
8. "Tutti a…" su un gruppo intero
9. conferma di una proposta automatica
10. una riga assegnata si sposta su un altro cantiere: dall'app non
    si puo' lasciare niente in sospeso
11. quello che dall'app di JAS **non** si puo' fare (importi, caricamenti,
    cancellazioni): deve essere rifiutato
12. fattura completata: passa fra le "Fatte"

Benne Puricelli — `prove-benne.js` (serve `prove/f2.pdf`, la fattura
Puricelli di ottobre)

B1. lettura della fattura vera: 49 righe, quadratura, contenitore per bolla
B2. le voci fuori listino vengono segnalate, non inventate
B3. il prezzo e' quello fisso di listino, non il costo Puricelli
B4. smistate le 12 bolle del PS, il resoconto di ottobre viene identico a
    quello spedito a HRS: 19'048.80 / 285.73 / 18'763.07 / 1'519.81 /
    20'282.88
B5. il listino si modifica da PLAN
B6. la scheda Conti: speso, rifatturato, margine, costo DELTA, netto

L'elenco della giornata — `prove-giornata.cjs`

Niente browser e niente database: si impacchetta `src/app.jsx` con esbuild
e si chiamano le due funzioni che costruiscono le righe che JAS vede
(`righeDelGiorno`, `chiaveRigaEntry`).

```sh
node prove/prove-giornata.cjs
```

G1. un turno dell'agenzia interinale con due nomi diventa due righe
    ("TPS - Rossi Vasco"), attaccate al collaboratore di PLAN
G2. agenzia senza nomi: resta la riga dell'agenzia, come prima
G3. l'ordine: prima i nostri, poi gli interinali, in fondo il controllo
    accessi
G4. due turni dell'agenzia nello stesso giorno, orari diversi
G5. riaprendo il rapporto le ore tornano all'operatore giusto: due
    operatori non diventano il turno spezzato di una persona sola
G6. due turni della stessa persona nello stesso giorno (Controllo
    Accessi 1 + 2): una riga, due fasce gia' compilate, pausa sulla prima
G7. il telefono dell'operatore scritto in PLAN arriva sulla riga (Copia /
    Chiama nella scheda) e non entra mai nel rapporto inviato

Le due aziende — `prove-due-aziende.cjs`

Stessa tecnica, sul codice vero: si impacchetta `src/app.jsx` e si
disegna davvero l'elenco della giornata (`VistaOggi`) con
`renderToStaticMarkup`, una volta su un giorno del 2027 e una su un
giorno del 2026.

```sh
node prove/prove-due-aziende.cjs
```

A1. la divisione parte il 01.01.2027 e non un giorno prima
A2. ogni area sa di che azienda e': AS/PS/T2/T3 e i Lavori Speciali a
    BELOEDIL, CA/FB/LO/AC a DELTAgroup, "Assente" a nessuna
A3. le aree si dividono senza perderne nessuna e senza ripetizioni;
    gli assenti stanno fuori dall'elenco ma dentro tutt'e due i rapporti
A4. la scelta del rapporto generale mostra tutt'e due le aziende
A5. nel 2026 non cambia niente: nessuna intestazione di azienda, tutte
    le aree e tutti i collaboratori come prima
A6. il reparto lo decide il servizio di PLAN (stadio → BELOEDIL,
    controllo accessi → DELTAgroup); chi e' su tutt'e due i servizi si
    vede in tutt'e due i reparti, su una riga sola con le sue fasce
A7. ognuno vede solo la gente del suo reparto, assegnata o no; l'area di
    un altro reparto compare lo stesso se c'e' dentro qualcuno suo
A8. pendenze e novita' (il ✨ in alto) sono del reparto; quelle senza
    reparto — le pendenze vecchie, le novita' che riguardano tutta l'app —
    restano visibili a tutt'e due, e "letto tutto" vale solo per quelle
    che si stanno vedendo
A9. la schermata iniziale dopo il PIN, i due bottoni in alto e i colori
    (azzurro BELOEDIL, rosso DELTAgroup)
A10. la carta intestata vera di Beloedil in cima ai suoi rapporti, nelle
    proporzioni giuste e con il contenuto che comincia sotto; DELTAgroup
    e i rapporti di prima del 2027 restano identici a oggi

## Come si rilancia

Servono i file generati, che non stanno nel repo:

```sh
# 1. la fattura di prova e le librerie di lettura PDF
cp <la-fattura>.pdf prove/f1.pdf
curl -sO https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js
curl -sO https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js

# 2. i due pacchetti, costruiti con un'entrata che monta la sola scheda
#    Rifatturazioni (vedi "Entrata di prova" qui sotto) → prove/plan.js e
#    prove/hrs.js. Nel pacchetto di PLAN si sostituisce l'indirizzo del
#    lettore PDF con quelli locali.

# 3. si avvia il banco e si lanciano le due serie
node prove/server.cjs &
chrome-headless-shell --headless --no-sandbox --virtual-time-budget=120000 \
  --dump-dom http://127.0.0.1:8095/plan.html > prove/esito-plan.html
node prove/leggi-esito.cjs prove/esito-plan.html
```

**Entrata di prova**: si esporta il componente dal file dell'app
(`export { RifatturazioniSection as __RifTest }` in PLAN,
`export { VistaRifatturazioni as __RifJas }` in HRS) e si monta da un
`main.jsx` che espone `window.__monta()`. L'esportazione e' temporanea:
non va lasciata nel codice che si rilascia.

Nel browser senza finestra il lettore PDF non riesce a girare in un
processo a parte: per questo nel banco si carica `pdf.worker.min.js`
dentro la pagina. Il codice che legge la fattura resta quello vero.

## I permessi veri

Il finto database rifiuta le stesse cose del vero. La controprova si fa
con una chiamata diretta a Supabase con la chiave dell'app di JAS:
scrivere `destinazione` o `nota` passa, toccare `importo` o `listino`,
cancellare o caricare una fattura risponde `42501 permission denied`.
