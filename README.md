# Groundhog, The Looper

Kaksiraitainen looper syntikoille. Toimii PWA:na iPhonessa, ilman riippuvuuksia ja ilman build-vaihetta. Raitamäärä on yksi vakio (`NUM_TRACKS` tiedostossa `js/audio/engine.js`), joten raitoja voi lisätä myöhemmin.

## Käynnistys tällä koneella

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

Avaa http://localhost:5173.

Näppäimet (kehitystä varten): `1`–`8` = raidan pääpainike, `Shift`+numero = stop, välilyönti = soita/pysäytä kaikki.

## iPhoneen

iOS vaatii HTTPS:n sekä mikrofonin että PWA-asennuksen takia, joten localhost ei riitä puhelimelle.

1. Vie kansio mihin tahansa staattiseen HTTPS-palveluun (esim. GitHub Pages, Netlify tai Cloudflare Pages). Mukaan tarvitaan `index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/` ja `icons/`.
2. Avaa osoite iPhonen Safarissa → Jaa → **Lisää Koti-valikkoon**.
3. Kytke syntikka USB-C:llä, avaa Groundhog, The Looper ja paina **Käynnistä**. Salli mikrofoni: iOS näkee USB-syntikan äänilähteenä.
4. Avaa Asetukset → **Kalibroi latenssi** ja soita lyhyt nuotti jokaisen korkean naksun kohdalla.

## Käyttö

Päänäkymässä ei ole näkyvää tekstiä, vain kuvakkeita ja lukuja. Sivupaneelien valikoissa (asetukset, raita, sessiot, vienti) kuvakkeiden rinnalla on myös tekstit. Jokaisella kuvakkeella on nimi ruudunlukijalle ja vihjeenä hiiren alla.

| Kuvake | Toiminto |
|---|---|
| ● (pääpainike) | Nauhoita. Raidan 2 nappi näyttää lukon, kunnes raita 1 on määrittänyt loopin. |
| ✓ | Sulje loop / lopeta dubbaus |
| Kerrokset + | Dubbaa |
| ▶ | Soita pysäytetty raita |
| ■ (raidalla) | Stop heti kosketuksesta. Pito ~1 s tyhjentää raidan (punainen viiva täyttyy). |
| + (yläpalkki) | Lisää raita (enintään 8). Raitamäärä muistetaan; yli 3 raitaa vierii. |
| ▶ ■ (yläpalkki) | Soita kaikki / Pysäytä kaikki: pidä ■ pohjassa 1 s, niin kaikki loopit ja master-kello pysähtyvät (punainen viiva täyttyy). Seuraava toisto tai nauhoitus alkaa loopin alusta, ja raidat pysyvät tahdissa keskenään. Näppäimistöllä välilyönti / Esc tai 0. |
| Metronomi (yläpalkki) | Napautus: naksu päälle/pois (näppäin M). Pitkä painallus tai BPM-luku vieressä: metronomin asetukset. Pisteet näyttävät iskun tahdissa, esilaskennassa luku on punainen. Asetuksissa tempo (myös numerona), tahtilaji ja ensimmäisen loopin pituus tahteina: kiinteällä pituudella raita 1 sulkeutuu itse. |
| ↶ ↷ | Kumoa / palauta kerros (3 kerrosta) |
| Kaiutin + × / maalitaulu | Mykistä / soolo |
| Aallon painaminen | Vain painetut loopit kuuluvat niin kauan kuin aalto on pohjassa (useita voi painaa yhtä aikaa) |
| Master-osio (loopin 1 yläpuolella, katkoviivareunus) | Master-modifierit vaikuttavat kaikkiin raitoihin yhtä aikaa, joten loopit pysyvät tahdissa. Ylärivillä ovat kaikkien modifierien napit. Enintään 4 voi olla päällä kerralla (laskuri 0/4), ja muut napit himmenevät. Päällä olevalla modifierilla on oma säätörivinsä, ja napin poisto palauttaa sen ohitukseen. Valinnat muistetaan. **Speed**: liu'un vasen puoli soittaa taaksepäin, keskikohta pysäyttää, oikea puoli soittaa eteenpäin, ja päädyissä nopeus on tuplattu. Nopeus ja sävelkorkeus liukuvat kuin nauhurissa. Liuku napsahtaa kohtiin 1×, 0 ja −1×. Kaksoisnapautus tai lukeman napautus palauttaa 1×. Dubbaus kirjoittaa siihen kohtaan, jota kuulet. Uuden loopin voi nauhoittaa myös muutetulla nopeudella: nauhoitus kirjoitetaan nauhalle siihen kohtaan, jota kuulet, joten se on heti tahdissa. Kun nopeus palautetaan 1×:aan, nauhoitettu osa soi nopeammin tai hitaammin, kuten oikealla nauhalla. Muutetulla nopeudella metronomi on hiljaa. Säätimen alla oleva **Portaat 5 BPM** -valinta muuttaa nopeutta 5 BPM:n askelin loopin perustempon ympärillä (esim. 120 → 125 → 130 BPM), ja lukema näyttää silloin tempon BPM:nä. Valinta muistetaan. **Filter**: liu'un vasen puoli on low-pass, joka pehmentää diskantin (alimmillaan 120 Hz). Keskikohta ohittaa suodatuksen. Oikea puoli on high-pass, joka poistaa bassot (ylimmillään 6 kHz). Liuku napsahtaa keskelle. Lukema näyttää rajataajuuden, ja kaksoisnapautus tai lukeman napautus kytkee suodatuksen pois. Filter suodattaa vain loopit, ei sisääntulon monitorointia. **Dropper**: tekee toistoon lyhyitä hiljaisuuksia. Katkot ovat välillä pehmeitä, välillä jyrkkiä ja syviä. Liu'un vasen puoli tuottaa satunnaisia katkoja. Oikea puoli tekee kuvion, joka on lukittu loopin iskuihin ja toistuu samana joka kierroksella (ja seuraa myös Speediä). Mitä kauemmas keskeltä, sitä tiheämpiä ja lyhyempiä katkot ovat, ja ääripäissä ääni murenee rakeiseksi. Liuku napsahtaa keskelle (ohi). **Tape**: kuluneen nauhurin häiriöt. Liu'un vasen pää on ehjä nauha, ja oikealle vedettäessä kaikki häiriöt kasvavat yhdessä: hidas sävelkorkeuden huojunta, nopea värinä, saturaatio, diskantin katoaminen, tason heittely ja suurilla arvoilla nauhan irtoamisen kaltaiset notkahdukset sekä kohina. Lukema näyttää määrän, ja kaksoisnapautus palauttaa ehjän nauhan. **Stretcher**: muuttaa looppien tempoa sävelkorkeuden pysyessä samana. Vasen pää on 4× hitaampi, keskikohta ohi ja oikea pää 4× nopeampi, ja liuku napsahtaa kohtiin ¼×, ½×, 1×, 2× ja 4×. Loopit pysyvät tahdissa keskenään. Myös Stretcherin aikana voi nauhoittaa: ääni menee nauhalle kuten Speedillä, joten 1×:llä se soi venytyksen verran nopeammin tai hitaammin (ja korkeampana tai matalampana). |
| ••• | Raidan Layers, voimakkuus, pan, tyhjennys ja poisto (pito; seuraavat raidat siirtyvät ylöspäin) |
| Kuulokkeet | Monitori päälle/pois |
| Mikrofoni (yläpalkki) | Äänitulon valinta: lista laitteista (esim. USB-C:llä kytketty OP-Z), tulotaso ja monitori. Valinta muistetaan ja laite otetaan käyttöön automaattisesti, kun se kytketään. Punainen piste = uusi laite kytketty tai laite irrotettu. |

