# PromptAI Android app (home-screen widget)

A small Android app for promptai.in:

- **Home-screen widget** "Today in AI": the lead story, why it matters and the
  60-second lines, read from `https://promptai.in/api/widget`. It refreshes by
  itself every 2 hours, and the ↻ button refreshes it now. Tapping a story opens it
  in the app.
- **App**: promptai.in in a full-screen view, with an "Add widget" button.

No extra libraries: plain Android framework, Java 17, minSdk 26 (Android 8).

Build: `gradle -p android assembleDebug` (needs the Android SDK; GitHub Actions
builds it with `.github/workflows/android.yml` and attaches the test APK to the
`android-latest` pre-release).

This folder is not part of the website; `functions/android/[[path]].js` keeps it
from being served on promptai.in.
