package com.promptai.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Today's brief, read from https://promptai.in/api/widget and kept on the phone.
 * The stories come in the same order as the swipe cards (app 0.5.6).
 */
final class Brief {
    static final String SITE = "https://promptai.in/";
    static final String FEED = "https://promptai.in/api/widget";
    private static final String PREFS = "brief";
    private static final String PHOTO_FILE = "widget_lead.jpg";
    private static final int PHOTO_MAX_PX = 720;        // longest side kept on the phone
    private static final int PHOTO_MAX_BYTES = 4 * 1024 * 1024;

    String date = "";
    String updated = "";            // ISO time the site last refreshed
    Story lead;
    final List<Story> stories = new ArrayList<>();

    /** One story: our plain headline, why it matters, where it's from and when. */
    static final class Story {
        String title = "", why = "", source = "", topic = "", img = "";
        String link = SITE;          // the swipe card for this story, or the site
        long ts;                     // when the story came out (ms), 0 if unknown
    }

    /** Parses the feed. Returns null when it holds no usable lead story. */
    static Brief parse(String json) {
        if (json == null || json.isEmpty()) return null;
        try {
            JSONObject o = new JSONObject(json);
            if (!o.optBoolean("ok")) return null;
            Brief b = new Brief();
            b.date = clip(o.optString("date"), 24);
            b.updated = clip(o.optString("updated"), 40);
            b.lead = story(o.optJSONObject("lead"), 200, 260);
            if (b.lead == null) return null;
            JSONArray top = o.optJSONArray("top");
            if (top != null) {
                for (int i = 0; i < top.length() && b.stories.size() < 5; i++) {
                    Story st = story(top.optJSONObject(i), 170, 200);
                    if (st != null) b.stories.add(st);
                }
            }
            return b;
        } catch (Exception e) {
            return null;
        }
    }

    private static Story story(JSONObject t, int titleMax, int whyMax) {
        if (t == null) return null;
        Story st = new Story();
        st.title = clip(t.optString("title"), titleMax);
        if (st.title.isEmpty()) return null;
        st.why = clip(t.optString("why"), whyMax);
        st.source = clip(t.optString("source"), 40);
        st.topic = clip(t.optString("topic"), 24);
        // the story's swipe card; older feeds only have the story page
        String card = t.optString("card");
        st.link = safeLink(card.isEmpty() ? t.optString("link") : card);
        String img = t.optString("img");
        st.img = img.startsWith("https://") && img.length() < 600 ? img : "";
        st.ts = t.optLong("ts", 0);
        return st;
    }

    /** Only links on promptai.in are opened; anything else falls back to the home page. */
    static String safeLink(String link) {
        try {
            Uri u = Uri.parse(link);
            String host = u.getHost();
            if ("https".equals(u.getScheme()) && host != null
                    && (host.equals("promptai.in") || host.equals("www.promptai.in"))) {
                return link;
            }
        } catch (Exception ignored) { }
        return SITE;
    }

    static String withUtm(String link, String source) {
        Uri u = Uri.parse(safeLink(link));
        if (u.getQueryParameter("utm_source") != null) return u.toString();
        return u.buildUpon().appendQueryParameter("utm_source", source).build().toString();
    }

    private static String clip(String s, int max) {
        if (s == null) return "";
        s = s.replaceAll("\\s+", " ").trim();
        return s.length() > max ? s.substring(0, max - 1).trim() + "…" : s;
    }

    /** "TechCrunch · 2h": where the story is from and how long ago, short. */
    static String meta(Context ctx, Story s, long now) {
        String src = s.source.isEmpty() ? "PromptAI" : s.source;
        String ago = ago(s.ts, now);
        return ago.isEmpty() ? src : ctx.getString(R.string.meta, src, ago);
    }

    static String ago(long ts, long now) {
        if (ts <= 0) return "";
        long min = (now - ts) / 60000L;
        if (min < 0) min = 0;
        if (min < 1) return "now";
        if (min < 60) return min + "m";
        long h = min / 60;
        if (h < 24) return h + "h";
        return (h / 24) + "d";
    }

    /** Downloads today's brief. Returns the raw JSON, or null if it couldn't be read. */
    static String download() {
        byte[] b = get(FEED, 256 * 1024, "application/json");
        return b == null ? null : new String(b, StandardCharsets.UTF_8);
    }

