<p align="center"><img src="icon-512.png" width="120" alt="Final✅️ logo"></p>
<h1 align="center">Final✅️</h1>
<p align="center"><b>Court-ready filings. Clean deal documents. Checked on your device.</b></p>

Final✅️ (FinalCheck) checks PDFs before they are filed or sent, fixes what it can, and builds the final package. Everything runs on the device: no account, no uploads.

## What it does
- **Finds problems:** text still readable under black boxes, Social Security and account numbers, birth dates, minors' names, blank and sideways pages, wrong page sizes, scans that are not searchable, hidden author names and comments, file size limits, missing fonts.
- **Fixes them:** true redaction, remove blank pages, turn pages upright, scrub hidden data, split to size, with undo for every change.
- **Builds the filing:** exhibit cover sheets and labels, index with Bates ranges, Bates numbering, bookmarks.
- **Deal work:** contract checks (placeholders, amounts that do not match their words, missing schedules, broken cross-references, blank signer names, mixed currencies, ambiguous dates), closing binders and signature packets.
- **Closing tools:** signed pages put back into the final documents, and a closing checklist linked to the binder tabs.
- **Word, scans and versions:** Word (.docx) checks and cleanup, text recognition for scanned pages, compare two versions with a redline PDF.
- **Firm settings:** export one settings file and share it so the whole firm uses the same rules.
- **License codes:** firms pay directly; a signed code entered in Settings → License shows the firm and seats. Codes are made with the "Make license code" GitHub workflow.
- **Research (Beta):** review the other side's filing (or yours) for common mistakes with options and rule citations, and find similar court cases. Patent check is a Labs tool, off by default (Settings → Labs); it needs a free USPTO Open Data Portal key.
- **Rules:** all 50 states and D.C., federal courts, the USPTO, and data-protection flags for eight regions, each linked to its official source.

## Android app
The Android app is a native app: a Kotlin activity that serves the app's own files from inside the APK on a private https origin, with the phone features implemented in Kotlin (file picker, save to Downloads, share sheet, back button, haptics, links in a Custom Tab, and the network calls for the optional research tools). There is no Capacitor, Cordova, Ionic or other web wrapper in the build, and no release signing key is expected — builds use the standard Android debug key.

```
android/
  app/src/main/java/com/finalcheck/app/MainActivity.kt   web view, file picker, links, back
  app/src/main/java/com/finalcheck/app/NativeBridge.kt   save, share, network, haptics
  app/build.gradle.kts                                   arm64-v8a only, debug build
```

Build it:

```
cd android
./gradlew assembleDebug
```

The workflow `.github/workflows/apk.yml` builds on every push to `main` and on demand, produces `FinalCheck-debug.apk` (arm64-v8a, debug key) and keeps it as a workflow artifact for 30 days.

The web files are copied into the APK at build time, so the repository root stays the single source of truth for the interface.

## Security
Files stay on the device: no server, no account, no upload. See [SECURITY.md](SECURITY.md) and [PRIVACY.md](PRIVACY.md). Report problems privately through the Security tab.

## Files
`index.html` app shell · `boot.js` content policy and start-up · `native.js` bridge to the Android app · `app.js` screens · `engine.js` PDF checks and fixes · `rules.js` rule packs · `research.js` research tools · `keys.js` research keys (filled at build) · `app.css` design · `site.html` website · `guide.html` guide · `android/` native Android app · `.github/workflows/apk.yml` Android build.

Final✅️ flags common problems. It is not legal advice.
