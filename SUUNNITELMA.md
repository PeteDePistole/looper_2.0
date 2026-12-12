# Groundhog, The Looper – 8-raitainen looper (aiempi työnimi Loopper)

Blooper-henkinen 8-raitainen looper taitettavan iPhonen isolle sisänäytölle. Syntikka kytkeytyy USB-C:llä suoraan puhelimeen (ääni USB:n kautta), kaikki kuunnellaan puhelimen kautta, ohjaus kosketusnäytöltä.

## Lukitut päätökset

| Aihe | Päätös |
|---|---|
| Alusta | PWA ensin (Safari / Koti-valikkoon asennettava). Natiivi iOS myöhemmin (Mac on käytössä). |
| Sisääntulo | USB-audioluokan syntikka suoraan puhelimeen. |
| Monitorointi | Kaikki puhelimen kautta → sovellus monitoroi sisääntulon, latenssikompensointi pakollinen. |
| Raitojen ajoitus | Raitakohtainen: oletuksena lukittu ensimmäisen raidan kerrannaisiin, raidan voi vapauttaa omaan pituuteen. |
| Ohjaus | Kosketusnäyttö. |
| Käyttö | Jamit ja improvisointi: nopea, aina valmis, isot napit, vähän valikoita. |
| Tallennus v1 | Session tallennus laitteelle + WAV-miksaus + WAV-stemit. |
| Tyyli | Tarkka, hillitty, skandinaavinen: neutraalit sävyt, ohuet viivat, ei koristeita (vaihdettu kasettiteemasta 7.12.2026). |
| Raitamäärä | Aloitetaan 2 raidalla. Raita 01 määrittää loopin pituuden, raita 02 seuraa sitä. Raitoja lisätään myöhemmin. |

## Tekninen pohja (PWA)

- **Puhdas JavaScript (ES-moduulit), ei build-vaihetta.** Päätetty V1:n alussa, koska kehityskoneella ei ole Nodea. Ei riippuvuuksia; aaltomuodot ja kelat piirretään Canvasilla. Viteen ja TypeScriptiin voi siirtyä myöhemmin, jos Node asennetaan.
- **Äänimoottori AudioWorkletissa.** Kaikki looppauslogiikka pyörii äänisäikeessä, ei käyttöliittymäsäikeessä. DSP-ydin kirjoitetaan puhtaaksi TypeScriptiksi ilman selainriippuvuuksia, jotta sen voi myöhemmin siirtää natiiviin (Swift/C++) tai WASM:iin.
- **Sisääntulo:** `getUserMedia({ echoCancellation:false, noiseSuppression:false, autoGainControl:false })`. Lisäksi `navigator.audioSession.type = 'play-and-record'`.
- **Latenssi:** kalibrointi (taputustesti tai loopback) ja tallenteiden siirto mitatulla viiveellä.
- **Näyttö hereillä:** Wake Lock API. iOS pysäyttää PWA:n äänen, kun näyttö lukittuu.
- **Tallennus:** IndexedDB/OPFS ja `navigator.storage.persist()`. WAV-vienti iOS:n jakovalikon kautta (Web Share API).
- **Kehitys Windowsilla:** `vite --host` + HTTPS (mkcert), testaus iPhonella samassa verkossa. Mikrofoni ja PWA vaativat HTTPS:n.
- **PWA:n rajat (syy myöhempään natiiviversioon):** ei Web MIDI:ä iOS:llä, latenssi on natiivia suurempi, ei taustasoittoa, monikanavainen sisääntulo on epävarma.

## Blooper-ominaisuudet sovellukseen käännettynä

Jokainen raita on kuin oma pieni Blooper:
- Rec / Dub / Play / Stop / Clear, Undo / Redo kerroksittain
- **Layers**: vanhojen kerrosten hiipuminen päällenauhoituksessa
- **Repeats**: kuinka kauan loop elää ja hiipuu
- **Stability**: nauhan huojunta ja lo-fi-rapistuminen
- **Mod A / Mod B**: kaksi modifierpaikkaa per raita + Ramp (automaattinen liike)
- Tilat: **Normal / Additive** (modifierit tallentuvat uuteen kerrokseen, "recording with modifiers") **/ Sampler**
- Modifierit: Smooth Speed, Stepped Speed, Reverse, Filter, Trimmer, Dropper, Stutter, Scrambler

---

## Versio 1: Vankka pohja + käyttöliittymä kuntoon

Tavoite: loopata luotettavasti 8 raidalle syntikalla, ja tehdä käyttöliittymästä valmis ilo käyttää. Ei äänimuokkaimia vielä.

