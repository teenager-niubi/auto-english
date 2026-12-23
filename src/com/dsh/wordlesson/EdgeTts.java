package com.dsh.wordlesson;

import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ServerHandshake;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 内置在线语音（Edge 神经网络音色）。
 * 直接用 WebSocket 跟 Microsoft 的 readaloud 接口说话：不依赖系统 TTS 引擎，
 * 装完 App 就能出声；需要联网。协议与 edge-tts 相同（公开的客户端令牌 + GEC 签名）。
 *
 * 成功返回 true，音频写到 outFile（MP3）。
 */
public final class EdgeTts {

    private static final String TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
    private static final String ENDPOINT = "speech.platform.bing.com";
    private static final String GEC_VERSION = "2-143.0.3650.75";
    private static final String OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";
    private static final long WINDOWS_EPOCH_OFFSET = 11644473600L;

    /** 最近一次失败原因，方便界面/日志提示。 */
    public static volatile String lastError = "";

    private EdgeTts() {
    }

    /** 英语/中文音色清单（面板下拉用；其它 id 也能直接填）。 */
    public static final String[][] VOICES = new String[][]{
        {"en-GB-SoniaNeural", "Sonia · 英式女声"},
        {"en-GB-RyanNeural", "Ryan · 英式男声"},
        {"en-GB-LibbyNeural", "Libby · 英式女声"},
        {"en-US-AriaNeural", "Aria · 美式女声"},
        {"en-US-GuyNeural", "Guy · 美式男声"},
        {"en-US-JennyNeural", "Jenny · 美式女声"},
        {"zh-CN-XiaoxiaoNeural", "晓晓 · 中文女声"},
        {"zh-CN-YunxiNeural", "云希 · 中文男声"},
    };

    public static boolean synthesize(String text, String voice, String rate, File outFile) {
        return synthesize(text, voice, rate, '+', 0, outFile, 30000);
    }

    /**
     * @param rate 形如 "+20%" / "-10%" / ""；内部转成 prosody rate
     */
    public static boolean synthesize(String text, String voice, String rate, char pitchSign, int pitchHz, File outFile, int timeoutMs) {
        String spoken = text == null ? "" : text.trim();
        if (spoken.isEmpty()) return false;
        String voiceName = voice == null || voice.trim().isEmpty() ? "en-GB-SoniaNeural" : voice.trim();
        String language = voiceName.length() >= 5 ? voiceName.substring(0, 5) : "en-GB";
        String rateValue = rate == null || rate.trim().isEmpty() ? "+0%" : rate.trim();
        String pitchValue = (pitchSign == '-' ? "-" : "+") + Math.abs(pitchHz) + "Hz";

        String ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='" + language + "'>"
            + "<voice name='" + voiceName + "'>"
            + "<prosody pitch='" + pitchValue + "' rate='" + rateValue + "' volume='+0%'>"
            + escapeXml(spoken)
            + "</prosody></voice></speak>";

        String requestId = UUID.randomUUID().toString().replace("-", "");
        String connectionId = UUID.randomUUID().toString().replace("-", "");
        String url = "wss://" + ENDPOINT + "/consumer/speech/synthesize/readaloud/edge/v1"
            + "?TrustedClientToken=" + TRUSTED_CLIENT_TOKEN
            + "&Sec-MS-GEC=" + GecV2.token()
            + "&Sec-MS-GEC-Version=" + GEC_VERSION
            + "&ConnectionId=" + connectionId;

        final ByteArrayOutputStream audio = new ByteArrayOutputStream();
        final CountDownLatch done = new CountDownLatch(1);
        final int[] frames = new int[]{0};
        final boolean[] failed = new boolean[]{false};
        final String[] error = new String[]{""};

        WebSocketClient client;
        try {
            client = new WebSocketClient(new URI(url)) {
                @Override
                public void onOpen(ServerHandshake handshake) {
                    send(configMessage());
                    send(ssmlMessage(requestId, ssml));
                }

                @Override
                public void onMessage(String message) {
                    if (message != null && message.contains("Path:turn.end")) done.countDown();
                }

                @Override
                public void onMessage(java.nio.ByteBuffer message) {
                    try {
                        byte[] data = new byte[message.remaining()];
                        message.get(data);
                        frames[0] += 1;
                        byte[] chunk = extractAudio(data);
                        if (chunk != null && chunk.length > 0) audio.write(chunk, 0, chunk.length);
                    } catch (Throwable ignored) {
                    }
                }

                @Override
                public void onClose(int code, String reason, boolean remote) {
                    done.countDown();
                }

                @Override
                public void onError(Exception ex) {
                    failed[0] = true;
                    error[0] = ex == null ? "网络错误" : String.valueOf(ex.getMessage());
                    done.countDown();
                }
            };
        } catch (Throwable errorOpening) {
            lastError = "建立连接失败：" + errorOpening;
            return false;
        }

        try {
            client.setConnectionLostTimeout(20);
            client.addHeader("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
                + " (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0");
            client.addHeader("Accept-Encoding", "gzip, deflate, br, zstd");
            client.addHeader("Accept-Language", "en-US,en;q=0.9");
            client.addHeader("Pragma", "no-cache");
            client.addHeader("Cache-Control", "no-cache");
            client.addHeader("Origin", "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold");
            client.addHeader("Cookie", "muid=" + UUID.randomUUID().toString().replace("-", "").toUpperCase() + ";");
            client.connectBlocking(15, TimeUnit.SECONDS);
            if (!done.await(timeoutMs, TimeUnit.MILLISECONDS)) {
                failed[0] = true;
                error[0] = "合成超时";
            }
        } catch (Throwable errorRunning) {
            failed[0] = true;
            error[0] = String.valueOf(errorRunning.getMessage());
        } finally {
            try { client.closeBlocking(); } catch (Throwable ignored) { }
        }

        byte[] bytes = audio.toByteArray();
        if (failed[0] || bytes.length < 2000) {
            lastError = failed[0] ? ("合成失败：" + error[0]) : ("音频太小：" + bytes.length + " 字节，收到 " + frames[0] + " 个帧");
            return false;
        }
        try {
            File parent = outFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            FileOutputStream output = new FileOutputStream(outFile, false);
            output.write(bytes);
            output.close();
            return true;
        } catch (Throwable writeError) {
            lastError = "写文件失败：" + writeError;
            return false;
        }
    }

