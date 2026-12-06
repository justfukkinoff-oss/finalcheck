<p align="center"><img src="icon-512.png" width="120" alt="Final✅️ logo"></p>
<h1 align="center">Final✅️</h1>
<p align="center"><b>Court-ready filings. Clean deal documents. Checked on your device.</b></p>

Final✅️ is a native Android app (FinalCheck) that checks PDFs and Word files before they are filed or sent, fixes what it can, and builds the final package. Everything runs on the device: no account, no server, no uploads.

## Get the app
The app is not in the Play Store yet. Download the latest build:

**[FinalCheck-debug.apk](https://github.com/justfukkinoff-oss/finalcheck/releases/latest/download/FinalCheck-debug.apk)**

- Android 8.0 (API 26) or newer, 64-bit ARM devices.
- This is a debug build signed with the standard debug key. Android will warn that the app is from an unknown source; allow it in your browser or file manager to install. A release build will be signed with a proper key later.
- Each push to `main` builds a new APK. The build also keeps the file as a workflow artifact for 30 days.

## What it does
- **Finds problems:** text still readable under black boxes, Social Security and account numbers, birth dates, minors' names, blank and sideways pages, wrong page sizes, scans that are not searchable, hidden author names and comments, file size limits, missing fonts.
- **Fixes them:** true redaction, remove blank pages, turn pages upright, scrub hidden data, split to size, with undo for every change.
- **Builds the filing:** exhibit cover sheets and labels, index with Bates ranges, Bates numbering, bookmarks.
- **Deal work:** contract checks (placeholders, amounts that do not match their words, missing schedules, broken cross-references, blank signer names, mixed currencies, ambiguous dates), closing binders and signature packets.
- **Closing tools:** signed pages put back into the final documents, and a closing checklist linked to the binder tabs.
- **Word, scans and versions:** Word (.docx) checks and cleanup, on-device text recognition for scanned pages, compare two versions with a redline PDF.
- **Firm settings:** export one settings file and share it so the whole firm uses the same rules.
- **Research (Beta):** review the other side's filing (or yours) for common mistakes with options and rule citations, and find similar court cases. Patent check is a Labs tool, off by default (Settings → Labs); it needs a free USPTO Open Data Portal key.
- **Rules:** all 50 states and D.C., federal courts, the USPTO, and data-protection flags for eight regions, each linked to its official source.

## Security
Files stay on the device: no server, no account, no upload. The app ships its own text-recognition engine, so even scanned pages are read offline. See [SECURITY.md](SECURITY.md) and the [privacy policy](PRIVACY.md). Report problems privately through the Security tab.

## Repository layout
The app is a small native Android shell around an audited, offline document engine.

```
android/                     native Android app (Kotlin, Gradle)
  app/src/main/java/com/finalcheck/app/
    MainActivity.kt          WebView host, file pickers, splash, back handling
    NativeBridge.kt          the window.FinalCheck bridge (share, save, open)
  app/src/main/assets/www/   filled at build time from the files below
index.html                   app shell
boot.js                      Content Security Policy and start-up
app.js                       screens
engine.js                    PDF checks, fixes and builds
rules.js                     rule packs
research.js                  research tools
keys.js                      empty research key slots
ocr/                         text-recognition engine and English data (offline)
app.css                      design
site.html                    website
guide.html                   guide
.github/workflows/apk.yml    builds FinalCheck-debug.apk (arm64, kept 30 days)
```

## Building
```bash
cd android
./gradlew assembleDebug
# app/build/outputs/apk/debug/app-debug.apk
```
The build copies the web files from the repository root into the APK, so there is one copy of the app logic to review. Debug builds use the standard Android debug key; no signing key or secret is needed.

Final✅️ flags common problems. It is not legal advice.
