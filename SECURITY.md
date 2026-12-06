# Final✅️ security

Final✅️ handles client documents for law firms. This page summarizes how the app protects them, what it does not protect against yet, and how to report a problem.

**Short version:** documents are read, checked, fixed and built on the device. There is no Final✅️ server, account or upload. The optional research tools send only search words the user approves to public legal databases. The main risks are on the device itself (a lost phone, other apps) and in the code supply chain. Both are covered below.

## What Final✅️ does
- No network use for documents. Files never leave the device unless the user taps Share or Save.
- Strict Content Security Policy: scripts only from inside the app, no outside connections except the two research endpoints the user triggers, no plugins or frames.
- The app loads from an internal, app-only address (`appassets.androidplatform.net`); the WebView has file access, mixed content, popups and permission requests turned off.
- PDFs are opened with pdf.js with script evaluation turned off. Text from documents is escaped before it is shown.
- True redaction: redacted pages are rebuilt as images with the boxes burned in, and only the text outside the boxes is kept. Every fix is re-checked.
- Hidden data scrub: author names, comments, form fields, attachments and scripts in PDFs; tracked changes, comments, hidden text and author names in Word files.
- App lock: 4-digit PIN stored only as a salted PBKDF2-SHA256 hash (60,000 rounds), 5 tries before a growing wait, locks again after 2 minutes in the background.
- Text recognition runs entirely offline: the engine, its WebAssembly core and the English data are shipped inside the APK.
- App data is excluded from Android cloud and device-to-device backups (`allowBackup=false`, extraction rules exclude everything).
- Only two Android permissions are requested: internet (for the optional research tools) and vibrate (haptic feedback).

## Online research (optional)
- Patent check and case search send **only the search words shown on screen** to the USPTO Open Data Portal or CourtListener, and only when the user taps Search. Documents are never sent.
- For an invention not yet filed, even keywords can reveal something. Users can remove words before searching, or skip the online search.
- Users enter their own research keys in Settings. No key is compiled into the app.

## Known limits
- Files saved in the app are protected by Android's app sandbox and the phone's own encryption, not by a separate Final✅️ key. Anyone who can unlock the phone and open the app can read them.
- Development builds are signed with the standard Android debug key so the app can be installed for testing. A release build must be signed with a private release key before it is distributed widely.
- Final✅️ flags common problems. It does not guarantee that every piece of sensitive information is found. A person must review every filing.

## Reporting a problem
Use the Security tab on the repository to open a private advisory. Please do not open a public issue for a security problem.