    static byte[] extractAudio(byte[] data) {
        // 二进制帧 = 2 字节大端「头部长度」+ 头部文本（含 Path:audio）+ 音频数据
        if (data.length < 4) return null;
        int headerLength = ((data[0] & 0xFF) << 8) | (data[1] & 0xFF);
        String header;
        int start;
        if (headerLength > 0 && headerLength + 2 <= data.length) {
            header = new String(data, 2, headerLength, StandardCharsets.ISO_8859_1);
            start = headerLength + 2;
        } else {
            // 兜底：老格式（纯头部文本 + 空行 + 数据）
            int split = -1;
            for (int index = 0; index + 3 < Math.min(data.length, 4096); index += 1) {
                if (data[index] == '\r' && data[index + 1] == '\n' && data[index + 2] == '\r' && data[index + 3] == '\n') {
                    split = index + 4;
                    break;
                }
            }
            if (split <= 0) return null;
            header = new String(data, 0, split, StandardCharsets.ISO_8859_1);
            start = split;
        }
        if (!header.contains("Path:audio")) return null;
        if (start >= data.length) return null;
        byte[] chunk = new byte[data.length - start];
        System.arraycopy(data, start, chunk, 0, chunk.length);
        return chunk;
    }

    private static String configMessage() {
        String payload = "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":{\"sentenceBoundaryEnabled\":\"false\",\"wordBoundaryEnabled\":\"false\"},\"outputFormat\":\""
            + OUTPUT_FORMAT + "\"}}}}";
        return "X-Timestamp:" + timestamp() + "\r\n"
            + "Content-Type:application/json; charset=utf-8\r\n"
            + "Path:speech.config\r\n\r\n"
            + payload;
    }

    private static String ssmlMessage(String requestId, String ssml) {
        return "X-RequestId:" + requestId + "\r\n"
            + "Content-Type:application/ssml+xml\r\n"
            + "X-Timestamp:" + timestamp() + "\r\n"
            + "Path:ssml\r\n\r\n"
            + ssml;
    }

    private static String timestamp() {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date());
    }

    /** 把多段 MP3 拼成一条（去掉后续段落的 ID3 头）。 */
    public static boolean concatMp3(java.util.List<File> parts, File outFile) {
        if (parts == null || parts.isEmpty()) return false;
        try {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            boolean first = true;
            for (File part : parts) {
                if (part == null || !part.exists() || part.length() < 500) continue;
                byte[] data = readAll(part);
                if (!first) data = stripId3(data);
                out.write(data, 0, data.length);
                first = false;
            }
            byte[] merged = out.toByteArray();
            if (merged.length < 1500) return false;
            File parent = outFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            FileOutputStream stream = new FileOutputStream(outFile, false);
            stream.write(merged);
            stream.close();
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

    static byte[] readAll(File file) throws Exception {
        java.io.RandomAccessFile input = new java.io.RandomAccessFile(file, "r");
        byte[] data = new byte[(int) input.length()];
        input.readFully(data);
        input.close();
        return data;
    }

    private static String escapeXml(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace("\"", "&quot;").replace("'", "&apos;");
    }
}
