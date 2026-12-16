# ♥ Bela turnir

Turnir u beli s jednog ekrana. Organizator na računalu otvori stranicu i dobije **QR kod i kod od 5 slova**;
igrači skeniraju QR (ili upišu kod) na mobitelu, upišu ime i čekaju START. Bez registracije i prijave – samo ime,
i to jedinstveno na turniru.

1. **Prije starta** organizator bira način (u kupu i nokautu svaka partija je *na 2 dobivene igre*; *Dvostruki kup* – gornja i donja grana, ispada se s dva poraza;
   *Nokaut* – kao nogomet, ispada se s jednim porazom, uz partiju za 3. mjesto; ili *Liga* – svatko sa svakim, 2 igre po partiji: pobjeda 2:0 donosi 2 boda, 1:1 je neriješeno i 1 bod) i do koliko se igra (501 / 701 / 1001 / drugo).
2. **START** → igrači imaju **60 sekundi** da odaberu partnera (tim nastaje kad se odaberu međusobno) i upišu ime tima.
   Tko ostane bez para dobije nasumičnog partnera; kod neparnog broja jedan igrač sjedi sa strane.
3. **Ždrijeb** je nasumičan. Svaka igra: jedan od četvero (nasumično) vodi blok na mobitelu, ostali vide rezultat uživo.
   Kad je igra gotova, **ostala trojica potvrđuju** rezultat (ili *Nije točno* – zapisničar ispravlja ruku).
   Ako zapisničaru umre mobitel, bilo tko iz igre dodirne **uzmi blok**. Organizator može potvrditi gotovu igru umjesto igrača koji su otišli.
4. Novo kolo počinje kad su sve igre kola potvrđene: veliki ekran pokaže grane (ili tablicu sa strelicama ↑ ↓ –) i
   **odbrojavanje od 60 sekundi** da svi nađu svoj stol; mobiteli pokažu „Vaš sljedeći protivnik je…”. Organizator može
   odbrojavanje preskočiti. Za vrijeme kola na ekranu su samo partije s rezultatima uživo, a na kraju pobjednik i postolje.
   Kad je u kupu puno timova, gornja i donja grana se izmjenjuju svakih 30 sekundi.
5. Na mobitelu **Pregled turnira** pokazuje tvoje igre; dodir otvara cijeli zapisnik igre (ruke, zvanja, štiglja, pad).

## Glazba (Spotify) i slike
Na mobitelu **☰ → Glazba**: igrači traže pjesme i dodaju ih na popis (najviše 3 na čekanju po igraču) i glasaju ♥ za tuđe.
Pjesma s najviše glasova ide sljedeća: aplikacija je preda Spotifyju ~15 s prije kraja trenutne. Na velikom ekranu dolje:
što svira, sljedeće 3 pjesme i ▶ ⏸ ⏭.

**☰ → Fotke**: *Slikaj* otvara kameru, slika odmah ide u zajedničku galeriju. Na velikom ekranu nova slika iskoči u kutu,
a **Galerija** pokazuje sve slike (prezentacija ili mreža, organizator može obrisati sliku) i **preuzmi sve (.zip)**.
Slike su samo u memoriji servera – **preuzmi ih prije kraja večeri**, nestaju kad se server ponovno pokrene.

Postavljanje Spotifyja (jednom, treba **Spotify Premium**):
1. [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) → **Create app**, označi **Web API**, i dodaj Redirect URI-je:
   `https://bela-turnir.onrender.com/spotify/callback` i `http://127.0.0.1:3000/spotify/callback` (za probu na računalu).
2. Kopiraj **Client ID** → Render → bela-turnir → **Environment** → `SPOTIFY_CLIENT_ID` = taj ID → Save (server se sam ponovno pokrene).
3. Na turniru: otvori Spotify na računalu (ili bilo gdje), na velikom ekranu **Poveži Spotify**, pa **▶ Pusti**.
   Na računalu se za probu otvara `http://127.0.0.1:3000/?host` (Spotify ne prima „localhost”).

## Pokretanje
```
npm install
npm start          # http://localhost:3000/?host  (ekran organizatora)
npm test           # provjera pravila turnira
```
Kad je server na ovom računalu, QR kod sam pokazuje adresu računala u kućnoj mreži (npr. `192.168.1.12:3000`),
jer mobitel ne može otvoriti „localhost”. Mobitel mora biti na **istom Wi-Fiju** kao računalo.
Ako se stranica i dalje ne otvara: u NordVPN-u uključi **LAN discovery / lokalnu mrežu** (ili ugasi VPN dok traje turnir),
a kod prvog pokretanja Windows mora dopustiti Node.js na **privatnoj** mreži.

## Na internetu – Render.com (besplatno)
Kod je na GitHubu: `github.com/BornaOcvirk/bela-turnir`.
1. [render.com](https://render.com) → prijava s GitHubom → **New → Blueprint** → odaberi repozitorij `bela-turnir` → **Apply**.
2. Render da besplatnu adresu po imenu servisa: **`https://bela-turnir.onrender.com`** (ako je ime zauzeto, doda nastavak).
3. Na računalu organizatora otvori `https://bela-turnir.onrender.com/?host` – QR kod onda vodi na tu adresu.
4. Svaki novi `git push` Render sam postavi za par minuta.

Besplatni plan „zaspe” nakon ~15 min bez posjeta (prvo otvaranje tada traje oko minutu). Dok je ekran organizatora otvoren,
stranica ga sama drži budnim. Turniri su u memoriji servera; ako se server ipak ponovno pokrene, ekran organizatora
ima sigurnosnu kopiju i sam vraća turnir (igrači samo pričekaju par sekundi).

## Datoteke
- `turnir.js` – pravila turnira (timovi, dvostruki kup, nokaut, liga, na 2 dobivene, odbrojavanje, botovi, potvrde) · `test.js` – provjera
- `render.yaml` – postavke za Render · `server.js` – Node server (HTTP + Server-Sent Events, slike, zip), jedina ovisnost je `qrcode`
- `spotify.js` – prijava na Spotify (PKCE, bez tajnog ključa), traženje pjesama i upravljanje reprodukcijom
- `public/index.html` – cijela aplikacija (ekran organizatora `/?host` i mobitel `/?c=KOD`)
- `public/bela.js` – bodovanje, kopija iz Bela Bloka
- `make-suits.py` – pikselizirane boje (`public/suits/`) iz crteža u Bela online · font VT323 (SIL OFL)
