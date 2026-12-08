# Phomemo T02 for Home Assistant

A Home Assistant custom integration for the Phomemo T02 thermal printer.

- **Bluetooth** through Home Assistant, using a local adapter or an ESPHome
  Bluetooth proxy with active connections.
- **Web app**: a "Sticker Printer" sidebar panel with a live black-and-white
  preview. See [The editor](#the-editor).
- **Network printer**: IPP with mDNS discovery, aimed at CUPS, AirPrint,
  Mopria/Android and Windows.
- **Automations**: `phomemo_t02.print_text`, `phomemo_t02.print_image`, a
  `notify` entity, battery/paper/lid entities and two buttons.

**Status:** the web app has printed to a real T02. The Home Assistant
integration and its network printer have not been tried with real hardware or
print clients.
See [Testing](#testing).

## The editor

- **Layout:** add text and images (picker, drag and drop, paste), drag them
  around the preview, resize them with the round handle or nudge them with the
  arrow keys. Set margins, a fixed or automatic page length and a border.
- **Text effects:** bubble letters, outline, drop shadow, 3D block, white on
  black, stripes, polka dots, arched, wavy and ASCII banner.
- **Image effects:** dithered photo, solid, halftone, engraved lines, sketch,
  pixel art and ASCII art, with brightness, contrast and invert.
- **Picture editing:** crop, rotate, flip, pen, line, arrow, box, oval, erase,
  restore and undo.
- **Background removal:** an AI tool ([BEN3](https://github.com/PramaLLC/BEN3),
  run in your browser, nothing is uploaded) finds the subject of a photo. The
  first use downloads about 200 MB, which the browser keeps. It takes a few
  seconds with WebGPU and around half a minute on a CPU. In Home Assistant the
  server downloads the model (from GitHub) and its runtime (from the npm
  registry) on first use, checks them, and
  serves them to your browser itself (kept in `.cache/phomemo_t02`, outside
  backups). The panel loads nothing from sticker.build. A colour-based tool
  clears areas of similar colour for plain backgrounds.
  [sticker.build/background-remove](https://sticker.build/background-remove)
  does the same for any picture and downloads a transparent PNG. When a
  picture has several subjects you can click the ones to keep or drop, and it has clean-up sliders and an erase and restore brush for
  stray bits the AI misses.
- **Printing:** copies, density, and blank feed before and after (1 mm each by
  default). The preview can show solid, clear, coloured or metallic paper.

## Web app without Home Assistant

`web/` is a static page that prints straight from the browser with Web
Bluetooth, using the same editor as the panel. It needs Chrome or Edge on a
computer or Android (not Firefox, Safari or iOS) and HTTPS or localhost.
Brave has Web Bluetooth off until you enable it in `brave://flags`. On Linux,
Chromium browsers may also need the "Experimental Web Platform features" flag.

```sh
scripts/build-web.sh
python3 -m http.server -d _site 8000   # then open http://localhost:8000
```

Hosted at <https://sticker.build/>. Each push to `main`
redeploys it through GitHub Actions. It has printed to a real T02.

## Android app

The [releases page](https://github.com/nmadd57/sticker-printer/releases) has a
signed APK for Android 10 and newer. It is the same editor and background
remover as the web app, packed into an app, with native Bluetooth. It has been
tested on an emulator with a pretend printer, not yet with a real one. The
screen does not respond while the AI removes a background.

Only the background remover uses the network, to download its model once.
Signing certificate SHA-256: see [`android/signing-cert.sha256`](android/signing-cert.sha256).

To build it (JDK 21 and the Android SDK):

```sh
git submodule update --init
python3 scripts/build-android-assets.py
cd android && ./gradlew assembleDebug
```

Pushing a tag such as `android-v1.0.1` tests, signs and publishes a release.

## Install

Needs Home Assistant 2025.8 or newer (tested with 2026.10.4).

1. Copy `custom_components/phomemo_t02` into the `custom_components` folder of
   your Home Assistant configuration.
2. Restart Home Assistant.
3. Turn the printer on and close the Phomemo app (the printer takes one
   connection at a time).
4. Accept the discovered device under **Settings → Devices & services**, or
   choose **Add integration → Phomemo T02** and enter its Bluetooth address.

## Network printer

The address is shown at the bottom of the panel:
`ipp://<home-assistant-ip>:8631/ipp/print`.

| Client | How to add it |
| --- | --- |
| Linux | `lpadmin -p T02 -E -v ipp://HOST:8631/ipp/print -m everywhere` |
| macOS, iOS | Should appear in the print dialog (AirPrint) |
| Android | Should appear in the Default Print Service |
| Windows | Add a printer by address: `http://HOST:8631/ipp/print` |

- Discovery uses mDNS, so clients on other VLANs need an mDNS reflector or the
  address entered by hand.
- Pages are scaled to the 48 mm print width and blank space above and below is
  trimmed. Choose a 48 mm paper size; A4 pages come out very small.
- PWG Raster, Apple Raster, JPEG and PNG are accepted. PDF is not.
- **There is no password or encryption.** Anyone on your local network can
  print. Requests from public addresses are refused. Turn the network printer
  off in the integration's options if you do not want this.
- Home Assistant in a container needs host networking, or port 8631 published
  (discovery needs host networking).

## Actions

```yaml
action: phomemo_t02.print_text
data:
  text: "Water the plants"
  font_size: 48
  align: center
```

```yaml
action: phomemo_t02.print_image
data:
  path: /config/www/sticker.png  # must be in allowlist_external_dirs
  rotate: auto
```

`url:` can be used instead of `path:` for addresses in
`allowlist_external_urls`. Redirects are not followed.

The text actions use Pillow's built-in font, which covers little beyond Latin
text. The panel uses your browser's fonts, including emoji.

## Status entities

The printer is contacted only to print or when **Refresh status** is pressed, so
battery, paper and lid show the last answer.

## Testing

```sh
pip install pytest-homeassistant-custom-component  # plus HA component requirements
pytest
```

Tests run inside Home Assistant with a simulated printer. Not covered: real
Bluetooth, the panel in a browser, and CUPS, Apple, Android or Windows clients.

## USB

USB is not supported. On the one T02 tried, the USB port (a serial device,
`4c4a:4155`) answered status requests, but none of the print sequences tried
produced any output.

## Troubleshooting

Enable debug logging to see what the printer sends back:

```yaml
logger:
  logs:
    custom_components.phomemo_t02: debug
```

## Protocol credits

The protocol facts come from community reverse engineering:
[vivier/phomemo-tools](https://github.com/vivier/phomemo-tools),
[mzramna/phomemo-t02-linux](https://github.com/mzramna/phomemo-t02-linux) and
[iraum/tagline](https://github.com/iraum/tagline).

## Background removal

The AI background removal is its own repository,
[background-remove](https://github.com/nmadd57/background-remove), included here
as a git submodule. Clone with `git clone --recurse-submodules`, or run
`git submodule update --init` after cloning. It holds the model code, the
[sticker.build/background-remove](https://sticker.build/background-remove) page,
a [JavaScript API](https://github.com/nmadd57/background-remove#api) for other
pages and scripts, and the script that converts BEN3
([Prama LLC](https://github.com/PramaLLC/BEN3)) to ONNX. The converted model and
its DINOv3 licence are attached to that repository's `models-v1` release; this
repository's Pages deploy adds them to the site.

## License

MIT. See [LICENSE](LICENSE). The BEN3 model is covered by its own licences; see the
background-remove repository.
