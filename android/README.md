# PromptAI Android app (home-screen widget)

A small Android app for promptai.in:

- **Home-screen widget** "Today in AI" (0.5.7): one top story with its photo
  on top (a teal box with the topic when it has none), its source and time,
  plain headline and "Why it matters", then two more headlines, each with a
  small source and time, in the same order as the swipe cards. Read from
  `https://promptai.in/api/widget`. It refreshes by itself every hour, and the
  ↻ button refreshes it now. Tapping a story opens that story's swipe card in
  the app (`/?card=<story address>`); the header opens the cards. Nothing
  scrolls: the widget measures the text at the phone's own font and gives the
  photo the room left, so it fills any size.
- **App** (0.5.8): promptai.in in a full-screen view, with an "Add widget" button.
  Back goes to the previous page or closes the open summary on Android 13 to 16
  (the back callback is held only while the page can go back). The phone's top and
  bottom bars take the page's own colour from `<meta name="theme-color">`, so a light
  page never sits between dark bars.

No extra libraries: plain Android framework, Java 17, minSdk 26 (Android 8).

Build: `gradle -p android assembleDebug` (needs the Android SDK; GitHub Actions
builds it with `.github/workflows/android.yml` and attaches it to the
`android-latest` release as `PromptAI.apk`, plus the old name
`promptai-widget-test.apk` so older links keep working). With the repo secrets
`ANDROID_KEYSTORE_B64` (the keystore, base64) and `ANDROID_KEYSTORE_PASSWORD`, every
build is signed with that one key and installs over the old app; without them each
build has a new debug key and updating needs an uninstall.

This folder is not part of the website; `functions/android/[[path]].js` keeps it
from being served on promptai.in.
