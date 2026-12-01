# 🦊 Foxyduel

Disney Lorcana gegen einen Bot – im Browser, als Android-App (APK) und als Windows-Programm (EXE).

Der Schwerpunkt: **Man bekommt den Zug des Gegners wirklich mit.** Jede Aktion des Bots (Ausspielen, Questen, Herausfordern, ausgelöste Fähigkeiten …) wird einzeln und groß eingeblendet – mit einstellbarem Tempo, Pause, Schritt-für-Schritt-Modus, „Rest des Zuges überspringen“, Wiederholung des letzten Gegnerzugs (↺) und vollständigem Spielprotokoll (📜).

## Herunterladen
- **Browser / iPhone:** https://hubbinghubberhubsterlobster.github.io/foxyduel/
- **Android & Windows:** unter [Releases](../../releases/latest) – `Foxyduel.apk` bzw. `Foxyduel.exe`

Jeder Push auf `main` baut automatisch eine neue APK und EXE; die Web-Version aktualisiert täglich die Kartendaten.

## Wie die Karten funktionieren
- Kartendaten und -bilder werden **zur Laufzeit** von [LorcanaJSON](https://lorcanajson.org) geladen (Englisch + Deutsch). Das Repo selbst enthält keine Karteninhalte. Disney Lorcana, alle Kartennamen, Texte und Bilder gehören Disney bzw. Ravensburger; Foxyduel ist ein privates Fanprojekt ohne Verbindung zu ihnen.
- `abilities.js` liest den englischen Kartentext und übersetzt ihn in Spieleffekte (Schaden, Ziehen, Verbannen, Buffs, Keywords wie Shift, Singer, Bodyguard, Evasive, Ward, Challenger, Resist, Support, Reckless, Rush …).
- Was der Parser noch nicht versteht, ist mit ✋ markiert: Im Spiel erscheint der Kartentext, und man setzt den Effekt mit dem 🔧 Werkzeugkasten von Hand um. Der Bot überspringt solche Effekte (steht im Protokoll). Die Abdeckung pro Set zeigt die App unter „Automatisierte Karten“; nach jedem Web-Build steht ein Bericht in `data/coverage.txt`.

## Aufbau
| Datei | Inhalt |
|---|---|
| `app/src/main/assets/www/abilities.js` | Kartentext → Effekte |
| `…/rules.js` | Regel-Engine (Züge, Tinte, Shift, Lieder, Herausfordern, Orte, Auslöser) |
| `…/bot.js` | Bot-Heuristik |
| `…/cards.js` | Kartendaten laden, Decks (Import „4 Name - Version“, Auto-Decks) |
| `…/ui.js`, `app.css` | Oberfläche und Gegnerzug-Wiedergabe |
| `app/` | Android-Hülle (WebView) |
| `desktop/` | Windows-Hülle (Electron) |
| `tools/build-data.mjs` | Kartendaten für die Web-Version |
| `test/` | Parser-Tests und Bot-gegen-Bot-Simulation (`node test/sim.mjs 200`) |

## Geplant
- Online-Modus: zwei Spieler gegeneinander
- Parser-Abdeckung weiter ausbauen (Ziel: alle Karten automatisch)
- Decks direkt aus Foxycana übernehmen
