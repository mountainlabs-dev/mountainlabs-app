# Calibration: backup, restore and files

Each Odak stores 18 calibration values, a multiplier and an offset for nine sensors, in an EEPROM
chip. A firmware update does not touch that chip, but firmware can look for the values at another
address or reset them. The app therefore keeps its own copy.

## What the app does

- **On connect** it reads `$CAL_PRINT` until two readings in a row agree, and stores the values with
  the USB serial number, date and firmware version in the archive database (table `calibration`, one
  row per change; older rows are kept, also when the device is removed from the archive).
- **Before a firmware update** it reads them again and marks the copy "to check". If it can't read
  them, it asks before going on. A device already in update mode (BOOTSEL) can't be read.
- **After the update** it compares, writes back only what changed, reads again and reports the
  result. If that fails, or the app was closed, it tries again at the next connection within 24 hours.
- **At any other connection** it changes nothing by itself. If the device is empty or has impossible
  values and there is a copy, it offers to restore it.
- `$CAL_RESET` and `$FACTORY_RESET` ask first, after a copy was made.

"Impossible" means a multiplier below 0.01 or above 10000, an offset beyond ±10000, or more than half
of the multipliers outside 0.05 to 20. The last one catches firmware that reads the wrong address:
one byte off turns every 1.000 into 0.003 or 256.000.

## Addresses

| Firmware | Address of the first value |
|---|---|
| before 24 July 2025 | 1323 |
| 1.6 to 1.8.2 (v1 boards) | 1755 |
| 2.8.3 to 2.9.23 (v2 boards) | 1754 |

Updates inside a row keep the calibration. Updates from the first row, and v1 firmware on a v2 board
or the other way round, do not.

## Calibration files

Under *Device → Advanced → Calibration*, **Save calibration file** writes one and **Open calibration
file** reads one; dropping it on the window works too. To help a user who lost the calibration, send
them a file like this:

```json
{
  "schema": "odak.calibration/1",
  "device": "E6614103E7452D2F",
  "name": "Living room",
  "values": {
    "co2":  { "mult": 1.05, "offset": -20 },
    "temp": { "mult": 1, "offset": -1.5 }
  }
}
```

- `device` is the USB serial number. A file for another serial number is refused. Without `device` the
  app can't check it, says so, and asks.
- `values` may have `co2`, `pm1`, `pm25`, `pm10`, `voc`, `temp`, `hum`, `eval` and `batt`, each with both
  `mult` and `offset`. Sensors that are not in the file keep the values on the device.
- The app shows what changes before it writes, and reads the values back afterwards.
