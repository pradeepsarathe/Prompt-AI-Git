package com.promptai.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** Today's brief, read from https://promptai.in/api/widget and kept on the phone. */
final class Brief {
    static final String SITE = "https://promptai.in/";
    static final String FEED = "https://promptai.in/api/widget";
    private static final String PREFS = "brief";

    String date = "";
    String leadTitle = "";
    String leadWhy = "";
    String leadSource = "";
    String leadLink = SITE;
    String updated = "";            // ISO time the site last refreshed
    final List<String> bullets = new ArrayList<>();
    final List<Story> stories = new ArrayList<>();

    /** One more story under the lead. */
    static final class Story {
        String title = "", source = "", link = SITE;
    }

    /** Parses the feed. Returns null when it holds no usable lead story. */
    static Brief parse(String json) {
        if (json == null || json.isEmpty()) return null;
        try {
            JSONObject o = new JSONObject(json);
            if (!o.optBoolean("ok")) return null;
            JSONObject lead = o.optJSONObject("lead");
            if (lead == null) return null;
            Brief b = new Brief();
            b.date = clip(o.optString("date"), 24);
            b.leadTitle = clip(lead.optString("title"), 200);
            b.leadWhy = clip(lead.optString("why"), 260);
            b.leadSource = clip(lead.optString("source"), 40);
            b.leadLink = safeLink(lead.optString("link"));
            JSONArray arr = o.optJSONArray("bullets");
            if (arr != null) {
                for (int i = 0; i < arr.length() && b.bullets.size() < 3; i++) {
                    String s = clip(arr.optString(i), 220);
                    if (!s.isEmpty()) b.bullets.add(s);
                }
            }
            b.updated = clip(o.optString("updated"), 40);
            JSONArray top = o.optJSONArray("top");
            if (top != null) {
                for (int i = 0; i < top.length() && b.stories.size() < 6; i++) {
                    JSONObject t = top.optJSONObject(i);
                    if (t == null) continue;
                    Story st = new Story();
                    st.title = clip(t.optString("title"), 170);
                    st.source = clip(t.optString("source"), 40);
                    st.link = safeLink(t.optString("link"));
                    if (!st.title.isEmpty()) b.stories.add(st);
                }
            }
            return b.leadTitle.isEmpty() ? null : b;
        } catch (Exception e) {
            return null;
        }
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

    /** Downloads today's brief. Returns the raw JSON, or null if it couldn't be read. */
    static String download() {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(FEED).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(8000);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("User-Agent", "PromptAI-Android/" + BuildConfigInfo.VERSION);
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > 256 * 1024) return null;
                }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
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
