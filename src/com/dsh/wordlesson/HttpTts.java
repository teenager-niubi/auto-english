package com.dsh.wordlesson;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;

/**
 * 内置在线音色：直接从公共词典发音接口取 MP3，不依赖手机里的 TTS 引擎。
 * 只做最简单的两件事：取一段音频、把几段拼起来（去掉中间的 ID3 标签）。
 * 纯 Java，可在电脑上直接跑测试。
 */
public final class HttpTts {

    private static final String BASE = "https://dict.youdao.com/dictvoice?audio=";
    private static final String UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        + " (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

    private HttpTts() {
    }

    /** @param type 1=英式，2=美式；中文用 le=zh */
    public static boolean fetch(String text, int type, boolean chinese, File outFile) {
        String spoken = text == null ? "" : text.trim();
        if (spoken.isEmpty()) return false;
        String url;
        try {
            url = BASE + encode(spoken) + "&type=" + (type == 1 ? 1 : 2) + (chinese ? "&le=zh" : "");
        } catch (Throwable error) {
            return false;
        }
        for (int attempt = 0; attempt < 3; attempt += 1) {
            try {
                byte[] bytes = download(url);
                if (bytes != null && bytes.length >= 800 && looksLikeMp3(bytes)) {
                    write(outFile, bytes);
                    return true;
                }
            } catch (Throwable ignored) {
                // 多数是限流或瞬断，退避后再试
            }
            try {
                Thread.sleep(500L * (attempt + 1));
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return false;
    }

    /** 把多段 MP3 拼成一条：只保留第一个文件的 ID3 头，其余去掉。 */
    public static boolean concat(List<File> parts, File outFile, int gapMs) {
        if (parts == null || parts.isEmpty()) return false;
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            boolean first = true;
            byte[] gap = new byte[0];
            for (File part : parts) {
                if (part == null || !part.exists() || part.length() < 500) continue;
                byte[] data = readAll(part);
                byte[] body = first ? data : stripId3(data);
                if (first && gapMs > 0) {
                    // 段间静音：复用第一段的采样结构不现实，这里用 0 字节占位由播放器自然衔接
                    gap = new byte[0];
                }
                out.write(body, 0, body.length);
                first = false;
            }
            byte[] merged = out.toByteArray();
            if (merged.length < 800) return false;
            write(outFile, merged);
            return true;
        } catch (Throwable error) {
            return false;
        }
    }

    static byte[] stripId3(byte[] data) {
        if (data.length > 10 && data[0] == 'I' && data[1] == 'D' && data[2] == '3') {
            int size = ((data[6] & 0x7f) << 21) | ((data[7] & 0x7f) << 14) | ((data[8] & 0x7f) << 7) | (data[9] & 0x7f);
            int start = 10 + size;
            if (start < data.length) {
                byte[] body = new byte[data.length - start];
                System.arraycopy(data, start, body, 0, body.length);
                return body;
            }
        }
        return data;
    }

    static boolean looksLikeMp3(byte[] data) {
        if (data.length < 3) return false;
        boolean id3 = data[0] == 'I' && data[1] == 'D' && data[2] == '3';
        boolean frame = (data[0] & 0xff) == 0xff && (data[1] & 0xe0) == 0xe0;
        return id3 || frame;
    }

    private static byte[] download(String url) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(20000);
        connection.setRequestProperty("User-Agent", UA);
        connection.setRequestProperty("Referer", "https://dict.youdao.com/");
        connection.setInstanceFollowRedirects(true);
        InputStream input = connection.getInputStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int read;
        while ((read = input.read(buffer)) > 0) out.write(buffer, 0, read);
        input.close();
        connection.disconnect();
        return out.toByteArray();
    }

    private static String encode(String text) throws Exception {
        return URLEncoder.encode(text, "UTF-8").replace("+", "%20");
    }

    private static byte[] readAll(File file) throws Exception {
        java.io.RandomAccessFile input = new java.io.RandomAccessFile(file, "r");
        byte[] data = new byte[(int) input.length()];
        input.readFully(data);
        input.close();
        return data;
    }

    private static void write(File file, byte[] data) throws Exception {
        File parent = file.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        FileOutputStream output = new FileOutputStream(file, false);
        output.write(data);
        output.close();
    }
}