**Äänimoottori**
1. USB-sisääntulo, tulotaso-mittari, monitorointi päälle/pois
2. Latenssikalibrointi ja -kompensointi
3. 8 raitaa: Rec → Play → Dub → Stop → Clear, yhden napautuksen työnkulku
4. Master-jakso + raitakohtainen lukitus (×½, ×1, ×2, ×4 …) tai vapaa pituus
5. Saumattomat loop-saumat (lyhyt crossfade, ei naksahduksia)
6. Undo/Redo kerroksittain (rajattu historia muistin takia)
7. Layers-säätö (päällenauhoituksen hiipuminen)
8. Raitakohtainen volume, pan, mute, solo, master-volume ja limitteri

**Käyttöliittymä**
9. 8 kasettiraitaa ruudukkona sisänäytölle, kansinäytölle tiivis näkymä
10. Elävät aaltomuodot, pyörivät kelat, toistopää ja jakson edistyminen
11. Isot "lelunapit", eleet (pitkä painallus = clear, pyyhkäisy = undo), haptiikka, jos saatavilla
12. Raitavärit ja leikkisät mikroanimaatiot, mutta 60 fps ilman äänikatkoja

**Tallennus ja PWA**
13. Sessiot laitteelle (tallenna, avaa, nimeä)
14. WAV-vienti: miksaus + stemit, jakovalikkoon
15. Asennettava PWA, offline-toiminta, Wake Lock

**V1 valmis, kun:** 30 minuutin jami ilman katkoja tai naksahduksia, loopit pysyvät tahdissa, ja tallennus + vienti toimivat iPhonella.

## Versio 2: Äänimoottorit yksi kerrallaan

Ensin rakennetaan **modifierikehys** (Mod A/B-paikat, Ramp, Normal/Additive-tila, modifierin tallentuminen uuteen kerrokseen). Sen jälkeen jokainen moottori tehdään loppuun asti (DSP, käyttöliittymä, animaatio, testaus iPhonella) ennen seuraavaa:

### Modifierien säännöt (päätetty 11.12.2026)

- **Ensin kaikki modifierit master-tasolle.** Ne vaikuttavat kaikkiin raitoihin yhtä aikaa, joten loopit pysyvät tahdissa. Master-modifierit ovat omana osionaan **loopin 1 yläpuolella**.
- Master-tasolla voi olla **4 modifieria yhtä aikaa** (muutettu 11.12.2026, aiemmin 2).
- Osa modifiereista on aina vain master-tasolla, esim. **Speed**, koska raitakohtainen nopeus veisi loopit pois tahdista.
- **Raitakohtaiset modifierit lisätään myöhemmin** (2 per loop).
- Uusi master-modifier lisätään `MODS`-listaan tiedostossa `js/ui/master.js` ja äänimoottoriin.
- Valmiina: Speed (master, ent. Smooth Speed; valinnaiset 5 BPM:n portaat), Filter (master), Dropper (master), Tape (master), Stretcher (master, vain master-tasolla kuten Speed).
- Uuden loopin voi nauhoittaa master-modifierien ollessa käytössä (päätetty 11.12.2026). Muutetulla nopeudella nauhoitus kirjoitetaan nauhakellon kohtaan, kuten dubbaus.

1. **Speed & Reverse:** smooth speed, stepped speed, taaksepäin soitto. Nauhapohja, jonka päälle muut rakentuvat.
2. **Stability + Repeats:** nauhan huojunta, saturaatio, rapistuminen, loopin hiipuminen
3. **Filter:** resonoiva LP/HP, Ramp-liike
4. **Trimmer:** loop-ikkunan lyhentäminen ja siirto
5. **Dropper:** satunnaiset/rytmiset katkot
6. **Stutter:** rytminen toisto
7. **Scrambler:** palojen uudelleenjärjestely

## Versio 3: Laajennukset ja natiivi

- **Sampler-tila:** raidat laukaistavina one-shotteina, pad-näkymä
- **Scenet/snapshotit:** raitayhdistelmien ja säätöjen tallennus ja vaihto lennosta
- **Natiivi iOS (Swift + C++-DSP-ydin):** pienempi latenssi, taustasoitto, USB-MIDI, monikanavainen sisääntulo (useampi syntikka eri raidoille)
- MIDI-ohjaimet ja jalkakytkimet (MIDI learn), MIDI clock / Ableton Link syntikoiden kanssa
- Mahdollisesti AUv3-tuki

## Avoimet kysymykset (ennen V1-koodausta)

- Sovelluksen nimi
- Pitääkö V1:ssä olla metronomi/tempo, vai riittääkö ensimmäisen loopin pituus tempoksi?
- Käyttöliittymän kieli (suomi/englanti)
