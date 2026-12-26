package com.dsh.wordlesson;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Paint;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.googlecode.tesseract.android.TessBaseAPI;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 单词分发 · 独立 App。界面在 assets/，这里提供原生能力：
 * 1) 系统 TTS 朗读（英式读单词/字母，中文读释义）
 * 2) 把一条词条合成 WAV（英文原声 + 中文），保存到 下载/DSH-Go/
 * 3) 拍照/相册图片 → tesseract OCR（中文+英文）
 * 4) 文本/JSON 保存到下载目录、分享
 */
public class MainActivity extends Activity {

    private static final int REQ_PICK_IMAGE = 1001;

    private WebView webView;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private TessBaseAPI tess;
    private volatile boolean tessReady = false;
    private MediaPlayer player;
    private final Handler main = new Handler(Looper.getMainLooper());

    private String pickImageId = null;
    private Uri pendingPhotoUri = null;
    private volatile String pendingShared = null;
    /** 'edge' = 内置在线神经网络音色（不依赖系统 TTS）；'system' = 手机系统语音 */
    private volatile String engine = "edge";
    private final Map<String, File> voiceCache = new HashMap<String, File>();
    private volatile String lastVoiceError = "";
    /** 这段音频是从哪儿来的：edge（主音源）/ http（备用词典音源）/ cache（命中缓存）。 */
    private volatile String lastVoiceSource = "edge";
    /** 主音源失败后的冷却截止时间：冷却期内直接走备用音源，不反复等重试。 */
    private volatile long edgeDownUntil = 0L;
    private static final long EDGE_COOLDOWN_MS = 60000L;
    private static final StringBuilder DIAG = new StringBuilder();
    private final Map<String, File> synthFiles = new HashMap<String, File>();
    private final Map<String, String> synthText = new HashMap<String, String>();
    private final Map<String, String> synthLang = new HashMap<String, String>();
    private final Map<String, String> synthName = new HashMap<String, String>();
    private final Map<String, Integer> synthNeed = new HashMap<String, Integer>();

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                deliverShared();
            }
        });
        webView.addJavascriptInterface(new Bridge(), "Native");
        setContentView(webView);

        tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            @Override
            public void onInit(int status) {
                ttsReady = status == TextToSpeech.SUCCESS;
                log("system tts init status=" + status + " ready=" + ttsReady);
                final boolean readyNow = ttsReady;
                webView.post(new Runnable() {
                    @Override
                    public void run() {
                        webView.evaluateJavascript("window.__ttsReady(" + readyNow + ")", null);
                    }
                });
            }
        });
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {
            }

            @Override
            public void onDone(String utteranceId) {
                if (utteranceId != null && utteranceId.startsWith("render:")) {
                    onRenderStageDone(utteranceId);
                    return;
                }
                emit("onDone", utteranceId);
            }

            @Override
            public void onError(String utteranceId) {
                if (utteranceId != null && utteranceId.startsWith("render:")) {
                    String[] parts = utteranceId.split(":");
                    renderDone(parts.length > 1 ? parts[1] : "", "", "语音引擎报错");
                    return;
                }
                emit("onError", utteranceId);
            }
        });

        String version = "?";
        try {
            version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Throwable ignored) { }
        log("boot version=" + version + " sdk=" + Build.VERSION.SDK_INT + " engine=" + engine);
        flushDiag();
        webView.loadUrl("file:///android_asset/index.html");
        takeShared(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        takeShared(intent);
        deliverShared();
    }

    /** 系统「分享到 Listen, read and English.」时把文字接过来。 */
    private void takeShared(Intent intent) {
        if (intent == null) return;
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null || text.toString().trim().isEmpty()) return;
        pendingShared = text.toString();
    }

    private void deliverShared() {
        final String text = pendingShared;
        if (text == null) return;
        pendingShared = null;
        js("window.__sharedText && window.__sharedText(" + jsonString(text) + ")");
    }

    /* ------------------------------ 回调到网页 ------------------------------ */

    private void emit(String type, String id) {
        final String script = "window.__ttsEvent && window.__ttsEvent('" + type + "','" + safe(id) + "')";
        webView.post(new Runnable() {
            @Override
            public void run() {
                webView.evaluateJavascript(script, null);
            }
        });
    }

    private void js(final String script) {
        webView.post(new Runnable() {
            @Override
            public void run() {
                webView.evaluateJavascript(script, null);
            }
        });
    }

    private void ocrDone(final String id, final String text, final String error) {
        js("window.__ocrResult && window.__ocrResult('" + safe(id) + "'," + jsonString(text) + "," + jsonString(error) + ")");
    }

    private void renderDone(final String id, final String uri, final String error) {
        renderDone(id, uri, error, "");
    }

    /** note 是「没失败但和预期不一样」的提醒，比如主音源不通、只读到了单词音。 */
    private void renderDone(final String id, final String uri, final String error, final String note) {
        js("window.__renderResult && window.__renderResult('" + safe(id) + "',"
            + jsonString(uri) + "," + jsonString(error) + "," + jsonString(note) + ")");
    }

    private static String safe(String value) {
        return value == null ? "" : value.replace("'", "");
    }

    private static String jsonString(String value) {
        if (value == null) return "null";
        StringBuilder out = new StringBuilder("\"");
        for (int index = 0; index < value.length(); index += 1) {
            char ch = value.charAt(index);
            switch (ch) {
                case '"': out.append("\\\""); break;
                case '\\': out.append("\\\\"); break;
                case '\n': out.append("\\n"); break;
                case '\r': out.append("\\r"); break;
                case '\t': out.append("\\t"); break;
                default:
                    if (ch < 0x20) out.append(String.format("\\u%04x", (int) ch));
                    else out.append(ch);
            }
        }
        return out.append('"').toString();
    }

    private static String describe(Throwable error) {
        String message = error == null ? null : error.getMessage();
        return message == null || message.isEmpty() ? (error == null ? "未知错误" : error.getClass().getSimpleName()) : message;
    }

    /* ------------------------------ 生命周期 ------------------------------ */

    @Override
    protected void onDestroy() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
        }
        if (player != null) {
            try { player.release(); } catch (Throwable ignored) { }
        }
        if (webView != null) webView.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_PICK_IMAGE) return;
        final String id = pickImageId;
        pickImageId = null;
        final Uri photo = pendingPhotoUri;
        pendingPhotoUri = null;
        Uri picked = data == null ? null : data.getData();
        if (resultCode != RESULT_OK || (picked == null && photo == null)) {
            cleanupPhoto(photo);
            if (id != null) ocrDone(id, "", "没有选择图片");
            return;
        }
        final Uri uri = picked != null ? picked : photo;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    log("ocr decode " + uri);
                    Bitmap bitmap = loadBitmap(uri);
                    if (bitmap == null) {
                        log("ocr decode FAILED (bitmap null)");
                        flushDiag();
                        cleanupPhoto(photo);
                        ocrDone(id, "", "图片读不出来（解码失败）");
                        return;
                    }
                    log("ocr bitmap " + bitmap.getWidth() + "x" + bitmap.getHeight());
                    flushDiag();
                    String text = recognize(bitmap);
                    bitmap.recycle();
                    cleanupPhoto(photo);
                    log("ocr text length=" + (text == null ? -1 : text.length()));
                    flushDiag();
                    if (text == null || text.trim().isEmpty()) {
                        ocrDone(id, "", "没识别出文字（换个角度或更清晰的图）");
                    } else {
                        ocrDone(id, text.trim(), "");
                    }
                } catch (Throwable error) {
                    log("ocr FAILED " + error.getClass().getSimpleName() + ": " + describe(error));
                    flushDiag();
                    cleanupPhoto(photo);
                    ocrDone(id, "", "识别失败：" + describe(error));
                }
            }
        }, "wl-ocr").start();
    }

    /** 直接拍照产生的临时图，识别完就删掉，不在相册里留垃圾。 */
    private void cleanupPhoto(Uri photo) {
        if (photo == null) return;
        try {
            getContentResolver().delete(photo, null, null);
        } catch (Throwable ignored) { }
    }

    /* ------------------------------ OCR ------------------------------ */

    private void ensureTess() throws Exception {
        if (tessReady) return;
        synchronized (this) {
            if (tessReady) return;
            File dataDir = new File(getFilesDir(), "tessdata");
            if (!dataDir.exists() && !dataDir.mkdirs()) throw new Exception("无法创建 tessdata 目录");
            for (String language : new String[]{"eng", "chi_sim", "jpn"}) {
                File target = new File(dataDir, language + ".traineddata");
                if (target.exists() && target.length() > 1000) continue;
                InputStream input = getAssets().open("tessdata/" + language + ".traineddata");
                FileOutputStream output = new FileOutputStream(target);
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) > 0) output.write(buffer, 0, read);
                output.close();
                input.close();
                log("ocr model copied " + language + " " + target.length() + " bytes");
            }
            // 模型读不进来时逐级退回：三语 → 中英 → 纯英文，至少别让整个识图不可用
            String[] attempts = {"eng+chi_sim+jpn", "eng+chi_sim", "eng"};
            String lastError = "";
            for (String languages : attempts) {
                TessBaseAPI api = new TessBaseAPI();
                boolean ok = false;
                try {
                    ok = api.init(getFilesDir().getAbsolutePath(), languages);
                } catch (Throwable error) {
                    lastError = describe(error);
                }
                log("ocr tess init [" + languages + "] -> " + ok + (ok ? "" : " (" + lastError + ")"));
                if (ok) {
                    tess = api;
                    tessReady = true;
                    flushDiag();
                    return;
                }
                try { api.end(); } catch (Throwable ignored) { }
            }
            throw new Exception("文字模型初始化失败" + (lastError.isEmpty() ? "" : "：" + lastError));
        }
    }

    private Bitmap loadBitmap(Uri uri) throws Exception {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        InputStream probe = getContentResolver().openInputStream(uri);
        BitmapFactory.decodeStream(probe, null, bounds);
        if (probe != null) probe.close();
        int sample = 1;
        int maxSide = Math.max(bounds.outWidth, bounds.outHeight);
        while (maxSide / sample > 2200) sample *= 2;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sample;
        InputStream input = getContentResolver().openInputStream(uri);
        Bitmap bitmap = BitmapFactory.decodeStream(input, null, options);
        if (input != null) input.close();
        return bitmap;
    }

    private String recognize(Bitmap bitmap) throws Exception {
        ensureTess();
        Bitmap prepared = prepareForOcr(bitmap);
        tess.setImage(prepared);
        String text = tess.getUTF8Text();
        if (prepared != bitmap) prepared.recycle();
        return text;
    }

    /**
     * OCR 前处理：太小的图先放大（tesseract 喜欢 1500–2200px 的长边），
     * 再去色并抬一点对比度，压掉纸张阴影和彩色底。
     */
    private Bitmap prepareForOcr(Bitmap source) {
        int width = source.getWidth();
        int height = source.getHeight();
        float scale = 1f;
        int longSide = Math.max(width, height);
        if (longSide < 1400) scale = Math.min(2.0f, 1800f / longSide);
        int targetWidth = Math.round(width * scale);
        int targetHeight = Math.round(height * scale);

        Bitmap target = Bitmap.createBitmap(targetWidth, targetHeight, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(target);

        ColorMatrix gray = new ColorMatrix();
        gray.setSaturation(0f);
        float contrast = 1.32f;
        float translate = (1f - contrast) * 128f;
        ColorMatrix boost = new ColorMatrix(new float[]{
            contrast, 0, 0, 0, translate,
            0, contrast, 0, 0, translate,
            0, 0, contrast, 0, translate,
            0, 0, 0, 1, 0,
        });
        gray.postConcat(boost);

        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setColorFilter(new ColorMatrixColorFilter(gray));
        canvas.drawBitmap(source, null, new android.graphics.Rect(0, 0, targetWidth, targetHeight), paint);
        return target;
    }

    /* ------------------------------ 合成 WAV ------------------------------ */

    private void onRenderStageDone(String utteranceId) {
        String[] parts = utteranceId.split(":");
        if (parts.length < 3) return;
        final String id = parts[1];
        String stage = parts[2];
        File out = new File(renderDir(), id + "-" + stage + ".wav");
        synthFiles.put(id + "-" + stage, out);
        Integer need = synthNeed.get(id);
        String zh = synthText.get(id + "-zh");
        if ("en".equals(stage) && need != null && need.intValue() > 1 && zh != null && !zh.trim().isEmpty()) {
            final String lang = synthLang.get(id + "-zh");
            final String text = zh;
            main.post(new Runnable() {
                @Override
                public void run() {
                    if (!synthNow(text, lang, id, "zh")) {
                        // 中文失败也尽量交付英文部分
                        mergeAndSave(id);
                    }
                }
            });
            return;
        }
        mergeAndSave(id);
    }

    private File renderDir() {
        File dir = new File(getCacheDir(), "render");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private boolean synthNow(String text, String languageTag, String id, String stage) {
        try {
            Locale locale = new Locale(languageTag == null || languageTag.isEmpty() ? "en_GB" : languageTag.replace('-', '_'));
            if (tts.setLanguage(locale) < TextToSpeech.LANG_AVAILABLE) return false;
            File out = new File(renderDir(), id + "-" + stage + ".wav");
            int result = tts.synthesizeToFile(text, new Bundle(), out, "render:" + id + ":" + stage);
            return result == TextToSpeech.SUCCESS;
        } catch (Throwable error) {
            return false;
        }
    }

    private void mergeAndSave(final String id) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    File english = synthFiles.get(id + "-en");
                    File chinese = synthFiles.get(id + "-zh");
                    if (english == null || !english.exists()) {
                        renderDone(id, "", "英文段合成失败");
                        return;
                    }
                    File merged = new File(renderDir(), id + "-all.wav");
                    boolean ok = WavConcat.concat(english, chinese, merged, 300);
                    if (!ok) {
                        renderDone(id, "", "音频格式不支持（需要 16-bit PCM WAV）");
                        return;
                    }
                    String name = synthName.get(id);
                    String uri = saveBytes(merged, (name == null ? "word-lesson" : name) + ".wav", "audio/wav");
                    renderDone(id, uri, "");
                } catch (Throwable error) {
                    renderDone(id, "", describe(error));
                } finally {
                    synthFiles.remove(id + "-en");
                    synthFiles.remove(id + "-zh");
                    synthText.remove(id + "-zh");
                    synthLang.remove(id + "-zh");
                    synthName.remove(id);
                    synthNeed.remove(id);
                }
            }
        }, "wl-render-merge").start();
    }

    private String saveBytes(File file, String filename, String mime) throws Exception {
        byte[] bytes = new byte[(int) file.length()];
        RandomAccessFile input = new RandomAccessFile(file, "r");
        input.readFully(bytes);
        input.close();
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
            values.put(MediaStore.Downloads.MIME_TYPE, mime);
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/DSH-Go");
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) throw new Exception("无法创建输出文件");
            OutputStream stream = getContentResolver().openOutputStream(uri);
            stream.write(bytes);
            stream.close();
            return uri.toString();
        }
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "DSH-Go");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建目录");
        File target = new File(dir, filename);
        FileOutputStream output = new FileOutputStream(target, false);
        output.write(bytes);
        output.close();
        return target.getAbsolutePath();
    }

    /* ------------------------------ 诊断日志 ------------------------------ */

    /** 记录一行日志，并把整份日志重写到「下载/DSH-Go/auto-english-diag.txt」。 */
    static void log(String line) {
        synchronized (DIAG) {
            DIAG.append(new java.text.SimpleDateFormat("HH:mm:ss.SSS", java.util.Locale.US).format(new java.util.Date()));
            DIAG.append(' ').append(line).append('\n');
            if (DIAG.length() > 12000) DIAG.delete(0, DIAG.length() - 8000);
        }
    }

    private void flushDiag() {
        String content;
        synchronized (DIAG) { content = DIAG.toString(); }
        try {
            android.net.Uri collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            String relative = Environment.DIRECTORY_DOWNLOADS + "/DSH-Go/";
            try {
                getContentResolver().delete(collection,
                    MediaStore.Downloads.DISPLAY_NAME + "=? AND " + MediaStore.Downloads.RELATIVE_PATH + "=?",
                    new String[]{"auto-english-diag.txt", relative});
            } catch (Throwable ignored) { }
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, "auto-english-diag.txt");
            values.put(MediaStore.Downloads.MIME_TYPE, "text/plain");
            values.put(MediaStore.Downloads.RELATIVE_PATH, relative);
            Uri uri = getContentResolver().insert(collection, values);
            if (uri == null) return;
            OutputStream stream = getContentResolver().openOutputStream(uri);
            if (stream == null) return;
            stream.write(content.getBytes("UTF-8"));
            stream.close();
        } catch (Throwable error) {
            // 写不了就算了，不能影响主流程
        }
    }

    /* ------------------------------ 内置在线音色 ------------------------------ */

    private File voiceCacheFile(String text, String voiceId, float rate) {
        String voice = voiceId == null || voiceId.trim().isEmpty() ? "en-GB-SoniaNeural" : voiceId.trim();
        String key = sha1(voice + "|" + rate + "|" + text);
        File dir = new File(getCacheDir(), "voice");
        if (!dir.exists()) dir.mkdirs();
        File out = new File(dir, key + ".mp3");
        if (out.exists() && out.length() > 1000) {
            lastVoiceSource = "cache";
            return out;
        }
        File backup = new File(dir, key + "-http.mp3");
        if (backup.exists() && backup.length() > 800) {
            lastVoiceSource = "http";
            return backup;
        }
        int percent = Math.round((rate - 1f) * 100f);
        if (percent > 100) percent = 100;
        if (percent < -50) percent = -50;
        String rateValue = (percent >= 0 ? "+" : "") + percent + "%";
        // 主音源刚失败过就先不试：一条词表几十个词，每次都等一轮重试会让人以为卡死
        if (System.currentTimeMillis() >= edgeDownUntil
            && EdgeTts.synthesize(text, voice, rateValue, out)) {
            lastVoiceSource = "edge";
            edgeDownUntil = 0L;
            return out;
        }
        if (System.currentTimeMillis() < edgeDownUntil) {
            if (lastVoiceError.isEmpty()) lastVoiceError = "在线音源刚失败过，已改走备用音源";
        } else {
            lastVoiceError = EdgeTts.lastError;
            edgeDownUntil = System.currentTimeMillis() + EDGE_COOLDOWN_MS;
        }
        // 主音源不通（被墙 / 令牌过期 / 超时）：英文单词退回公共词典发音。
        // 中文释义和逐字母拼读不走备用音源——那边读不出来，硬试只会白等重试。
        if (VoiceText.canUseHttpFallback(text) && HttpTts.fetch(text, 1, VoiceText.isChinese(text), backup)) {
            lastVoiceSource = "http";
            return backup;
        }
        return null;
    }

    /** 本机到底能不能放出声音（MediaPlayer 都建不起来的话，合成成功也白搭）。 */
    private boolean audioOutputOk() {
        MediaPlayer probe = null;
        try {
            probe = new MediaPlayer();
            return true;
        } catch (Throwable error) {
            return false;
        } finally {
            if (probe != null) {
                try { probe.release(); } catch (Throwable ignored) { }
            }
        }
    }

    private void playMp3(final File file, final String utteranceId) {
        main.post(new Runnable() {
            @Override
            public void run() {
                try {
                    if (player != null) player.release();
                    player = new MediaPlayer();
                    player.setDataSource(file.getAbsolutePath());
                    player.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                        @Override
                        public void onCompletion(MediaPlayer mediaPlayer) {
                            log("playMp3 done id=" + utteranceId);
                            flushDiag();
                            emit("onDone", utteranceId);
                        }
                    });
                    player.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                        @Override
                        public boolean onError(MediaPlayer mediaPlayer, int what, int extra) {
                            log("playMp3 ERR id=" + utteranceId + " what=" + what + " extra=" + extra);
                            flushDiag();
                            emit("onError", utteranceId);
                            return true;
                        }
                    });
                    log("playMp3 start id=" + utteranceId + " bytes=" + file.length());
                    flushDiag();
                    player.prepare();
                    player.start();
                } catch (Throwable error) {
                    log("playMp3 FAIL id=" + utteranceId + " " + error);
                    flushDiag();
                    emit("onError", utteranceId);
                }
            }
        });
    }

    private String englishVoiceFor(String accent) {
        String value = accent == null ? "en-GB" : accent.trim();
        // 网页层可以直接传完整音色 id（例如日语 ja-JP-NanamiNeural），原样交给合成器
        if (value.matches("^[a-z]{2}-[A-Z]{2}-[A-Za-z0-9]+Neural$")) return value;
        if (value.toLowerCase().startsWith("en-us")) return "en-US-AriaNeural";
        if (value.toLowerCase().startsWith("en-au")) return "en-AU-NatashaNeural";
        if (value.toLowerCase().startsWith("en-in")) return "en-IN-NeerjaNeural";
        return "en-GB-SoniaNeural";
    }

    private String chineseVoiceFor(String zhLang) {
        String value = zhLang == null ? "zh-CN" : zhLang;
        return value.toLowerCase().startsWith("zh-tw") ? "zh-TW-HsiaoChenNeural" : "zh-CN-XiaoxiaoNeural";
    }

    static String sha1(String text) {
        try {
            java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-1");
            byte[] hash = digest.digest(text.getBytes("UTF-8"));
            StringBuilder out = new StringBuilder();
            for (byte value : hash) out.append(String.format("%02x", value));
            return out.toString();
        } catch (Throwable error) {
            return String.valueOf(text.hashCode());
        }
    }

    /** 网页桥。 */
    public class Bridge {
        @JavascriptInterface
        public boolean ready() {
            return ttsReady;
        }

        @JavascriptInterface
        public boolean hasLanguage(String languageTag) {
            if (!ttsReady) return false;
            try {
                return tts.isLanguageAvailable(new Locale(languageTag.replace('-', '_'))) >= TextToSpeech.LANG_AVAILABLE;
            } catch (Throwable error) {
                return false;
            }
        }

        @JavascriptInterface
        public String languages() {
            JSONArray list = new JSONArray();
            if (ttsReady) {
                for (String tag : new String[]{"en-GB", "en-US", "en-AU", "zh-CN", "zh-TW"}) {
                    try {
                        boolean ok = tts.isLanguageAvailable(new Locale(tag.replace('-', '_'))) >= TextToSpeech.LANG_AVAILABLE;
                        list.put(tag + (ok ? ":1" : ":0"));
                    } catch (Throwable error) {
                        list.put(tag + ":0");
                    }
                }
            }
            return list.toString();
        }

        @JavascriptInterface
        public void speak(String text, String languageTag, float rate, float pitch, String utteranceId) {
            if (!ttsReady || text == null || text.trim().isEmpty()) {
                emit("onError", utteranceId);
                return;
            }
            try {
                Locale locale = new Locale(languageTag.replace('-', '_'));
                if (tts.isLanguageAvailable(locale) < TextToSpeech.LANG_AVAILABLE) {
                    emit("onError", utteranceId);
                    return;
                }
                tts.setLanguage(locale);
                tts.setSpeechRate(rate <= 0 ? 1f : rate);
                tts.setPitch(pitch <= 0 ? 1f : pitch);
                int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), utteranceId);
                if (result != TextToSpeech.SUCCESS) emit("onError", utteranceId);
            } catch (Throwable error) {
                emit("onError", utteranceId);
            }
        }

        @JavascriptInterface
        public void stop() {
            if (ttsReady) tts.stop();
            if (player != null) {
                try { player.stop(); } catch (Throwable ignored) { }
            }
        }

        /**
         * 用内置在线音色读一段（不依赖系统 TTS）。
         * 合成到缓存 mp3 后播放，播完回调 window.__ttsEvent('onDone', id)。
         */
        @JavascriptInterface
        public void speakVoice(final String text, final String voiceId, final float rate, final String utteranceId) {
            if (text == null || text.trim().isEmpty()) {
                emit("onError", utteranceId);
                return;
            }
            new Thread(new Runnable() {
                @Override
                public void run() {
                    log("speakVoice text=" + text + " voice=" + voiceId + " rate=" + rate);
                    File file = voiceCacheFile(text, voiceId, rate);
                    if (file == null) {
                        lastVoiceError = EdgeTts.lastError == null || EdgeTts.lastError.isEmpty()
                            ? "在线合成失败（网络不可达或被拦截）" : EdgeTts.lastError;
                        log("speakVoice FAILED " + lastVoiceError);
                        flushDiag();
                        js("window.__ttsError && window.__ttsError('" + safe(utteranceId) + "'," + jsonString(lastVoiceError) + ")");
                        return;
                    }
                    log("speakVoice OK bytes=" + file.length() + " source=" + lastVoiceSource);
                    flushDiag();
                    js("window.__ttsSource && window.__ttsSource('" + safe(utteranceId) + "'," + jsonString(lastVoiceSource) + ")");
                    playMp3(file, utteranceId);
                }
            }, "wl-edge-speak").start();
        }

        /** 用内置在线音色导出这条词条（英文+拼读 + 中文），存到下载目录。 */
        @JavascriptInterface
        public void renderEntryVoice(final String english, final String letters, final String chinese,
                                     final String englishVoice, final String chineseVoice, final float rate,
                                     final String filename, final String id) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    try {
                        java.util.List<File> parts = new java.util.ArrayList<File>();
                        File word = voiceCacheFile(String.valueOf(english), englishVoice, rate);
                        if (word == null) {
                            String reason = lastVoiceError.isEmpty() ? EdgeTts.lastError : lastVoiceError;
                            log("renderEntry FAILED " + reason);
                            flushDiag();
                            renderDone(id, "", "在线合成失败（检查网络）：" + reason);
                            return;
                        }
                        parts.add(word);
                        int missing = 0;
                        if (letters != null && !letters.trim().isEmpty()) {
                            File spell = voiceCacheFile(letters, englishVoice, Math.min(1.4f, rate * 1.2f));
                            if (spell != null) parts.add(spell); else missing += 1;
                        }
                        if (chinese != null && !chinese.trim().isEmpty()) {
                            File meaning = voiceCacheFile(chinese, chineseVoice, rate);
                            if (meaning != null) parts.add(meaning); else missing += 1;
                        }
                        File merged = new File(renderDir(), id + "-voice.mp3");
                        if (!EdgeTts.concatMp3(parts, merged)) {
                            renderDone(id, "", "拼接音频失败");
                            return;
                        }
                        String uri = saveBytes(merged, (filename == null ? "word-lesson" : filename) + ".mp3", "audio/mpeg");
                        String note = "";
                        if ("http".equals(lastVoiceSource) || missing > 0) {
                            note = "主音源不通，这条用了备用音色：只读了原文单词"
                                + (missing > 0 ? "（拼读/释义缺 " + missing + " 段）" : "");
                            log("renderEntry NOTE " + note);
                        }
                        flushDiag();
                        renderDone(id, uri, "", note);
                    } catch (Throwable error) {
                        renderDone(id, "", describe(error));
                    }
                }
            }, "wl-edge-render").start();
        }

        /**
         * 查英语词源 / 派生词：Wiktionary 的 wikitext 原文（网页层负责解析成可读结构）。
         * 回调 window.__lookupResult(id, wikitext, error)。在线功能，断网时返回错误。
         */
        @JavascriptInterface
        public void lookupWord(final String word, final String id) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    String wikitext = "";
                    String error = "";
                    java.net.HttpURLConnection conn = null;
                    try {
                        String encoded = java.net.URLEncoder.encode(String.valueOf(word == null ? "" : word).trim(), "UTF-8");
                        java.net.URL url = new java.net.URL("https://en.wiktionary.org/w/api.php?action=parse&page="
                            + encoded + "&prop=wikitext&redirects=1&format=json&formatversion=1");
                        conn = (java.net.HttpURLConnection) url.openConnection();
                        conn.setConnectTimeout(12000);
                        conn.setReadTimeout(15000);
                        conn.setRequestProperty("User-Agent", "AutoEnglish/0.17 (Android vocabulary app)");
                        conn.setRequestProperty("Accept", "application/json");
                        int code = conn.getResponseCode();
                        if (code != 200) {
                            error = "HTTP " + code;
                        } else {
                            InputStream input = conn.getInputStream();
                            java.io.ByteArrayOutputStream buffer = new java.io.ByteArrayOutputStream();
                            byte[] chunk = new byte[8192];
                            int read;
                            while ((read = input.read(chunk)) > 0 && buffer.size() < 3000000) {
                                buffer.write(chunk, 0, read);
                            }
                            input.close();
                            String body = new String(buffer.toByteArray(), "UTF-8");
                            org.json.JSONObject root = new org.json.JSONObject(body);
                            if (root.has("error")) {
                                error = root.getJSONObject("error").optString("info", "Wiktionary 上没有这个词");
                            } else {
                                wikitext = root.getJSONObject("parse").getJSONObject("wikitext").getString("*");
                            }
                        }
                    } catch (Throwable failure) {
                        error = describe(failure);
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                    js("window.__lookupResult && window.__lookupResult('" + safe(id) + "',"
                        + jsonString(wikitext) + "," + jsonString(error) + ")");
                }
            }, "wl-wiktionary").start();
        }

        /** 直接打开相机拍一张，拍完自动识别。回调 window.__ocrResult(id, text, error)。 */
        @JavascriptInterface
        public void takePhoto(String id) {
            pickImageId = id;
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, "ocr-" + System.currentTimeMillis() + ".jpg");
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                if (Build.VERSION.SDK_INT >= 29) {
                    values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/DSH-Go");
                }
                Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    pickImageId = null;
                    ocrDone(id, "", "创建照片文件失败，请用「从相册选图」");
                    return;
                }
                pendingPhotoUri = uri;
                Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
                intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(intent, REQ_PICK_IMAGE);
            } catch (Throwable error) {
                pendingPhotoUri = null;
                pickImageId = null;
                ocrDone(id, "", "这台手机不能直接拍照（" + describe(error) + "），请用「从相册选图」");
            }
        }

        /** 相册选图 → OCR。回调 window.__ocrResult(id, text, error)。 */
        @JavascriptInterface
        public void pickImage(String id) {
            pickImageId = id;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.setType("image/*");
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            try {
                startActivityForResult(Intent.createChooser(intent, "选择要识别的图片"), REQ_PICK_IMAGE);
            } catch (Throwable error) {
                ocrDone(id, "", "打开相册失败：" + describe(error));
            }
        }

        @JavascriptInterface
        public boolean ocrReady() {
            return tessReady;
        }

        /** 合成一条词条的 WAV（英文 + 拼读 + 中文），保存到下载目录。 */
        @JavascriptInterface
        public void renderEntry(String english, String letters, String chinese, String accent, String zhLang,
                                float rate, float pitch, String filename, String id) {
            if ("edge".equals(engine)) {
                renderEntryVoice(english, letters, chinese,
                    englishVoiceFor(accent), chineseVoiceFor(zhLang), rate, filename, id);
                return;
            }
            if (!ttsReady) {
                renderDone(id, "", "语音引擎未就绪");
                return;
            }
            StringBuilder text = new StringBuilder(english == null ? "" : english);
            if (letters != null && !letters.trim().isEmpty()) text.append(". ").append(letters);
            boolean needZh = chinese != null && !chinese.trim().isEmpty();
            synthText.put(id + "-zh", chinese == null ? "" : chinese);
            synthLang.put(id + "-zh", zhLang == null ? "zh-CN" : zhLang);
            synthName.put(id, filename);
            synthNeed.put(id, Integer.valueOf(needZh ? 2 : 1));
            String tag = accent == null || accent.isEmpty() ? "en-GB" : accent;
            try {
                Locale locale = new Locale(tag.replace('-', '_'));
                if (tts.setLanguage(locale) < TextToSpeech.LANG_AVAILABLE) {
                    renderDone(id, "", "缺 " + tag + " 语音包");
                    return;
                }
                tts.setSpeechRate(rate <= 0 ? 1f : rate);
                tts.setPitch(pitch <= 0 ? 1f : pitch);
            } catch (Throwable error) {
                renderDone(id, "", describe(error));
                return;
            }
            if (!synthNow(text.toString(), tag, id, "en")) renderDone(id, "", "合成任务提交失败");
        }

        /** 播放导出的音频（content:// 或绝对路径）。 */
        @JavascriptInterface
        public void playFile(String uri, String id) {
            try {
                if (player != null) {
                    player.release();
                    player = null;
                }
                player = new MediaPlayer();
                if (uri != null && uri.startsWith("content://")) player.setDataSource(MainActivity.this, Uri.parse(uri));
                else player.setDataSource(uri);
                player.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                    @Override
                    public void onCompletion(MediaPlayer mediaPlayer) {
                        js("window.__playDone && window.__playDone('" + safe(uri) + "')");
                    }
                });
                player.prepare();
                player.start();
            } catch (Throwable error) {
                js("window.__playError && window.__playError('x'," + jsonString(describe(error)) + ")");
            }
        }

        @JavascriptInterface
        public void stopFile() {
            if (player != null) {
                try { player.stop(); } catch (Throwable ignored) { }
            }
        }

        @JavascriptInterface
        public String saveFile(String filename, String content, String mime) {
            try {
                String safeName = filename == null || filename.trim().isEmpty() ? "word-lesson.txt" : filename;
                String type = mime == null || mime.isEmpty() ? "text/plain" : mime;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, type);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/DSH-Go");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return "err:无法创建文件";
                    OutputStream stream = getContentResolver().openOutputStream(uri);
                    if (stream == null) return "err:无法写入";
                    stream.write(content.getBytes("UTF-8"));
                    stream.close();
                    return "ok:下载/DSH-Go/" + safeName;
                }
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "DSH-Go");
                if (!dir.exists() && !dir.mkdirs()) return "err:无法创建目录";
                File target = new File(dir, safeName);
                FileOutputStream out = new FileOutputStream(target, false);
                out.write(content.getBytes("UTF-8"));
                out.close();
                return "ok:" + target.getAbsolutePath();
            } catch (Throwable error) {
                return "err:" + describe(error);
            }
        }

        @JavascriptInterface
        public void share(String text) {
            try {
                Intent intent = new Intent(Intent.ACTION_SEND);
                intent.setType("text/plain");
                intent.putExtra(Intent.EXTRA_TEXT, text);
                startActivity(Intent.createChooser(intent, "分享词表"));
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public void setEngine(String value) {
            engine = "system".equalsIgnoreCase(String.valueOf(value).trim()) ? "system" : "edge";
        }

        @JavascriptInterface
        public String getEngine() {
            return engine;
        }

        /** 网页层写一行诊断日志（点播放/走到哪一段），排查“点了没反应”时用。 */
        @JavascriptInterface
        public void logDiag(String line) {
            log("js " + (line == null ? "" : line));
            flushDiag();
        }

        /** 把当前诊断日志写到「下载/DSH-Go/auto-english-diag.txt」。 */
        @JavascriptInterface
        public String writeDiag() {
            log("manual diag dump");
            flushDiag();
            return "ok:下载/DSH-Go/auto-english-diag.txt";
        }

        /** 最近一次在线语音的错误原因（面板里显示用）。 */
        @JavascriptInterface
        public String lastError() {
            return lastVoiceError;
        }

        /**
         * 自检：系统语音是否就绪、在线语音能不能合成、DNS 通不通。
         * 结果异步回调 window.__selfTest(json, id)：id=auto 表示启动时的自动检查。
         */
        @JavascriptInterface
        public void runSelfTest(final String id) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    StringBuilder out = new StringBuilder("{");
                    out.append("\"engine\":\"").append(engine).append("\",");
                    out.append("\"systemReady\":").append(ttsReady).append(',');
                    out.append("\"languages\":").append(jsonString(languages())).append(',');
                    boolean dnsOk = false;
                    String dnsNote = "";
                    try {
                        java.net.InetAddress[] all = java.net.InetAddress.getAllByName("speech.platform.bing.com");
                        dnsOk = all != null && all.length > 0;
                    } catch (Throwable error) {
                        dnsNote = String.valueOf(error.getMessage());
                    }
                    out.append("\"dns\":").append(dnsOk).append(',');
                    out.append("\"dnsNote\":").append(jsonString(dnsNote)).append(',');
                    File probe = new File(getCacheDir(), "selftest.mp3");
                    if (probe.exists()) probe.delete();
                    long started = System.currentTimeMillis();
                    boolean ok = EdgeTts.synthesize("test", "en-GB-SoniaNeural", "+0%", probe);
                    long cost = System.currentTimeMillis() - started;
                    out.append("\"edge\":").append(ok).append(',');
                    out.append("\"edgeBytes\":").append(ok ? probe.length() : 0).append(',');
                    out.append("\"edgeCostMs\":").append(cost).append(',');
                    out.append("\"edgePath\":").append(jsonString(ok ? probe.getAbsolutePath() : "")).append(',');
                    out.append("\"edgeError\":").append(jsonString(ok ? "" : EdgeTts.lastError)).append(',');
                    File backup = new File(getCacheDir(), "selftest-http.mp3");
                    boolean httpOk = HttpTts.fetch("hello", 1, false, backup);
                    out.append("\"http\":").append(httpOk).append(',');
                    out.append("\"httpBytes\":").append(httpOk ? backup.length() : 0).append(',');
                    out.append("\"player\":").append(audioOutputOk());
                    // 手动自检时顺手跑一次离线识图（启动自动检查不跑，免得每次启动都加载模型）
                    if (!"auto".equals(String.valueOf(id))) {
                        boolean ocrOk = false;
                        String ocrError = "";
                        long ocrStart = System.currentTimeMillis();
                        try {
                            ensureTess();
                            Bitmap test = Bitmap.createBitmap(640, 140, Bitmap.Config.ARGB_8888);
                            Canvas testCanvas = new Canvas(test);
                            testCanvas.drawColor(android.graphics.Color.WHITE);
                            Paint testPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
                            testPaint.setColor(android.graphics.Color.BLACK);
                            testPaint.setTextSize(64f);
                            testCanvas.drawText("hello 123", 20, 90, testPaint);
                            String sample = recognize(test);
                            test.recycle();
                            ocrOk = sample != null && sample.replaceAll("[^A-Za-z0-9]", "").length() > 0;
                            if (!ocrOk) ocrError = "识别结果为空";
                        } catch (Throwable error) {
                            ocrError = describe(error);
                        }
                        out.append(",\"ocr\":").append(ocrOk);
                        out.append(",\"ocrError\":").append(jsonString(ocrError));
                        out.append(",\"ocrCostMs\":").append(System.currentTimeMillis() - ocrStart);
                    }
                    out.append("}");
                    log("selftest " + out);
                    flushDiag();
                    js("window.__selfTest && window.__selfTest(" + jsonString(out.toString()) + ","
                        + jsonString(id == null ? "" : id) + ")");
                }
            }, "wl-selftest").start();
        }

        /** 这台机器有没有可用的 TTS 引擎。 */
        @JavascriptInterface
        public boolean hasTtsEngine() {
            return ttsReady;
        }

        /** 打开系统的「文字转语音」设置（不同 ROM 的入口名不一样，逐个试）。 */
        @JavascriptInterface
        public void openTtsSettings() {
            String[] actions = new String[]{
                "com.android.settings.TTS_SETTINGS",
                "android.settings.TTS_SETTINGS",
                "com.android.settings.ACCESSIBILITY_SETTINGS",
            };
            for (String action : actions) {
                try {
                    Intent intent = new Intent(action);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                    return;
                } catch (Throwable ignored) {
                    // 换下一个入口
                }
            }
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Throwable ignored) {
            }
        }

        /** 跳到应用商店（装语音引擎用）；没有商店就开网页。 */
        @JavascriptInterface
        public void openStore(String packageName) {
            String target = packageName == null || packageName.trim().isEmpty() ? "com.google.android.tts" : packageName.trim();
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + target));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return;
            } catch (Throwable ignored) {
            }
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + target)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public String platformInfo() {
            String engine = "系统 TTS";
            try {
                if (ttsReady) engine = "Android TTS · " + tts.getDefaultEngine();
            } catch (Throwable ignored) {
            }
            return "Android " + Build.VERSION.RELEASE + " · " + engine;
        }
    }
}