    private static byte[] get(String url, int max, String accept) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(10000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("Accept", accept);
            c.setRequestProperty("User-Agent", "PromptAI-Android/" + BuildConfigInfo.VERSION);
            if (c.getResponseCode() != 200) return null;
            // a redirect must not leave https
            if (!"https".equals(c.getURL().getProtocol())) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > max) return null;
                }
                return out.toByteArray();
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /**
     * Keeps the lead story's photo on the phone, made small (720 px at most).
     * Downloads it only when the lead's photo changed. Removes the old photo
     * when the new lead has none, so a wrong photo is never shown.
     */
    static void savePhoto(Context ctx, Brief b) {
        File f = new File(ctx.getFilesDir(), PHOTO_FILE);
        String want = b == null || b.lead == null ? "" : b.lead.img;
        SharedPreferences p = prefs(ctx);
        if (want.isEmpty()) {
            if (f.exists()) f.delete();
            p.edit().remove("img").apply();
            return;
        }
        if (want.equals(p.getString("img", "")) && f.exists()) return;
        byte[] raw = get(want, PHOTO_MAX_BYTES, "image/*");
        Bitmap bm = raw == null ? null : decode(raw);
        if (bm == null) {
            if (f.exists()) f.delete();
            p.edit().remove("img").apply();
            return;
        }
        try (FileOutputStream out = new FileOutputStream(f)) {
            bm.compress(Bitmap.CompressFormat.JPEG, 85, out);
            p.edit().putString("img", want).apply();
        } catch (Exception e) {
            if (f.exists()) f.delete();
            p.edit().remove("img").apply();
        } finally {
            bm.recycle();
        }
    }

    private static Bitmap decode(byte[] raw) {
        try {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
            if (o.outWidth <= 0 || o.outHeight <= 0) return null;
            int sample = 1;
            while (Math.max(o.outWidth, o.outHeight) / (sample * 2) >= PHOTO_MAX_PX) sample *= 2;
            BitmapFactory.Options d = new BitmapFactory.Options();
            d.inSampleSize = sample;
            Bitmap bm = BitmapFactory.decodeByteArray(raw, 0, raw.length, d);
            if (bm == null) return null;
            int big = Math.max(bm.getWidth(), bm.getHeight());
            if (big > PHOTO_MAX_PX) {
                float k = PHOTO_MAX_PX / (float) big;
                Bitmap s = Bitmap.createScaledBitmap(bm, Math.max(1, Math.round(bm.getWidth() * k)),
                        Math.max(1, Math.round(bm.getHeight() * k)), true);
                if (s != bm) bm.recycle();
                bm = s;
            }
            return bm;
        } catch (Throwable t) {
            return null;
        }
    }

    /** The lead photo kept on the phone, if it belongs to this lead story. */
    static Bitmap loadPhoto(Context ctx, Brief b) {
        if (b == null || b.lead == null || b.lead.img.isEmpty()) return null;
        if (!b.lead.img.equals(prefs(ctx).getString("img", ""))) return null;
        File f = new File(ctx.getFilesDir(), PHOTO_FILE);
        if (!f.exists()) return null;
        try {
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inPreferredConfig = Bitmap.Config.RGB_565;    // half the memory; no see-through parts
            return BitmapFactory.decodeFile(f.getPath(), o);
        } catch (Throwable t) {
            return null;
        }
    }

    static void save(Context ctx, String json) {
        prefs(ctx).edit().putString("json", json).putLong("at", System.currentTimeMillis()).apply();
    }

    /** "11:45 am" in the phone's own time and clock style, or "" if unknown. */
    static String updatedLabel(Context ctx, Brief b) {
        if (b == null || b.updated.isEmpty()) return "";
        try {
            java.text.SimpleDateFormat iso = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US);
            iso.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
            java.util.Date d = iso.parse(b.updated.length() >= 19 ? b.updated.substring(0, 19) : b.updated);
            if (d == null) return "";
            return android.text.format.DateFormat.getTimeFormat(ctx).format(d);
        } catch (Exception e) {
            return "";
        }
    }

    static Brief load(Context ctx) {
        return parse(prefs(ctx).getString("json", null));
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
