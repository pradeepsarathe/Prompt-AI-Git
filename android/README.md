# PromptAI Android app (home-screen widget)

A small Android app for promptai.in:

- **Home-screen widget** "Today in AI" (0.5.6): the lead story with its photo,
  plain headline and "Why it matters", then three more headlines with a small
  source and time, in the same order as the swipe cards. Read from
  `https://promptai.in/api/widget`. It refreshes by itself every hour, and the ↻
  button refreshes it now. Tapping a story opens that story's swipe card in the
  app (`/?card=<story address>`); "More stories" opens the cards. Nothing
  scrolls: the widget fits what it can to its size (a wide photo when tall).
- **App**: promptai.in in a full-screen view, with an "Add widget" button.

No extra libraries: plain Android framework, Java 17, minSdk 26 (Android 8).

Build: `gradle -p android assembleDebug` (needs the Android SDK; GitHub Actions
builds it with `.github/workflows/android.yml` and attaches the test APK to the
`android-latest` pre-release).

This folder is not part of the website; `functions/android/[[path]].js` keeps it
from being served on promptai.in.