Raita 1 määrittää loopin pituuden, ja muut raidat voivat aloittaa vasta sen jälkeen. Kaikki loopit ovat täsmälleen yhtä pitkiä kuin ensimmäinen. Muilla raidoilla yksi nauhoituspainallus riittää: raita nauhoittaa tasan yhden kierroksen ja siirtyy itse toistoon (nappi näyttää tiimalasia nauhoituksen ajan). Stop keskeyttää nauhoituksen. Lisää kerroksia saat dubbaamalla.

**Äänenlaatu:**

- **Ei puheäänen käsittelyä:** syntikan ääni tallentuu sellaisenaan stereona. Kaiunpoisto, kohinanpoisto, automaattinen tasonsäätö ja äänen eristys ovat pois päältä.
- **Laitteen oma näytetaajuus:** äänimoottori käynnistyy laitteen omalla näytetaajuudella, jolloin taajuusmuunnosta ei tarvita. Jos laite vaihtuu ja sen taajuus on eri, ääni käynnistyy kerran uudelleen ja loopit säilyvät. Tilan näet äänitulon tilariviltä ("ei taajuusmuunnosta").
- **Häviötön tallennus:** nauhoitus, sessiot ja trimmaus käsittelevät ääntä 32-bittisenä liukulukuna ilman leikkausta.
- **WAV-vienti:** oletuksena 32-bit float (häviötön). 24-bit on yhteensopivin vaihtoehto.

**Trimmaus:** Raidan 1 valikosta (⋯) löytyy kohta *Trimmaa loop*.

- **Karkea säätö:** siirrä alkua ja loppua yleiskuvan kahvoilla.
- **Tarkka säätö:** zoomaa alku- ja loppunäkymiä 100 ms:stä aina 1 ms:iin, jolloin yksittäiset näytteet näkyvät. Siirrä kohtaa vetämällä aaltomuotoa tai napeilla ±10 ms, ±1 ms ja ±1 näyte.
- **Nollakohta:** aaltonappi kohdistaa lähimpään nollakohtaan.
- **Sauma:** saumanäkymästä näet, miten loppu jatkuu alkuun. Sauma ristihäivytetään 8 ms:n ajan.

Muutos kuuluu heti. Kaikki raidat trimmataan samasta kohdasta, joten ne pysyvät yhtä pitkinä. *Palauta* ja *Peru* palauttavat tilan, joka oli voimassa editorin avautuessa.

## Rakenne

```
js/audio/looper-processor.js  äänimoottori (AudioWorklet): tilakone, nauhoitus, dubbaus, saumat, kalibrointi
js/audio/engine.js            pääsäie: AudioContext, sisääntulo, viestit, puskurien varaus
js/ui/track.js                raitanäkymä + canvas-aaltomuoto
js/ui/sheet.js                paneelit ja lomakeapurit
js/io/storage.js              sessiot IndexedDB:hen
js/io/wav.js                  WAV (32-bit float tai 24-bit), miksaus ja stemit
js/main.js                    kokoaa sovelluksen
```

Äänimoottorin DSP on puhdasta JavaScriptia ilman selainriippuvuuksia, joten sen voi myöhemmin siirtää natiiviin (Swift/C++).

## Tunnetut rajat (PWA iOS:llä)

- Ääni pysähtyy, kun näyttö lukittuu tai sovellus menee taustalle (Wake Lock pitää näytön päällä).
- iOS Safari voi antaa USB-sisääntulon monona. Moottori tukee stereota, jos selain antaa sen.
- Yksittäisen nauhoituksen enimmäispituus on 40 s.
