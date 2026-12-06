# Final✅️ security

Final✅️ handles client documents for law firms. This page summarizes how the app protects them, what it does not protect against yet, and how to report a problem.

**Short version:** documents are read, checked, fixed and built on the device. There is no Final✅️ server, account or upload. The optional research tools send only search words the user approves to public legal databases. The main risks are on the device itself (a lost phone, cloud backups, other apps) and in the code supply chain. Both are covered below.

## What Final✅️ does
- No network use for documents. Files never leave the device unless the user taps Share or Save.
- Strict Content Security Policy: scripts only from the app itself, no outside connections from the page, no plugins or frames. The Android app serves every page with that policy as a response header; the web version sets the same policy before it starts.
- PDFs are opened with pdf.js with script evaluation turned off. Text from documents is escaped before it is shown.
- True redaction: redacted pages are rebuilt as images with the boxes burned in, and only the text outside the boxes is kept. Every fix is re-checked.
- Hidden data scrub: author names, comments, form fields, attachments and scripts in PDFs; tracked changes, comments, hidden text and author names in Word files.
- App lock: 4-digit PIN stored only as a salted PBKDF2-SHA256 hash (60,000 rounds), 5 tries before a growing wait, locks again after 2 minutes in the background.
- Android: the app is native (Kotlin), signed with the standard debug key while it is in testing, and its data is excluded from cloud and device-to-device backups.

## Online research (optional)
- Patent check and case search send **only the search words shown on screen** to the USPTO Open Data Portal or CourtListener, and only when the user taps Search. Documents are never sent.
- For an invention not yet filed, even keywords can reveal something. Users can remove words before searching, or skip the online search.
- Until Final✅️ is sold, the app and website include the owner's research keys, injected at build time from GitHub Secrets. Anyone can extract a key from a public app or website, so these keys are treated as low-value: they can be rate-limited or revoked and replaced. Users can enter their own keys in Settings, which replace the built-in ones.

## Known limits
- Files saved in the app are protected by Android's app sandbox and the phone's own encryption, not by a separate Final✅️ key. Anyone who can unlock the phone and open the app can read them.
- Final✅️ flags common problems. It does not guarantee that every piece of sensitive information is found. A person must review every filing.
