# Theme audit

Finds theme colors that VS Code has added and shows where each color is used, so that new colors can be checked without hunting for them by hand.

## How it works

The audit makes a marker theme that gives every color id its own RGB value. When something on screen has a marker's value, that tells us exactly which color id painted it. The audit renders the same UI with the real theme and the marker theme, then matches the two to report:

- What each color paints, with cropped screenshots of the dark and light themes
- Which colors were never seen
- Text that is hard to read, and which two colors cause it

It looks in two places:

- **Component fixtures** are the UI test pages in the VS Code repository. There are thousands of them and they cover UI that is hard to reach by hand, such as chat and the Agents window.
- **The app** is VS Code itself, opened to each situation in [scenarios.js](scenarios.js), such as a merge conflict or a paused debugger.

## Setup

You need a [VS Code checkout](https://github.com/microsoft/vscode/wiki/How-to-Contribute) that is installed and built. Start it once with `scripts/code.bat` or `scripts/code.sh` so that it downloads Electron. The checkout isn't modified.

Then run `npm install` in this repository and set `VSCODE_REPO` to the path of the checkout, or pass `--vscode <path>` each time.

This has only been tested on Windows.

## Usage

```
npm run theme-audit -- colors
```

Lists the colors that VS Code registers but the template doesn't mention. Start here when catching up with a new version of VS Code.

```
npm run theme-audit
```

Checks the Base16 Ocean themes in `themes` and writes `report.html`. This takes around 15 minutes. A VS Code window opens several times while it runs. It uses its own profile, so your settings are left alone, but don't click or type in it.

Some useful options:

- `--base <ref>` only reports colors that changed since a git ref, such as `HEAD` or `1.19.1`
- `--scheme <name>` checks another scheme that has both a dark and a light theme, such as `default`
- `app --filter "^debug-"` only runs matching scenarios and keeps the earlier results of the others
- `fixtures --filter "chat"` only runs matching fixtures. This replaces the earlier fixture results

Run `npm run theme-audit -- --help` for the rest.

## Reading the report

- **Seen in VS Code**: check the screenshots.
- **Seen only through colors that inherit it**: the color is used as the default for another color, which was seen.
- **Seen only in mock elements**: the real UI couldn't be opened, so this is an element that uses the same CSS.
- **Not seen**: either nothing opened the UI that uses it, or VS Code registers the color but doesn't use it. Search the VS Code repository for the id with dots replaced by dashes, such as `--vscode-chat-avatarBackground`. If it's used, add a scenario that shows it.

Contrast is measured from the colors of an element and the elements around it. It doesn't know about text drawn on a canvas, such as in the terminal.
