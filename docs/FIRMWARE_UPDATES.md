# Firmware updates

The app checks which firmware an Odak runs and which model it is (Odak or Odak Lite), offers the
newest one for that board and model, downloads it, checks it and flashes it. It reads the list of firmware from one JSON file.

## How the app decides

1. On connect it sends `$PRINT_VERSION`. The reply `v2.9` means firmware 2.9 on a **v2** board;
   `v1.7` means a **v1** (original) board. The major version number is the board.
2. It compares that with the list; a missing part counts as 0 (`v2.9` = 2.9.0 < 2.9.5).
   **Firmware must report its full version** (`$PRINT_VERSION` → `v2.9.5`, and the same on the
   start-up screen). A build that says `v2.9` while being 2.9.5 would be offered 2.9.5 on every
   connect.
   A device with a newer version than the list is never offered the older one, also not as
   *Reinstall*: older firmware may not know its model (Odak Lite needs 2.9.33 or later).
   **The model** decides which entry of the list counts: `v2` for the Odak, `v2-lite` for the Odak
   Lite. The app takes the first of these that answers:

   | Source | Firmware |
   |---|---|
   | `model=` in the reply to `$GET_SPECS` | 2.9.33 or later |
   | `$GET_MODEL` → `MODEL,LITE` | 2.9.32 or later |
   | what the archive remembers about this serial number (never without one: such devices share an entry) | any |
   | live readings with CO2 but without a `pm2.5` field, or a `$CAL_PRINT` reply without dust and TVOC lines: Odak Lite | Odak Lite 2.8 |
   | measured dust, with no dust offset in its calibration: a normal Odak | v2 before 2.9.32 |
   | v1 board: always a normal Odak | v1 |

   v2 firmware before 2.9.32 that has not measured any dust is **not** taken for a normal Odak: on an
   Odak Lite it runs too and writes 0 for dust. The user picks *v2.x* or *Odak Lite*. That there is no
   dust proves nothing either: a normal Odak in clean air wrote 0 for 253 records in a row.

   That firmware also adds the dust offset of the calibration when there is no sensor. So dust counts
   only when all three dust offsets were read and none is above 0. In the archive it counts from three
   different PM2.5 values on.

   An Odak Lite is only ever offered `v2-lite`. Without such an entry the app offers nothing: it
   never falls back to `v2`. When firmware that should know its model does not answer, the app
   offers nothing either and asks the user to plug Odak in again.

   Firmware before 2.9.33 goes on an Odak of unknown model only after the question *Does the dust (PM)
   value on your Odak change?* Only *Yes* installs it; *No* and *Not sure* install nothing. From
   2.9.33 on the normal firmware finds out by itself and runs on both.
3. When an update exists it asks once per session: *Update now* downloads and flashes it.
4. When the version can't be read (firmware older than `$PRINT_VERSION`, or the device does not
   answer, or it is not connected), the Firmware tab asks the user to hold the right-side button
   for 5 seconds, read the version on the start-up screen, and choose the board (or Odak Lite) from a list.
   Until the version is read or the board is chosen, the install button stays off. The choice is
   not remembered: the next Odak may have the other board.

5. Before flashing it reads the calibration and keeps a copy; when the device is back it compares
   the values and writes back what changed. See [CALIBRATION.md](CALIBRATION.md).

## The firmware list

`firmware/firmware.json` on the `main` branch of this repository (public), read by the app from:

```
https://raw.githubusercontent.com/mountainlabs-dev/mountainlabs-app/main/firmware/firmware.json
```

Format:

```json
{
  "boards": {
    "v2": {
      "name": "New board",
      "version": "2.9.5",
      "date": "2026-10-24",
      "url": "https://github.com/mountainlabs-dev/mountainlabs-app/releases/download/firmware-v2-2.9.5/odak-v2-2.9.5.uf2",
      "sha256": "…64 hex characters…",
      "notes": "Air Coach action cards\nMeasurements no longer stop until a button press",
      "notes_tr": "Hava Koçu öneri kartları\nÖlçümler artık bir düğmeye basılana kadar durmaz"
    },
    "v2-lite": { "name": "Odak Lite", "…": "same fields" },
    "v1": { "…": "same fields" }
  }
}
```

Rules the app enforces:
- `url` must be `https://` (plain `http://` only for `127.0.0.1` while testing).
- The download must match `sha256` and be a valid UF2 image, or nothing is flashed.
- The file must be marked for the entry it is in (see below), or nothing is flashed.
- Versions of the app up to 0.9.1 ignore `v2-lite`. They see an Odak Lite as a v2 board.
- `notes` is shown to the user as plain text (new lines kept). `notes_tr` (optional) is shown
  instead when the app is in Turkish.

## The mark in a firmware file

From 2.9.34 on, every v2 firmware file carries a text that says what it is:

```
ODAK-FW;board=v2;model=STANDARD;version=2.9.34;
ODAK-FW;board=v2;model=LITE;version=2.9.34;
```

It is set when the firmware is built (`-DODAK_MODEL=STANDARD`, the default, or `-DODAK_MODEL=LITE`).
Three places check it:

- the publish script, before it uploads a file;
- the app, after a download and before flashing;
- the app, for a file picked by hand under *Install a firmware file*.

A file without a mark is older firmware or firmware for the original board. It is accepted for a
normal Odak and refused for an Odak Lite. The publish script refuses one from version 2.9.34 on. When
the device does not say what it is, a file picked by hand is checked against the user's choice in the
list.

The mark is about the file only. The code in both files is the same, and a device goes by the model it
stores itself, so firmware from 2.9.33 on keeps working on either model.

## Publishing a firmware

The `.uf2` files are attached to releases tagged `firmware-<board>-<version>`. They are never marked
"latest", so app releases (`v0.6.0` …) stay the latest release and the app build workflow (which
runs on `v*` tags) is not triggered.

```bash
scripts/publish-firmware.sh v2 2.9.5 ../odak_embed-v2fix/build/ODAK.uf2 "Air Coach action cards"
git add firmware/firmware.json && git commit -m "Firmware v2 2.9.5" && git push
```

The Odak Lite has its own releases (`firmware-v2-lite-<version>`, file `odak-lite-v2-<version>.uf2`)
and its own version in the list. Build that file with `-DODAK_MODEL=LITE`, in its own build folder:

```bash
cmake -S . -B build-lite -DODAK_MODEL=LITE && cmake --build build-lite      # in the firmware repository
scripts/publish-firmware.sh v2-lite 2.9.34 ../odak_embed/build-lite/ODAK.uf2 "First version for the Odak Lite"
```

The script checks that the version matches the board (2.x only for v2), that the file is a UF2 image
and that its mark fits the board, model and version, uploads it, and writes the URL and SHA-256 into `firmware/firmware.json`. Devices are offered
the update as soon as that commit is on `main`.

## Testing a list locally

```bash
python3 -m http.server 8766 --directory ./test-firmware      # holds firmware.json and .uf2 files
ODAK_FIRMWARE_MANIFEST=http://127.0.0.1:8766/firmware.json npm start
```
